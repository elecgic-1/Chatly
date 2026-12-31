import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  writeBatch,
  serverTimestamp,
  onSnapshot,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  auth,
  OperationType,
  handleFirestoreError,
} from '../firebase/config';
import type {
  UserPublicProfile,
  UserPrivateInfo,
  UserSettings,
  BlockedUserRecord,
  DeviceSessionRecord,
  PrivacyScope,
  CallPrivacyScope,
  FriendRequestScope,
} from '../../types/chatly';
import { LIMITS } from '../../utils/validation';

export const NAME_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function getNameChangeCooldownInfo(
  changedAt?: Timestamp | null,
  allowUnlimited = false
): { locked: boolean; remainingMs: number; unlockAt: Date | null } {
  if (allowUnlimited || !changedAt || typeof changedAt.toMillis !== 'function') {
    return { locked: false, remainingMs: 0, unlockAt: null };
  }
  const unlockMs = changedAt.toMillis() + NAME_CHANGE_COOLDOWN_MS;
  const remainingMs = unlockMs - Date.now();
  if (remainingMs <= 0) {
    return { locked: false, remainingMs: 0, unlockAt: null };
  }
  return { locked: true, remainingMs, unlockAt: new Date(unlockMs) };
}

export function formatCooldownRemaining(remainingMs: number, isVi = false): string {
  const safeMs = Math.max(0, remainingMs);
  const totalMinutes = Math.ceil(safeMs / (60 * 1000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return isVi
      ? hours > 0 ? `${days} ngày ${hours} giờ` : `${days} ngày`
      : hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return isVi
      ? minutes > 0 ? `${hours} giờ ${minutes} phút` : `${hours} giờ`
      : minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return isVi ? `${Math.max(1, minutes)} phút` : `${Math.max(1, minutes)}m`;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'system',
  language: 'en',
  messageNotifications: true,
  groupNotifications: true,
  soundEnabled: true,
  pushNotifications: false,
};

export async function isUsernameAvailable(username: string): Promise<boolean> {
  const clean = username.trim().toLowerCase();
  if (!clean) return false;

  // Check Firestore username reservation
  try {
    const snap = await getDoc(doc(db, 'usernames', clean));
    if (snap.exists()) return false;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `usernames/${clean}`);
  }

  // Also check server directory for pending/synced accounts
  try {
    const resp = await fetch('/api/auth/check-availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: clean }),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.usernameTaken) return false;
    }
  } catch {
    // Non-blocking fallback
  }
  return true;
}

export async function getUserPublicProfile(uid: string): Promise<UserPublicProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserPublicProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getUserPrivateInfo(uid: string): Promise<UserPrivateInfo | null> {
  const path = `users/${uid}/private/info`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    return snap.exists() ? (snap.data() as UserPrivateInfo) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createCompleteUserProfile(params: {
  uid: string;
  displayName: string;
  username: string;
  email: string;
  emailVerified: boolean;
  provider: 'password' | 'google.com';
  avatar?: string;
  verificationProof?: string;
}): Promise<void> {
  const cleanName = params.displayName.trim().slice(0, LIMITS.DISPLAY_NAME_MAX);
  const cleanUsername = params.username.trim().slice(0, LIMITS.USERNAME_MAX);
  const usernameLower = cleanUsername.toLowerCase();

  // Verify username is unclaimed before writing
  const usernameSnap = await getDoc(doc(db, 'usernames', usernameLower));
  if (usernameSnap.exists() && usernameSnap.data()?.uid !== params.uid) {
    throw new Error('This username is already taken. Please choose another.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  const publicDoc: Record<string, unknown> = {
    uid: params.uid,
    displayName: cleanName,
    displayNameLowercase: cleanName.toLowerCase(),
    username: cleanUsername,
    usernameLowercase: usernameLower,
    bio: '',
    isOnline: true,
    lastSeen: now,
    privacyOnlineStatus: 'everyone',
    privacyLastSeen: 'everyone',
    privacyReadReceipts: true,
    privacyAllowMessages: 'everyone',
    privacyAllowCalls: 'everyone',
    privacyFriendRequests: 'everyone',
    createdAt: now,
    updatedAt: now,
  };
  if (params.avatar) {
    publicDoc.avatar = params.avatar.slice(0, 1000);
  }

  batch.set(doc(db, 'users', params.uid), publicDoc);
  batch.set(doc(db, 'users', params.uid, 'private', 'info'), {
    uid: params.uid,
    email: params.email.trim().toLowerCase(),
    emailVerified: params.emailVerified,
    provider: params.provider,
    settings: DEFAULT_USER_SETTINGS,
    updatedAt: now,
  });
  batch.set(doc(db, 'usernames', usernameLower), {
    uid: params.uid,
    username: cleanUsername,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }

  // Sync username -> email lookup directory on backend
  const token = await auth.currentUser?.getIdToken();
  if (token) {
    await fetch('/api/auth/sync-directory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        username: cleanUsername,
        realEmail: params.email.trim(),
        displayName: cleanName,
        avatar: params.avatar ? params.avatar.slice(0, 1000) : '',
        provider: params.provider,
        verificationProof: params.verificationProof || '',
      }),
    });
  }
}

export async function updateUserProfile(params: {
  uid: string;
  currentUsername: string;
  currentDisplayName?: string;
  displayName?: string;
  username?: string;
  bio?: string;
  avatar?: string;
  privacyOnlineStatus?: PrivacyScope;
  privacyLastSeen?: PrivacyScope;
  privacyReadReceipts?: boolean;
  privacyAllowMessages?: PrivacyScope;
  privacyAllowCalls?: CallPrivacyScope;
  privacyFriendRequests?: FriendRequestScope;
}): Promise<void> {
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof params.displayName === 'string') {
    const clean = params.displayName.trim().slice(0, LIMITS.DISPLAY_NAME_MAX);
    const hasChanged =
      params.currentDisplayName === undefined
        ? true
        : clean !== params.currentDisplayName.trim();
    if (hasChanged) {
      updates.displayName = clean;
      updates.displayNameLowercase = clean.toLowerCase();
      updates.displayNameChangedAt = serverTimestamp();
    }
  }
  if (typeof params.bio === 'string') {
    updates.bio = params.bio.trim().slice(0, LIMITS.BIO_MAX);
  }
  if (typeof params.avatar === 'string') {
    updates.avatar = params.avatar.slice(0, 1000);
  }
  if (params.privacyOnlineStatus) {
    updates.privacyOnlineStatus = params.privacyOnlineStatus;
  }
  if (params.privacyLastSeen) {
    updates.privacyLastSeen = params.privacyLastSeen;
  }
  if (typeof params.privacyReadReceipts === 'boolean') {
    updates.privacyReadReceipts = params.privacyReadReceipts;
  }
  if (params.privacyAllowMessages) {
    updates.privacyAllowMessages = params.privacyAllowMessages;
  }
  if (params.privacyAllowCalls) {
    updates.privacyAllowCalls = params.privacyAllowCalls;
  }
  if (params.privacyFriendRequests) {
    updates.privacyFriendRequests = params.privacyFriendRequests;
  }

  const nextUsername = params.username?.trim();
  const prevLower = params.currentUsername.toLowerCase();
  const nextLower = nextUsername?.toLowerCase();

  if (nextUsername && nextLower && nextLower !== prevLower) {
    const existingSnap = await getDoc(doc(db, 'usernames', nextLower));
    if (existingSnap.exists() && existingSnap.data()?.uid !== params.uid) {
      throw new Error('This username is already taken.');
    }

    const batch = writeBatch(db);
    updates.username = nextUsername;
    updates.usernameLowercase = nextLower;
    updates.usernameChangedAt = serverTimestamp();

    const authUid = auth.currentUser?.uid || '';
    const isSubAccount = Boolean(authUid && params.uid !== authUid);
    const usernameDoc: Record<string, unknown> = {
      uid: params.uid,
      username: nextUsername,
      createdAt: serverTimestamp(),
    };
    if (isSubAccount) {
      usernameDoc.ownerUid = authUid;
    }

    batch.update(doc(db, 'users', params.uid), updates);
    batch.set(doc(db, 'usernames', nextLower), usernameDoc);
    if (prevLower) {
      batch.delete(doc(db, 'usernames', prevLower));
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
    }

    if (authUid) {
      const metaUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (typeof updates.displayName === 'string') metaUpdates.displayName = updates.displayName;
      if (typeof updates.avatar === 'string') metaUpdates.avatar = updates.avatar;
      metaUpdates.username = nextUsername;
      metaUpdates.usernameLowercase = nextLower;
      updateDoc(doc(db, 'accountProfiles', authUid, 'profiles', params.uid), metaUpdates).catch(() => {});
    }

    if (!isSubAccount) {
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        const syncPayload: Record<string, unknown> = {
          username: nextUsername,
          previousUsername: params.currentUsername,
        };
        if (typeof updates.displayName === 'string') syncPayload.displayName = updates.displayName;
        if (typeof updates.avatar === 'string') syncPayload.avatar = updates.avatar;
        await fetch('/api/auth/sync-directory', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(syncPayload),
        });
      }
    }
    return;
  }

  try {
    await updateDoc(doc(db, 'users', params.uid), updates);
    const authUid = auth.currentUser?.uid || '';
    if (authUid && (typeof updates.displayName === 'string' || typeof updates.avatar === 'string')) {
      const metaUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (typeof updates.displayName === 'string') metaUpdates.displayName = updates.displayName;
      if (typeof updates.avatar === 'string') metaUpdates.avatar = updates.avatar;
      updateDoc(doc(db, 'accountProfiles', authUid, 'profiles', params.uid), metaUpdates).catch(() => {});

      if (params.uid === authUid && params.currentUsername) {
        auth.currentUser
          ?.getIdToken()
          .then((token) => {
            if (!token) return;
            const syncPayload: Record<string, unknown> = {
              username: params.currentUsername,
            };
            if (typeof updates.displayName === 'string') syncPayload.displayName = updates.displayName;
            if (typeof updates.avatar === 'string') syncPayload.avatar = updates.avatar;
            return fetch('/api/auth/sync-directory', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify(syncPayload),
            });
          })
          .catch(() => {});
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.uid}`);
  }
}

export async function updateUserSettings(uid: string, settings: UserSettings): Promise<void> {
  const path = `users/${uid}/private/info`;
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      settings,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export async function searchUsers(searchTerm: string, currentUid: string): Promise<UserPublicProfile[]> {
  const rawQuery = searchTerm.trim().replace(/^@+/, '');
  const qLower = rawQuery.toLowerCase();
  const qNorm = normalizeSearchText(rawQuery);
  const path = 'users';

  try {
    // Query without orderBy/where so it never fails on missing Enterprise single-field indexes
    const baseSnap = await getDocs(query(collection(db, 'users'), limit(150)));
    const merged = new Map<string, UserPublicProfile>();
    for (const d of baseSnap.docs) {
      const user = d.data() as UserPublicProfile;
      if (user?.uid && user.uid !== currentUid) {
        merged.set(user.uid, user);
      }
    }

    // Optional prefix queries when directory exceeds 150 users (non-blocking if index unavailable)
    if (qLower && baseSnap.docs.length >= 150) {
      const endBound = qLower + '\uf8ff';
      const extra = await Promise.allSettled([
        getDocs(
          query(
            collection(db, 'users'),
            where('usernameLowercase', '>=', qLower),
            where('usernameLowercase', '<=', endBound),
            limit(20)
          )
        ),
        getDocs(
          query(
            collection(db, 'users'),
            where('displayNameLowercase', '>=', qLower),
            where('displayNameLowercase', '<=', endBound),
            limit(20)
          )
        ),
      ]);
      for (const res of extra) {
        if (res.status === 'fulfilled') {
          for (const d of res.value.docs) {
            const user = d.data() as UserPublicProfile;
            if (user?.uid && user.uid !== currentUid) {
              merged.set(user.uid, user);
            }
          }
        }
      }
    }

    let expiredDeletionUids = new Set<string>();
    try {
      const delSnap = await getDocs(query(collection(db, 'accountDeletions'), limit(150)));
      const nowMs = Date.now();
      delSnap.docs.forEach((d) => {
        const data = d.data();
        const ms = data?.scheduledDeleteAt?.toMillis?.();
        if (data?.purged || (typeof ms === 'number' && ms <= nowMs)) {
          expiredDeletionUids.add(d.id);
        }
      });
    } catch {
      // non-blocking
    }

    const candidates = Array.from(merged.values()).filter((u) => !expiredDeletionUids.has(u.uid));

    if (!qLower) {
      return candidates
        .sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username))
        .slice(0, 30);
    }

    const scored: Array<{ user: UserPublicProfile; score: number }> = [];
    for (const user of candidates) {
      const uname = (user.usernameLowercase || user.username || '').toLowerCase();
      const unameNorm = normalizeSearchText(user.username || '');
      const dname = (user.displayNameLowercase || user.displayName || '').toLowerCase();
      const dnameNorm = normalizeSearchText(user.displayName || '');

      let score = -1;
      if (uname === qLower || dname === qLower) {
        score = 100;
      } else if (uname.startsWith(qLower) || dname.startsWith(qLower)) {
        score = 80;
      } else if (unameNorm.startsWith(qNorm) || dnameNorm.startsWith(qNorm)) {
        score = 70;
      } else if (
        dnameNorm.split(/\s+/).some((word) => word.startsWith(qNorm)) ||
        unameNorm.split(/[_\-.]+/).some((part) => part.startsWith(qNorm))
      ) {
        score = 60;
      } else if (uname.includes(qLower) || dname.includes(qLower)) {
        score = 45;
      } else if (qNorm && (unameNorm.includes(qNorm) || dnameNorm.includes(qNorm))) {
        score = 35;
      }

      if (score > 0) {
        scored.push({ user, score });
      }
    }

    return scored
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (a.user.displayName || a.user.username).localeCompare(
          b.user.displayName || b.user.username
        );
      })
      .map((entry) => entry.user)
      .slice(0, 30);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function setPresenceStatus(uid: string, isOnline: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      isOnline,
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal during page unload or before profile creation
  }
}

export async function updateStatusNote(uid: string, note: string): Promise<void> {
  const cleanNote = note.trim().slice(0, 60);
  try {
    await updateDoc(doc(db, 'users', uid), {
      statusNote: cleanNote,
      statusNoteAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export function isStatusNoteActive(profile?: UserPublicProfile | null): boolean {
  if (!profile?.statusNote?.trim()) return false;
  const ts = profile.statusNoteAt;
  if (!ts || typeof ts.toMillis !== 'function') return true;
  return Date.now() - ts.toMillis() < 24 * 60 * 60 * 1000;
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserPublicProfile | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as UserPublicProfile) : null);
    },
    (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}`)
  );
}

export async function blockUser(
  currentUid: string,
  targetUser: Pick<UserPublicProfile, 'uid' | 'displayName' | 'username'>
): Promise<void> {
  const path = `users/${currentUid}/blockedUsers/${targetUser.uid}`;
  try {
    await setDoc(doc(db, 'users', currentUid, 'blockedUsers', targetUser.uid), {
      targetUid: targetUser.uid,
      blockedBy: currentUid,
      displayName: targetUser.displayName,
      username: targetUser.username,
      createdAt: serverTimestamp(),
    });
    // Also remove any existing friendship or pending friend request between the two users
    const pairId =
      currentUid < targetUser.uid
        ? `${currentUid}_${targetUser.uid}`
        : `${targetUser.uid}_${currentUid}`;
    const cleanup = writeBatch(db);
    cleanup.delete(doc(db, 'users', currentUid, 'friends', targetUser.uid));
    cleanup.delete(doc(db, 'users', targetUser.uid, 'friends', currentUid));
    await cleanup.commit().catch(() => {});
    await deleteDoc(doc(db, 'friendRequests', pairId)).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function unblockUser(currentUid: string, targetUid: string): Promise<void> {
  const path = `users/${currentUid}/blockedUsers/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'users', currentUid, 'blockedUsers', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeBlockedUsers(
  currentUid: string,
  onData: (blocked: BlockedUserRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'users', currentUid, 'blockedUsers'), limit(50)),
    (snap) => {
      onData(snap.docs.map((d) => d.data() as BlockedUserRecord));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${currentUid}/blockedUsers`)
  );
}

export function isDesktopAppClient(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as unknown as { chatlyDesktop?: { isDesktop?: boolean } }).chatlyDesktop;
  if (bridge?.isDesktop) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return (
    ua.includes('EChatlyDesktop') ||
    ua.includes('ChatlyDesktop') ||
    ua.includes('Electron')
  );
}

export function getDeviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isDesktop = isDesktopAppClient();

  const os = ua.includes('Mac')
    ? 'macOS'
    : ua.includes('Windows')
      ? 'Windows'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('iPhone') || ua.includes('iPad')
          ? 'iOS'
          : 'Linux';

  if (isDesktop) {
    return `EChatly Desktop on ${os}`;
  }

  const browser = ua.includes('Firefox')
    ? 'Firefox'
    : ua.includes('Edg')
      ? 'Edge'
      : ua.includes('Chrome')
        ? 'Chrome'
        : ua.includes('Safari')
          ? 'Safari'
          : 'Browser';

  return `${browser} on ${os}`;
}

export function formatShortSessionCode(sessionId: string): string {
  const stripped = (sessionId || '').replace(/^sess_(?:app_)?/, '');
  return stripped ? `#${stripped.slice(0, 6)}` : '';
}

export function getCurrentSessionId(): string {
  const key = 'chatly_device_session_id';
  const desktopId =
    typeof window !== 'undefined' &&
    typeof window.chatlyDesktop?.deviceId === 'string' &&
    /^sess_[a-zA-Z0-9_-]{8,64}$/.test(window.chatlyDesktop.deviceId.trim())
      ? window.chatlyDesktop.deviceId.trim()
      : '';

  if (desktopId) {
    try {
      localStorage.setItem(key, desktopId);
    } catch {
      // ignore storage errors
    }
    return desktopId;
  }

  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = sessionStorage.getItem(key);
      if (!id) {
        id = `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      }
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    try {
      let id = sessionStorage.getItem(key);
      if (!id) {
        id = `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
        sessionStorage.setItem(key, id);
      }
      return id;
    } catch {
      return 'sess_fallback_default';
    }
  }
}

export async function cleanupRevokedSessions(uid: string): Promise<void> {
  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'sessions'), limit(50)));
    const batch = writeBatch(db);
    const now = Date.now();
    const graceMs = 60 * 1000;
    let count = 0;
    for (const d of snap.docs) {
      const data = d.data() as DeviceSessionRecord;
      if (data.revoked) {
        const lastMs = data.lastActiveAt?.toMillis?.() || 0;
        if (!lastMs || now - lastMs > graceMs) {
          batch.delete(d.ref);
          count++;
        }
      }
    }
    if (count > 0) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Failed to cleanup revoked sessions:', err);
  }
}

export async function registerCurrentDeviceSession(uid: string): Promise<string> {
  const sessionId = getCurrentSessionId();
  const ref = doc(db, 'users', uid, 'sessions', sessionId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        sessionId,
        uid,
        deviceLabel: getDeviceLabel(),
        revoked: false,
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            `chatly_new_session_flag_${uid}_${sessionId}`,
            String(Date.now())
          );
        } catch {
          // ignore storage errors
        }
      }
    } else {
      await updateDoc(ref, {
        lastActiveAt: serverTimestamp(),
        deviceLabel: getDeviceLabel(),
        revoked: false,
      });
    }
    cleanupRevokedSessions(uid).catch(() => {});
    return sessionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/sessions/${sessionId}`);
  }
}

export async function removeCurrentDeviceSession(uid: string): Promise<void> {
  const sessionId = getCurrentSessionId();
  try {
    await deleteDoc(doc(db, 'users', uid, 'sessions', sessionId));
  } catch (error) {
    console.warn('Failed to delete session on sign out:', error);
  }
}

export async function revokeDeviceSession(uid: string, sessionId: string): Promise<void> {
  try {
    const ref = doc(db, 'users', uid, 'sessions', sessionId);
    await updateDoc(ref, { revoked: true, lastActiveAt: serverTimestamp() });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/sessions/${sessionId}`);
  }
}

export async function deleteDeviceSession(uid: string, sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sessions/${sessionId}`);
  }
}

export function subscribeDeviceSessions(
  uid: string,
  onData: (sessions: DeviceSessionRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'users', uid, 'sessions'), limit(30)),
    (snap) => {
      onData(snap.docs.map((d) => d.data() as DeviceSessionRecord));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/sessions`)
  );
}

export async function revokeAllOtherSessions(uid: string): Promise<void> {
  const currentId = getCurrentSessionId();
  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'sessions'), limit(50)));
    const batch = writeBatch(db);
    for (const d of snap.docs) {
      if (d.id !== currentId) {
        batch.update(d.ref, { revoked: true, lastActiveAt: serverTimestamp() });
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/sessions`);
  }
}
