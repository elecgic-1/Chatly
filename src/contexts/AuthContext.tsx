import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../services/firebase/config';
import {
  getUserPrivateInfo,
  getUserPublicProfile,
  registerCurrentDeviceSession,
  deleteDeviceSession,
  setPresenceStatus,
  subscribeBlockedUsers,
  subscribeDeviceSessions,
  subscribeUserProfile,
  getCurrentSessionId,
} from '../services/users/userService';
import {
  cacheOwnerUid,
  ensurePrimaryAccountProfile,
  listAccountProfiles,
} from '../services/users/accountProfilesService';
import {
  setActiveProfileId,
} from '../services/users/activeProfile';
import {
  baseEmailOf,
} from '../services/auth/authService';
import {
  subscribeFriendRequests,
  subscribeFriends,
} from '../services/friends/friendService';
import {
  executeExpiredAccountPurge,
  isDeletionExpired,
  subscribeOwnAccountDeletion,
} from '../services/users/accountDeletionService';
import {
  subscribeOneTimeSystemAlerts,
  triggerDesktopAlert,
} from '../services/notifications/notificationService';
import { subscribeIncomingCalls } from '../services/calls/webrtcService';
import {
  getBannedRecord,
  subscribeOwnBan,
  subscribeOwnKick,
  subscribePublicAppConfig,
  verifyIsAdminUid,
} from '../services/admin/adminService';
import type {
  AccountDeletionRecord,
  AccountProfile,
  AdminAppConfig,
  BannedUserRecord,
  BlockedUserRecord,
  CallSession,
  FriendRecord,
  FriendRequestRecord,
  PendingRegistrationData,
  UserPrivateInfo,
  UserPublicProfile,
} from '../types/chatly';
import { useTheme } from './ThemeContext';
import { useToast } from './ToastContext';

interface AuthContextValue {
  authReady: boolean;
  profileLoaded: boolean;
  firebaseUser: User | null;
  ownerUid: string | null;
  activeProfileId: string | null;
  accountProfiles: AccountProfile[];
  selectAccountProfile: (profileId: string) => Promise<void>;
  refreshAccountProfiles: () => Promise<AccountProfile[]>;
  profile: UserPublicProfile | null;
  privateInfo: UserPrivateInfo | null;
  isAdmin: boolean;
  banRecord: BannedUserRecord | null;
  kickNotice: KickNotice | null;
  dismissKickNotice: () => void;
  deletionRecord: AccountDeletionRecord | null;
  deletionNoticeDismissed: boolean;
  dismissDeletionNotice: () => void;
  purgingDeletedAccount: boolean;
  needsProfileCompletion: boolean;
  blockedUsers: BlockedUserRecord[];
  friends: FriendRecord[];
  friendIds: Set<string>;
  friendRequests: FriendRequestRecord[];
  incomingFriendRequestsCount: number;
  incomingCall: CallSession | null;
  appConfig: AdminAppConfig | null;
  pendingRegistration: PendingRegistrationData | null;
  setPendingRegistration: (data: PendingRegistrationData | null) => void;
  refreshPrivateInfo: () => Promise<void>;
}

export interface KickNotice {
  kind: 'admin_kick' | 'group_kick' | 'group_ban';
  title: string;
  message: string;
}

const KICK_NOTICE_STORAGE_KEY = 'chatly_kick_notice_v1';

function readStoredKickNotice(): KickNotice | null {
  try {
    const raw = sessionStorage.getItem(KICK_NOTICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<KickNotice>;
    if (
      (parsed.kind === 'admin_kick' ||
        parsed.kind === 'group_kick' ||
        parsed.kind === 'group_ban') &&
      typeof parsed.title === 'string' &&
      typeof parsed.message === 'string'
    ) {
      return { kind: parsed.kind, title: parsed.title, message: parsed.message };
    }
    return null;
  } catch {
    return null;
  }
}

const EMPTY_FRIEND_IDS = new Set<string>();

const AuthContext = createContext<AuthContextValue>({
  authReady: false,
  profileLoaded: false,
  firebaseUser: null,
  ownerUid: null,
  activeProfileId: null,
  accountProfiles: [],
  selectAccountProfile: async () => {},
  refreshAccountProfiles: async () => [],
  profile: null,
  privateInfo: null,
  isAdmin: false,
  banRecord: null,
  kickNotice: null,
  dismissKickNotice: () => {},
  deletionRecord: null,
  deletionNoticeDismissed: false,
  dismissDeletionNotice: () => {},
  purgingDeletedAccount: false,
  needsProfileCompletion: false,
  blockedUsers: [],
  friends: [],
  friendIds: EMPTY_FRIEND_IDS,
  friendRequests: [],
  incomingFriendRequestsCount: 0,
  incomingCall: null,
  appConfig: null,
  pendingRegistration: null,
  setPendingRegistration: () => {},
  refreshPrivateInfo: async () => {},
});



function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        console.warn('Auth bootstrap request failed:', err);
        resolve(fallback);
      }
    );
  });
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [activeProfileId, setActiveProfileIdState] = useState<string | null>(null);
  const [accountProfiles, setAccountProfiles] = useState<AccountProfile[]>([]);
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [primaryProfileForSync, setPrimaryProfileForSync] = useState<UserPublicProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [banRecord, setBanRecord] = useState<BannedUserRecord | null>(null);
  const [kickNotice, setKickNoticeState] = useState<KickNotice | null>(() => readStoredKickNotice());
  const [deletionRecord, setDeletionRecord] = useState<AccountDeletionRecord | null>(null);
  const [deletionNoticeDismissed, setDeletionNoticeDismissed] = useState(false);
  const [purgingDeletedAccount, setPurgingDeletedAccount] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const setKickNotice = useCallback((notice: KickNotice | null) => {
    setKickNoticeState(notice);
    try {
      if (notice) {
        sessionStorage.setItem(KICK_NOTICE_STORAGE_KEY, JSON.stringify(notice));
      } else {
        sessionStorage.removeItem(KICK_NOTICE_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserRecord[]>([]);
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestRecord[]>([]);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [appConfig, setAppConfig] = useState<AdminAppConfig | null>(null);
  const [pendingRegistration, setPendingRegistration] = useState<PendingRegistrationData | null>(null);
  const { setTheme } = useTheme();
  const { showToast } = useToast();
  const setThemeRef = useRef(setTheme);
  setThemeRef.current = setTheme;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const purgeTriggeredRef = useRef<string | null>(null);
  const prevDeletionIdRef = useRef<string | null>(null);
  const syncedDirectoryKeyRef = useRef<string>('');
  const authRunIdRef = useRef(0);
  const activeProfileIdRef = useRef<string | null>(null);
  activeProfileIdRef.current = activeProfileId;

  const ownerUid = firebaseUser?.uid || null;

  const refreshPrivateInfo = useCallback(async () => {
    const targetUid = activeProfileIdRef.current || auth.currentUser?.uid;
    if (!targetUid) return;
    const info = await getUserPrivateInfo(targetUid);
    setPrivateInfo(info);
    if (info?.settings?.theme) {
      setThemeRef.current(info.settings.theme);
    }
  }, []);

  const refreshAccountProfiles = useCallback(async (): Promise<AccountProfile[]> => {
    const owner = auth.currentUser?.uid;
    if (!owner) {
      setAccountProfiles([]);
      return [];
    }
    const list = await listAccountProfiles(owner);
    setAccountProfiles(list);
    return list;
  }, []);

  const selectAccountProfile = useCallback(async (profileId: string) => {
    const user = auth.currentUser;
    if (!user) return;
    const prevUid = activeProfileIdRef.current;
    if (prevUid && prevUid !== profileId) {
      setPresenceStatus(prevUid, false).catch(() => {});
    }

    const [pub, priv, banned, deletionSnap] = await Promise.all([
      getUserPublicProfile(profileId),
      getUserPrivateInfo(profileId),
      getBannedRecord(profileId),
      getDoc(doc(db, 'accountDeletions', profileId)).catch(() => null),
    ]);

    if (!pub) {
      throw new Error('Selected account profile could not be found.');
    }

    cacheOwnerUid(profileId, pub.ownerUid || user.uid);
    setActiveProfileId(user.uid, profileId);
    setActiveProfileIdState(profileId);
    setProfile(pub);
    setPrivateInfo(priv);
    setBanRecord(banned);
    setDeletionRecord(
      deletionSnap && deletionSnap.exists()
        ? (deletionSnap.data() as AccountDeletionRecord)
        : null
    );
    setBlockedUsers([]);
    setFriends([]);
    setFriendRequests([]);
    setIncomingCall(null);
    setProfileLoaded(true);

    if (priv?.settings?.theme) {
      setThemeRef.current(priv.settings.theme);
    }
  }, []);

  const triggerAccountPurgeOnce = async (
    uid: string,
    usernameLowercase?: string
  ) => {
    if (purgeTriggeredRef.current === uid) return;
    purgeTriggeredRef.current = uid;
    setPurgingDeletedAccount(true);
    try {
      await executeExpiredAccountPurge(uid, {
        mode: 'self',
        usernameLowercase,
      });
      const isVi = (() => {
        try {
          return localStorage.getItem('chatly_language') === 'vi';
        } catch {
          return false;
        }
      })();
      showToastRef.current(
        isVi ? 'Tài khoản đã bị xóa vĩnh viễn' : 'Account permanently deleted',
        'info',
        isVi
          ? 'Thời hạn 24 giờ đã kết thúc. Dữ liệu và đoạn chat đã được dọn dẹp.'
          : 'The 24-hour notice window ended. Your profile and direct chats were removed.'
      );
    } finally {
      setPurgingDeletedAccount(false);
    }
  };

  useEffect(() => {
    const unsubConfig = subscribePublicAppConfig(setAppConfig);
    return unsubConfig;
  }, []);

  useEffect(() => {
    let authCallbackFired = false;
    const authSafetyTimer = window.setTimeout(() => {
      if (!authCallbackFired) {
        console.warn('Firebase Auth initialization timed out; releasing loader.');
        setProfileLoaded(true);
        setAuthReady(true);
      }
    }, 8000);

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      authCallbackFired = true;
      window.clearTimeout(authSafetyTimer);
      const runId = ++authRunIdRef.current;

      setFirebaseUser(user);
      setDeletionNoticeDismissed(false);
      prevDeletionIdRef.current = null;
      if (user) {
        setProfileLoaded(false);
      }

      if (!user) {
        purgeTriggeredRef.current = null;
        syncedDirectoryKeyRef.current = '';
        setActiveProfileIdState(null);
        setAccountProfiles([]);
        setPrimaryProfileForSync(null);
        setProfile(null);
        setPrivateInfo(null);
        setIsAdmin(false);
        setBanRecord(null);
        setDeletionRecord(null);
        setPurgingDeletedAccount(false);
        setBlockedUsers([]);
        setFriends([]);
        setFriendRequests([]);
        setIncomingCall(null);
        setProfileLoaded(true);
        setAuthReady(true);
        return;
      }

      try {
        const [primaryPub, adminFlag, existingList] = await Promise.all([
          withTimeout(getUserPublicProfile(user.uid), 6000, null),
          withTimeout(verifyIsAdminUid(user.uid), 6000, false),
          withTimeout(listAccountProfiles(user.uid), 6000, []),
        ]);
        if (authRunIdRef.current !== runId) return;

        setPrimaryProfileForSync(primaryPub);
        setIsAdmin(adminFlag);

        let profilesList = existingList;
        if (primaryPub) {
          const ensured = await withTimeout(ensurePrimaryAccountProfile(user.uid, primaryPub), 5000, null);
          if (authRunIdRef.current !== runId) return;
          if (ensured) {
            const hasPrimary = profilesList.some((p) => p.profileId === user.uid);
            profilesList = hasPrimary
              ? profilesList.map((p) => (p.profileId === user.uid ? ensured : p))
              : [ensured, ...profilesList];
          }
        }
        setAccountProfiles(profilesList);

        const targetUid = user.uid;
        setActiveProfileId(user.uid, user.uid);

        const [pub, priv, banned, deletionSnap] =
          targetUid === user.uid
            ? await Promise.all([
                Promise.resolve(primaryPub),
                withTimeout(getUserPrivateInfo(user.uid), 6000, null),
                withTimeout(getBannedRecord(user.uid), 6000, null),
                withTimeout(getDoc(doc(db, 'accountDeletions', user.uid)), 6000, null),
              ])
            : await Promise.all([
                withTimeout(getUserPublicProfile(targetUid), 6000, null),
                withTimeout(getUserPrivateInfo(targetUid), 6000, null),
                withTimeout(getBannedRecord(targetUid), 6000, null),
                withTimeout(getDoc(doc(db, 'accountDeletions', targetUid)), 6000, null),
              ]);
        if (authRunIdRef.current !== runId) return;

        const effectiveUid = pub ? targetUid : user.uid;
        const effectivePub = pub || primaryPub;
        if (effectivePub) {
          cacheOwnerUid(effectiveUid, effectivePub.ownerUid || user.uid);
        }
        setActiveProfileIdState(effectiveUid);
        setActiveProfileId(user.uid, effectiveUid);

        const delData =
          deletionSnap && deletionSnap.exists()
            ? (deletionSnap.data() as AccountDeletionRecord)
            : null;

        if (delData && (delData.purged || isDeletionExpired(delData))) {
          setDeletionRecord(delData);
          setProfile(null);
          setPrivateInfo(null);
          setBanRecord(null);
          setProfileLoaded(true);
          setAuthReady(true);
          await triggerAccountPurgeOnce(effectiveUid, delData.username || effectivePub?.usernameLowercase);
          return;
        }

        setProfile(effectivePub);
        setPrivateInfo(priv);
        setBanRecord(banned);
        setDeletionRecord(delData);
        if (priv?.settings?.theme) {
          setThemeRef.current(priv.settings.theme);
        }
      } catch {
        if (authRunIdRef.current !== runId) return;
        setActiveProfileIdState(user.uid);
        setProfile(null);
        setPrivateInfo(null);
        setIsAdmin(false);
        setBanRecord(null);
        setDeletionRecord(null);
      } finally {
        if (authRunIdRef.current === runId) {
          setProfileLoaded(true);
          setAuthReady(true);
        }
      }
    });
    return () => {
      window.clearTimeout(authSafetyTimer);
      unsubscribeAuth();
    };
  }, []);

  // Self-heal the backend username->email lookup directory for the PRIMARY profile only
  useEffect(() => {
    if (!authReady || !firebaseUser?.email || !primaryProfileForSync?.usernameLowercase) return;
    const realEmail =
      activeProfileId === firebaseUser.uid &&
      privateInfo?.email &&
      baseEmailOf(privateInfo.email) === baseEmailOf(firebaseUser.email)
        ? privateInfo.email
        : '';
    const displayName = primaryProfileForSync.displayName || '';
    const avatar = primaryProfileForSync.avatar || '';
    const dirSyncKey = `${firebaseUser.uid}:${primaryProfileForSync.usernameLowercase}:${displayName}:${avatar}:${realEmail}`;
    if (syncedDirectoryKeyRef.current === dirSyncKey) return;
    syncedDirectoryKeyRef.current = dirSyncKey;
    firebaseUser
      .getIdToken()
      .then((idToken) =>
        fetch('/api/auth/sync-directory', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            username: primaryProfileForSync.username,
            displayName,
            avatar,
            ...(realEmail ? { realEmail } : {}),
            provider: firebaseUser.providerData?.[0]?.providerId || 'password',
          }),
        })
      )
      .catch(() => {
        syncedDirectoryKeyRef.current = '';
      });
  }, [
    authReady,
    firebaseUser,
    activeProfileId,
    privateInfo?.email,
    primaryProfileForSync?.username,
    primaryProfileForSync?.usernameLowercase,
    primaryProfileForSync?.displayName,
    primaryProfileForSync?.avatar,
  ]);

  // Re-verify admin ownership immediately after signup/complete-profile creates usernames/elecgic
  useEffect(() => {
    if (!authReady || !firebaseUser?.uid || !primaryProfileForSync?.usernameLowercase) return;
    if (primaryProfileForSync.usernameLowercase === 'elecgic' && !isAdmin) {
      verifyIsAdminUid(firebaseUser.uid).then((flag) => {
        if (flag) setIsAdmin(true);
      });
    }
  }, [authReady, firebaseUser?.uid, primaryProfileForSync?.usernameLowercase, isAdmin]);

  // Subscribe to active profile, presence, blocked users, notifications, incoming calls, device sessions, and account deletion
  useEffect(() => {
    const uid = activeProfileId || firebaseUser?.uid;
    if (!authReady || !uid || !firebaseUser) return;

    const unsubProfile = subscribeUserProfile(uid, (nextProfile) => {
      setProfile(nextProfile);
      if (uid === firebaseUser.uid && nextProfile) {
        setPrimaryProfileForSync(nextProfile);
      }
      if (nextProfile) {
        cacheOwnerUid(uid, nextProfile.ownerUid || firebaseUser.uid);
      }
      setProfileLoaded(true);
    });

    const unsubDeletion = subscribeOwnAccountDeletion(uid, (rec) => {
      setDeletionRecord(rec);
      if (rec && (rec.purged || isDeletionExpired(rec))) {
        triggerAccountPurgeOnce(uid, rec.username || profile?.usernameLowercase);
        return;
      }
      if (rec) {
        const markerKey = `${rec.uid}:${rec.requestedAt?.toMillis?.() || 0}:${rec.deletedBy}`;
        if (prevDeletionIdRef.current !== markerKey) {
          prevDeletionIdRef.current = markerKey;
          setDeletionNoticeDismissed(false);
        }
      } else {
        prevDeletionIdRef.current = null;
      }
    });

    if (!profile || profile.uid !== uid) {
      return () => {
        unsubProfile();
        unsubDeletion();
      };
    }

    setPresenceStatus(uid, true);
    registerCurrentDeviceSession(uid).catch(() => {});

    const currentSessionId = getCurrentSessionId();
    const sessionKey = `chatly_session_started_at_${uid}`;
    let sessionStartedAt = Date.now();
    try {
      const stored = Number(sessionStorage.getItem(sessionKey));
      if (Number.isFinite(stored) && stored > 0) {
        sessionStartedAt = stored;
      } else {
        sessionStorage.setItem(sessionKey, String(sessionStartedAt));
      }
    } catch {
      // ignore storage failures
    }

    let kickHandled = false;
    let initialKickSnapshotSeen = false;
    let baselineKickedMs = 0;
    let latestKickReason: string | undefined;

    const getIsVi = () => {
      try {
        return localStorage.getItem('chatly_language') === 'vi';
      } catch {
        return false;
      }
    };

    const forceKickSignOut = (reason?: string) => {
      if (kickHandled) return;
      kickHandled = true;
      try {
        sessionStorage.removeItem(sessionKey);
      } catch {
        // ignore
      }
      const isVi = getIsVi();
      const title = isVi
        ? 'Bạn đã bị quản trị viên đăng xuất'
        : 'Signed out by administrator';
      const resolvedReason =
        reason ||
        latestKickReason ||
        (isVi
          ? 'Vui lòng đăng nhập lại để tiếp tục sử dụng EChatly.'
          : 'Please sign in again to continue using EChatly.');
      setKickNotice({
        kind: 'admin_kick',
        title,
        message: resolvedReason,
      });
      showToastRef.current(title, 'error', resolvedReason);
      triggerDesktopAlert(title, resolvedReason, {
        force: true,
        tag: `admin_kick_${uid}`,
        requireInteraction: true,
      });
      deleteDeviceSession(uid, currentSessionId)
        .catch(() => {})
        .finally(() => {
          signOut(auth).catch(() => {});
        });
    };

    const unsubSessions = subscribeDeviceSessions(uid, (sessions) => {
      const mine = sessions.find((s) => s.sessionId === currentSessionId);
      if (mine?.revoked) {
        forceKickSignOut();
      }
    });

    const unsubKick = subscribeOwnKick(uid, (record) => {
      const kickedMs = record?.kickedAt?.toMillis?.() || 0;
      if (record?.reason) {
        latestKickReason = record.reason;
      }
      if (!initialKickSnapshotSeen) {
        initialKickSnapshotSeen = true;
        baselineKickedMs = kickedMs;
        // Allow small client/server clock skew without re-kicking an old pre-login marker
        if (kickedMs > sessionStartedAt + 2000) {
          forceKickSignOut(record?.reason);
        }
        return;
      }
      if (kickedMs > 0 && kickedMs !== baselineKickedMs) {
        baselineKickedMs = kickedMs;
        forceKickSignOut(record?.reason);
      }
    });

    const unsubBan = subscribeOwnBan(uid, (record) => {
      setBanRecord(record);
    });

    const unsubBlocked = subscribeBlockedUsers(uid, setBlockedUsers);
    const unsubFriends = subscribeFriends(uid, setFriends);
    const unsubFriendRequests = subscribeFriendRequests(uid, setFriendRequests, firebaseUser.uid);
    const unsubSystemAlerts = subscribeOneTimeSystemAlerts(
      uid,
      (alert) => {
        const isVi = getIsVi();

        if (
          alert.type === 'system' &&
          alert.conversationId &&
          (alert.title.startsWith('Removed from ') || alert.title.startsWith('Banned from '))
        ) {
          const isBan = alert.title.startsWith('Banned from ');
          const groupName = alert.title.replace(/^(Removed from |Banned from )/, '').trim() || (isVi ? 'nhóm' : 'group');
          const noticeTitle = isBan
            ? isVi
              ? `Bạn đã bị cấm khỏi "${groupName}"`
              : `Banned from "${groupName}"`
            : isVi
              ? `Bạn đã bị mời ra khỏi "${groupName}"`
              : `Removed from "${groupName}"`;
          const noticeMessage = alert.content || (
            isBan
              ? isVi
                ? 'Quản trị viên nhóm đã cấm bạn khỏi nhóm này.'
                : 'A group admin banned you from this group.'
              : isVi
                ? 'Quản trị viên nhóm đã mời bạn ra khỏi nhóm này.'
                : 'A group admin removed you from this group.'
          );
          setKickNotice({
            kind: isBan ? 'group_ban' : 'group_kick',
            title: noticeTitle,
            message: noticeMessage,
          });
          showToastRef.current(noticeTitle, 'error', noticeMessage);
          triggerDesktopAlert(noticeTitle, noticeMessage, {
            force: true,
            tag: `group_kick_${alert.conversationId}`,
            requireInteraction: true,
          });
          return;
        }

        const openTarget =
          alert.type === 'mention' && alert.conversationId
            ? () => {
                window.dispatchEvent(
                  new CustomEvent('chatly:navigate', {
                    detail: { path: `/chat/${alert.conversationId}` },
                  })
                );
              }
            : alert.type === 'friend_request' || alert.type === 'friend_accepted'
              ? () => {
                  window.dispatchEvent(
                    new CustomEvent('chatly:navigate', {
                      detail: {
                        path: alert.type === 'friend_request' ? '/friends?tab=requests' : '/friends',
                      },
                    })
                  );
                }
              : undefined;
        const toastTitle =
          alert.type === 'mention'
            ? isVi
              ? `${alert.title || 'Thành viên'} đã nhắc đến bạn`
              : `${alert.title || 'Someone'} mentioned you`
            : alert.type === 'friend_request'
              ? isVi
                ? `${alert.title || 'Ai đó'} đã gửi lời mời kết bạn`
                : `${alert.title || 'Someone'} sent you a friend request`
              : alert.type === 'friend_accepted'
                ? isVi
                  ? `${alert.title || 'Ai đó'} đã chấp nhận lời mời kết bạn`
                  : `${alert.title || 'Someone'} accepted your friend request`
                : alert.title || 'EChatly';

        showToastRef.current(toastTitle, 'info', alert.content || undefined, {
          onClick: openTarget,
        });
        const routePath =
          alert.type === 'mention' && alert.conversationId
            ? `/chat/${alert.conversationId}`
            : alert.type === 'friend_request'
              ? '/friends?tab=requests'
              : alert.type === 'friend_accepted'
                ? '/friends'
                : undefined;
        triggerDesktopAlert(toastTitle, alert.content || '', {
          tag:
            alert.type === 'mention'
              ? `mention_${alert.conversationId || uid}`
              : alert.type === 'friend_request' || alert.type === 'friend_accepted'
                ? `friend_${alert.senderId}`
                : undefined,
          routePath,
          onClick: openTarget,
        });
      },
      firebaseUser.uid
    );
    const unsubCalls = subscribeIncomingCalls(uid, setIncomingCall, firebaseUser.uid);

    let systemAway = false;

    const handleVisibility = () => {
      if (!systemAway && document.visibilityState === 'visible') {
        setPresenceStatus(uid, true);
      } else {
        setPresenceStatus(uid, false);
      }
    };

    const handleUnload = () => {
      setPresenceStatus(uid, false);
    };

    const unsubPower = window.chatlyDesktop?.onPowerStateChange?.((state) => {
      if (state === 'locked' || state === 'suspended') {
        systemAway = true;
        setPresenceStatus(uid, false);
      } else if (state === 'unlocked' || state === 'resumed') {
        systemAway = false;
        if (document.visibilityState === 'visible') {
          setPresenceStatus(uid, true);
        }
      }
    });

    const heartbeat = window.setInterval(() => {
      if (!systemAway && document.visibilityState === 'visible') {
        setPresenceStatus(uid, true);
      }
    }, 60_000);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      unsubProfile();
      unsubDeletion();
      unsubSessions();
      unsubKick();
      unsubBan();
      unsubBlocked();
      unsubFriends();
      unsubFriendRequests();
      unsubSystemAlerts();
      unsubCalls();
      unsubPower?.();
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleUnload);
      setPresenceStatus(uid, false);
    };
  }, [authReady, firebaseUser?.uid, activeProfileId, profile?.uid]);

  // Automatically execute purge if 24-hour deadline elapses while user has an open session
  useEffect(() => {
    const uid = activeProfileId || firebaseUser?.uid;
    if (!uid || !deletionRecord || deletionRecord.purged) return;
    const msLeft = (deletionRecord.scheduledDeleteAt?.toMillis?.() || 0) - Date.now();
    if (msLeft <= 0) {
      triggerAccountPurgeOnce(uid, deletionRecord.username || profile?.usernameLowercase);
      return;
    }
    const timer = window.setTimeout(() => {
      triggerAccountPurgeOnce(uid, deletionRecord.username || profile?.usernameLowercase);
    }, Math.min(msLeft, 2_147_483_000));
    return () => window.clearTimeout(timer);
  }, [activeProfileId, firebaseUser?.uid, deletionRecord, profile?.usernameLowercase]);

  const accountAlreadyExpired = Boolean(
    purgingDeletedAccount || deletionRecord?.purged || isDeletionExpired(deletionRecord)
  );
  const needsProfileCompletion = Boolean(
    authReady && firebaseUser && profileLoaded && !profile && !accountAlreadyExpired
  );

  const effectiveUid = activeProfileId || firebaseUser?.uid || '';
  const effectiveIsAdmin = Boolean(
    isAdmin && firebaseUser && (!activeProfileId || activeProfileId === firebaseUser.uid)
  );
  const friendIds = useMemo(() => new Set(friends.map((f) => f.uid)), [friends]);
  const incomingFriendRequestsCount = useMemo(
    () =>
      effectiveUid
        ? friendRequests.filter((r) => r.status === 'pending' && r.toUid === effectiveUid).length
        : 0,
    [friendRequests, effectiveUid]
  );

  return (
    <AuthContext.Provider
      value={{
        authReady,
        profileLoaded,
        firebaseUser,
        ownerUid,
        activeProfileId,
        accountProfiles,
        selectAccountProfile,
        refreshAccountProfiles,
        profile,
        privateInfo,
        isAdmin: effectiveIsAdmin,
        banRecord,
        kickNotice,
        dismissKickNotice: () => setKickNotice(null),
        deletionRecord,
        deletionNoticeDismissed,
        dismissDeletionNotice: () => setDeletionNoticeDismissed(true),
        purgingDeletedAccount,
        needsProfileCompletion,
        blockedUsers,
        friends,
        friendIds,
        friendRequests,
        incomingFriendRequestsCount,
        incomingCall,
        appConfig,
        pendingRegistration,
        setPendingRegistration,
        refreshPrivateInfo,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
