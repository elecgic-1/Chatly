import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { doc, onSnapshot, type QueryDocumentSnapshot } from 'firebase/firestore';
import {
  MessageSquare,
  Users,
  X,
  Download,
  UserSearch,
  Settings,
  Sun,
  Moon,
  LogOut,
  Search,
  Sparkles,
  ArrowUpRight,
  Plus,
  Shield,
  UserPlus,
  Lock,
  FolderLock,
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  RefreshCw,
} from 'lucide-react';
import { db } from '../../services/firebase/config';
import { useAuth } from '../../contexts/AuthContext';
import { useCall } from '../../contexts/CallContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { Avatar } from '../../components/common/Avatar';
import { StoredImage, StoredVideo } from '../../components/common/StoredMedia';
import { downloadStoredFile } from '../../services/storage/firestoreFileStore';
import { ChatSidebar } from '../../components/chat/ChatSidebar';
import { ChatWindow } from '../../components/chat/ChatWindow';
import { ChatDetailsPanel } from '../../components/chat/ChatDetailsPanel';
import { UserSearchPanel } from '../../components/chat/UserSearchModal';
import { CreateGroupModal } from '../../components/chat/CreateGroupModal';
import { CreatePollModal } from '../../components/chat/CreatePollModal';
import { StatusNoteModal } from '../../components/chat/StatusNoteModal';
import { ForwardModal } from '../../components/chat/ForwardModal';
import { ReportUserModal } from '../../components/chat/ReportUserModal';
import { GlobalSearchModal } from '../../components/chat/GlobalSearchModal';
import { DeviceSyncController } from '../../components/sync/DeviceSyncController';
import { HiddenChatPinModal } from '../../components/common/HiddenChatPinModal';
import { LogoutConfirmModal } from '../../components/common/LogoutConfirmModal';
import { AdminCommandBar } from '../../components/admin/AdminCommandBar';
import {
  cleanupDeliveredMessagesFromServer,
  filterMessagesBySyncState,
  getDeviceLogoutAtMs,
  getStoredDeviceSyncState,
  loadConversationMessagesFromLocalVault,
  mergeMessagesWithLocalVault,
  resolveDeviceSyncState,
  saveMessagesToLocalVault,
  syncLatestMessagesAfterLogin,
  type DeviceSyncState,
} from '../../services/sync/deviceSyncService';
import {
  getOrCreateDirectConversation,
  subscribeConversationMembers,
  subscribeUserConversations,
  toggleArchiveConversation,
  toggleHideConversation,
  togglePinConversation,
  updateConversationLabel,
} from '../../services/conversations/conversationService';
import {
  loadOlderMessages,
  markMessagesReadAndDelivered,
  sendMessage,
  subscribeMessages,
  subscribeTypingStates,
} from '../../services/messages/messageService';
import {
  createScheduledMessage,
  deleteScheduledMessage,
  markScheduledMessageSent,
  subscribeUserScheduledMessages,
} from '../../services/messages/scheduledMessageService';
import {
  DEFAULT_USER_SETTINGS,
  getUserPublicProfile,
  isStatusNoteActive,
  unblockUser,
  updateStatusNote,
  updateUserSettings,
} from '../../services/users/userService';
import { triggerDesktopAlert } from '../../services/notifications/notificationService';
import { logoutCurrentUser } from '../../services/auth/authService';
import { fetchPublicDesktopDownloadUrl } from '../../services/admin/adminService';
import { sweepExpiredDeletionsForPartner } from '../../services/users/accountDeletionService';
import {
  canSeePresence,
  evaluateInteractionPermission,
} from '../../services/friends/friendService';
import { formatConversationTime, playChimeSound } from '../../utils/validation';
import { getCallLogPreview } from '../../utils/callLog';
import { getSpecialMessagePreview } from '../../utils/specialMessages';
import {
  getAllChatDrafts,
  subscribeChatDrafts,
} from '../../utils/chatDrafts';
import {
  createHiddenChatPinFields,
  hasHiddenChatPin,
  verifyHiddenChatPin,
} from '../../utils/hiddenChat';
import {
  getAutoDndOnScreenShare,
  getStoredSidebarCollapsed,
  setStoredSidebarCollapsed,
} from '../../utils/quickReplies';
import type {
  ChatMessage,
  Conversation,
  ConversationLabel,
  ConversationMember,
  MessagePoll,
  ScheduledMessageRecord,
  TypingState,
  UserPublicProfile,
} from '../../types/chatly';

export default function MainChatPage() {
  const { conversationId: routeConvId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const {
    profile,
    ownerUid,
    privateInfo,
    blockedUsers,
    friendIds,
    incomingFriendRequestsCount,
    isAdmin,
    refreshPrivateInfo,
  } = useAuth();
  const { startCall } = useCall();
  const { resolvedTheme, setTheme } = useTheme();
  const { t, language } = useLanguage();
  const { showToast } = useToast();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [profilesMap, setProfilesMap] = useState<Record<string, UserPublicProfile>>({});
  const [unreadMap, setUnreadMap] = useState<Record<string, number>>({});
  const [mutedMap, setMutedMap] = useState<Record<string, boolean>>({});
  const [pinnedMap, setPinnedMap] = useState<Record<string, boolean>>({});
  const [pinnedAtMap, setPinnedAtMap] = useState<Record<string, number>>({});
  const [archivedMap, setArchivedMap] = useState<Record<string, boolean>>({});
  const [hiddenMap, setHiddenMap] = useState<Record<string, boolean>>({});
  const [draftsMap, setDraftsMap] = useState<Record<string, string>>({});
  const [labelMap, setLabelMap] = useState<Record<string, ConversationLabel>>({});
  const [scheduledMessages, setScheduledMessages] = useState<ScheduledMessageRecord[]>([]);
  const [pendingDrop, setPendingDrop] = useState<{ convId: string; files: File[] } | null>(null);
  const [authorizedHiddenConvId, setAuthorizedHiddenConvId] = useState<string | null>(null);
  const [hiddenPinModal, setHiddenPinModal] = useState<{
    open: boolean;
    mode: 'unlock' | 'setup';
    targetConvId: string | null;
  }>({ open: false, mode: 'unlock', targetConvId: null });
  const [activeMembers, setActiveMembers] = useState<ConversationMember[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [oldestSnap, setOldestSnap] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typingUsers, setTypingUsers] = useState<TypingState[]>([]);
  const [syncState, setSyncState] = useState<DeviceSyncState | null>(() =>
    profile?.uid ? getStoredDeviceSyncState(profile.uid) : null
  );
  const [forceOpenSyncModal, setForceOpenSyncModal] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [vaultMessages, setVaultMessages] = useState<ChatMessage[]>([]);
  const catchupRanForUidRef = useRef<string>('');
  const syncStateRef = useRef<DeviceSyncState | null>(syncState);
  syncStateRef.current = syncState;

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    getStoredSidebarCollapsed()
  );
  const [detailsOpen, setDetailsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [showSearchInChat, setShowSearchInChat] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [showNewMessageModal, setShowNewMessageModal] = useState(false);
  const [newMessageInitialQuery, setNewMessageInitialQuery] = useState('');
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [showCreatePollModal, setShowCreatePollModal] = useState(false);
  const [showStatusNoteModal, setShowStatusNoteModal] = useState(false);
  const [forwardingMessages, setForwardingMessages] = useState<ChatMessage[]>([]);
  const [sidebarReportTarget, setSidebarReportTarget] = useState<{
    user: UserPublicProfile;
    conversationId: string;
  } | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<{
    url: string;
    title?: string;
    kind?: 'image' | 'video';
    gallery?: Array<{ url: string; title?: string; kind: 'image' | 'video' }>;
    index?: number;
  } | null>(null);
  const [downloadUrl, setDownloadUrl] = useState('');

  const isDesktopApp =
    typeof window !== 'undefined' && Boolean(window.chatlyDesktop?.isDesktop);

  useEffect(() => {
    if (isDesktopApp) return;
    let cancelled = false;
    fetchPublicDesktopDownloadUrl().then((url) => {
      if (!cancelled && url) setDownloadUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [isDesktopApp]);

  const prevLastMsgIdsRef = useRef<Record<string, string>>({});
  const routeConvIdRef = useRef<string | undefined>(routeConvId);
  routeConvIdRef.current = routeConvId;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const profilesMapRef = useRef<Record<string, UserPublicProfile>>(profilesMap);
  profilesMapRef.current = profilesMap;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const tRef = useRef(t);
  tRef.current = t;
  const languageRef = useRef(language);
  languageRef.current = language;
  const sendingScheduledIdsRef = useRef<Set<string>>(new Set());
  const conversationsRef = useRef<Conversation[]>(conversations);
  conversationsRef.current = conversations;
  const hiddenMapRef = useRef<Record<string, boolean>>(hiddenMap);
  hiddenMapRef.current = hiddenMap;
  const soundEnabled = privateInfo?.settings?.soundEnabled !== false;
  const hiddenPinConfigured = hasHiddenChatPin(privateInfo?.settings);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === routeConvId) || null,
    [conversations, routeConvId]
  );

  const screenSharingRef = useRef(false);

  useEffect(() => {
    const onScreenShareChange = (evt: Event) => {
      const active = Boolean((evt as CustomEvent<{ active?: boolean }>).detail?.active);
      screenSharingRef.current = active;
    };
    window.addEventListener('chatly:screen-share-change', onScreenShareChange);
    return () => window.removeEventListener('chatly:screen-share-change', onScreenShareChange);
  }, []);

  // Cmd/Ctrl+K opens quick people search, Ctrl/Cmd+1..9 jumps between visible chats, Lightbox arrows
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setNewMessageInitialQuery('');
        setShowNewMessageModal(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowGlobalSearch(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const visible = conversationsRef.current.filter((c) => !hiddenMapRef.current[c.id]);
        if (visible[idx]) {
          e.preventDefault();
          navigateRef.current(`/chat/${visible[idx].id}`);
        }
        return;
      }
      if (lightboxMedia) {
        if (e.key === 'Escape') {
          setLightboxMedia(null);
        } else if (
          e.key === 'ArrowRight' &&
          lightboxMedia.gallery &&
          lightboxMedia.gallery.length > 1
        ) {
          const cur = lightboxMedia.index ?? 0;
          const nextIdx = (cur + 1) % lightboxMedia.gallery.length;
          const next = lightboxMedia.gallery[nextIdx];
          setLightboxMedia({ ...next, gallery: lightboxMedia.gallery, index: nextIdx });
        } else if (
          e.key === 'ArrowLeft' &&
          lightboxMedia.gallery &&
          lightboxMedia.gallery.length > 1
        ) {
          const cur = lightboxMedia.index ?? 0;
          const prevIdx = (cur - 1 + lightboxMedia.gallery.length) % lightboxMedia.gallery.length;
          const prev = lightboxMedia.gallery[prevIdx];
          setLightboxMedia({ ...prev, gallery: lightboxMedia.gallery, index: prevIdx });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxMedia]);

  // Subscribe to user's conversations + sound/desktop alerts
  useEffect(() => {
    if (!profile) return;
    return subscribeUserConversations(profile.uid, (nextConvs) => {
      setConversations(nextConvs);
      for (const c of nextConvs) {
        const key = `${c.lastMessageAt?.toMillis?.() || 0}:${c.lastMessageSenderId}`;
        if (
          prevLastMsgIdsRef.current[c.id] &&
          prevLastMsgIdsRef.current[c.id] !== key &&
          c.lastMessageSenderId &&
          c.lastMessageSenderId !== profile.uid
        ) {
          const isMuted = Boolean(mutedMap[c.id]);
          const isHidden = Boolean(hiddenMapRef.current[c.id]);
          const isAutoDnd = screenSharingRef.current && getAutoDndOnScreenShare();
          if (isHidden || isAutoDnd) {
            prevLastMsgIdsRef.current[c.id] = key;
            continue;
          }
          if (soundEnabled && !isMuted) {
            playChimeSound('message');
          }
          if (privateInfo?.settings?.messageNotifications !== false && !isMuted) {
            const callPrev = getCallLogPreview(
              c.lastMessageText,
              c.lastMessageType,
              profile.uid,
              languageRef.current
            );
            const specialPrev = callPrev
              ? null
              : getSpecialMessagePreview(c.lastMessageText, languageRef.current);
            const preview = callPrev
              ? callPrev.text
              : specialPrev || c.lastMessageText || tRef.current('chat.receivedMsg');
            const senderId = c.lastMessageSenderId;

            const notifyWithSender = (senderProfile?: UserPublicProfile | null) => {
              const nickname = c.nicknames?.[senderId];
              const senderName = nickname || senderProfile?.displayName || tRef.current('chat.someone');
              const isGroup = c.type === 'group';
              const groupName = c.groupName || tRef.current('chat.groupChat');
              const title = isGroup ? groupName : senderName;
              const body = isGroup ? `${senderName}: ${preview}` : preview;
              const avatarUrl = isGroup
                ? c.groupAvatar || senderProfile?.avatar
                : senderProfile?.avatar;
              const openChat = () => navigateRef.current(`/chat/${c.id}`);

              if (document.hidden || !document.hasFocus()) {
                triggerDesktopAlert(title, body, {
                  icon: avatarUrl,
                  tag: `msg-${c.id}`,
                  force: true,
                  routePath: `/chat/${c.id}`,
                  onClick: openChat,
                });
              } else if (c.id !== routeConvIdRef.current) {
                showToastRef.current(title, 'info', body, {
                  avatar: {
                    src: avatarUrl,
                    name: isGroup ? groupName : senderProfile?.displayName || senderName,
                    isGroup: isGroup && !avatarUrl,
                  },
                  onClick: openChat,
                });
              }
            };

            const cachedSender = profilesMapRef.current[senderId];
            if (cachedSender) {
              notifyWithSender(cachedSender);
            } else {
              getUserPublicProfile(senderId)
                .then((fetched) => {
                  if (fetched) {
                    setProfilesMap((prev) => ({ ...prev, [fetched.uid]: fetched }));
                  }
                  notifyWithSender(fetched);
                })
                .catch(() => notifyWithSender(null));
            }
          }
        }
        prevLastMsgIdsRef.current[c.id] = key;
      }
    }, ownerUid || undefined);
  }, [profile?.uid, ownerUid, privateInfo?.settings?.messageNotifications, soundEnabled, mutedMap]);

  // Fetch participant profiles for conversations & sweep any expired-deleted partners
  useEffect(() => {
    if (!profile) return;
    if (conversations.length > 0) {
      sweepExpiredDeletionsForPartner(profile.uid, conversations).catch(() => {});
    }
    const neededUids = new Set<string>();
    conversations.forEach((c) => {
      c.participants.forEach((uid) => {
        if (uid !== profile.uid) neededUids.add(uid);
      });
    });

    const missing = Array.from(neededUids).filter((uid) => !profilesMap[uid]);
    if (missing.length > 0) {
      Promise.all(missing.map((uid) => getUserPublicProfile(uid).catch(() => null))).then((docs) => {
        setProfilesMap((prev) => {
          const next = { ...prev };
          docs.forEach((d) => {
            if (d) next[d.uid] = d;
          });
          return next;
        });
      });
    }
  }, [conversations, profile?.uid]);

  // Subscribe to unread counts, mute, pin & archive states for conversations
  useEffect(() => {
    if (!profile || conversations.length === 0) return;
    const unsubs = conversations.slice(0, 50).map((c) =>
      onSnapshot(
        doc(db, 'conversations', c.id, 'members', profile.uid),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            setUnreadMap((prev) => ({ ...prev, [c.id]: Number(data.unreadCount || 0) }));
            setMutedMap((prev) => ({ ...prev, [c.id]: Boolean(data.muted) }));
            setPinnedMap((prev) => ({ ...prev, [c.id]: Boolean(data.pinned) }));
            setPinnedAtMap((prev) => ({
              ...prev,
              [c.id]: data.pinnedAt?.toMillis?.() ?? 0,
            }));
            setArchivedMap((prev) => ({ ...prev, [c.id]: Boolean(data.archived) }));
            setHiddenMap((prev) => ({ ...prev, [c.id]: Boolean(data.hidden) }));
            setLabelMap((prev) => ({
              ...prev,
              [c.id]: (data.label as ConversationLabel) || '',
            }));
          }
        },
        () => {}
      )
    );
    return () => unsubs.forEach((u) => u());
  }, [conversations.map((c) => c.id).join(','), profile?.uid]);

  // Track per-conversation auto-saved drafts
  useEffect(() => {
    if (!profile?.uid) {
      setDraftsMap({});
      return;
    }
    setDraftsMap(getAllChatDrafts(profile.uid));
    return subscribeChatDrafts(profile.uid, setDraftsMap);
  }, [profile?.uid]);

  // Re-lock hidden chat authorization only after leaving the authorized conversation
  const prevRouteConvIdRef = useRef<string | undefined>(routeConvId);
  useEffect(() => {
    const prev = prevRouteConvIdRef.current;
    prevRouteConvIdRef.current = routeConvId;
    if (
      authorizedHiddenConvId &&
      prev === authorizedHiddenConvId &&
      routeConvId !== authorizedHiddenConvId
    ) {
      setAuthorizedHiddenConvId(null);
    }
  }, [routeConvId, authorizedHiddenConvId]);

  // Subscribe to pending scheduled messages owned by the current user
  useEffect(() => {
    if (!profile?.uid) {
      setScheduledMessages([]);
      return;
    }
    return subscribeUserScheduledMessages(profile.uid, setScheduledMessages, ownerUid || undefined);
  }, [profile?.uid, ownerUid]);

  // Lightweight client dispatcher: sends due scheduled messages while Chatly is open
  useEffect(() => {
    if (!profile || scheduledMessages.length === 0) return;

    const flushDue = async () => {
      const now = Date.now();
      for (const item of scheduledMessages) {
        if (item.status !== 'pending') continue;
        const dueMs = item.sendAt?.toMillis?.() ?? Infinity;
        if (dueMs > now) continue;
        if (sendingScheduledIdsRef.current.has(item.id)) continue;
        const conv = conversationsRef.current.find((c) => c.id === item.conversationId);
        if (!conv) continue;
        sendingScheduledIdsRef.current.add(item.id);
        try {
          await sendMessage({
            conversationId: conv.id,
            senderId: profile.uid,
            senderName: profile.displayName,
            participants: conv.participants,
            content: item.content,
            conversationTitle: conv.type === 'group' ? conv.groupName : undefined,
            disappearingDurationSec: conv.disappearingDurationSec,
          });
          await markScheduledMessageSent(item.id);
        } catch {
          // Leave pending for retry on next tick
        } finally {
          sendingScheduledIdsRef.current.delete(item.id);
        }
      }
    };

    flushDue();
    const timer = window.setInterval(flushDue, 15_000);
    return () => window.clearInterval(timer);
  }, [profile, scheduledMessages]);

  // Sync unread count to browser tab title & Electron desktop tray/taskbar (exclude hidden chats)
  const totalUnreadMessages = useMemo(
    () =>
      Object.entries(unreadMap).reduce(
        (sum, [cid, n]) => sum + (!hiddenMap[cid] && n > 0 ? n : 0),
        0
      ),
    [unreadMap, hiddenMap]
  );

  useEffect(() => {
    document.title =
      totalUnreadMessages > 0
        ? `(${totalUnreadMessages}) EChatly`
        : 'EChatly';
    const desktop = (window as { chatlyDesktop?: { setUnreadCount?: (count: number) => void } })
      .chatlyDesktop;
    desktop?.setUnreadCount?.(totalUnreadMessages);
    return () => {
      document.title = 'EChatly';
    };
  }, [totalUnreadMessages]);

  // Subscribe to partner live profile for presence & status note updates
  const partnerUid = useMemo(() => {
    if (!activeConversation || activeConversation.type !== 'direct' || !profile) return null;
    return activeConversation.participants.find((id) => id !== profile.uid) || null;
  }, [activeConversation, profile?.uid]);

  useEffect(() => {
    if (!partnerUid) return;
    return onSnapshot(
      doc(db, 'users', partnerUid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserPublicProfile;
          setProfilesMap((prev) => ({ ...prev, [partnerUid]: data }));
        }
      },
      () => {}
    );
  }, [partnerUid]);

  // Refresh active group members when opening a group thread
  useEffect(() => {
    if (!activeConversation || activeConversation.type !== 'group' || !profile) return;
    const others = activeConversation.participants.filter((id) => id !== profile.uid).slice(0, 20);
    if (others.length === 0) return;
    Promise.all(others.map((uid) => getUserPublicProfile(uid).catch(() => null))).then((docs) => {
      setProfilesMap((prev) => {
        const next = { ...prev };
        docs.forEach((d) => {
          if (d) next[d.uid] = d;
        });
        return next;
      });
    });
  }, [activeConversation?.id, activeConversation?.participants.join(','), profile?.uid]);

  // Initialize Zalo-style device trust & sync state + listen for updates
  useEffect(() => {
    if (!profile?.uid) return;
    let cancelled = false;
    resolveDeviceSyncState(profile.uid).then((st) => {
      if (!cancelled) setSyncState(st);
    });
    const onSyncEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid?: string; state?: DeviceSyncState }>).detail;
      if (detail?.uid === profile.uid && detail.state) {
        setSyncState(detail.state);
      }
    };
    window.addEventListener('chatly:device-sync-state-change', onSyncEvent);
    return () => {
      cancelled = true;
      window.removeEventListener('chatly:device-sync-state-change', onSyncEvent);
    };
  }, [profile?.uid]);

  // Auto catch-up sync latest messages when a previously logged-in device logs back in after normal logout
  useEffect(() => {
    const uid = profile?.uid;
    if (!uid || conversations.length === 0) return;
    if (!syncState || syncState.status === 'pending_sync') return;
    if (catchupRanForUidRef.current === uid) return;
    if (getDeviceLogoutAtMs(uid) <= 0) return;

    catchupRanForUidRef.current = uid;
    let cancelled = false;
    syncLatestMessagesAfterLogin(uid, conversationsRef.current)
      .then((res) => {
        if (cancelled || res.syncedMessages <= 0) return;
        showToastRef.current(
          languageRef.current === 'vi'
            ? `Đã tự động đồng bộ ${res.syncedMessages} tin nhắn mới nhất.`
            : `Auto-synced ${res.syncedMessages} latest messages.`,
          'success'
        );
      })
      .catch(() => {
        catchupRanForUidRef.current = '';
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.uid, syncState?.status, conversations.length]);

  // Load synced local history vault for the active conversation (and refresh on backup restore/clear)
  useEffect(() => {
    if (!profile?.uid || !routeConvId || syncState?.status === 'pending_sync') {
      setVaultMessages([]);
      return;
    }
    let cancelled = false;
    const loadVault = () => {
      loadConversationMessagesFromLocalVault(profile.uid, routeConvId)
        .then((rows) => {
          if (!cancelled) setVaultMessages(rows);
        })
        .catch(() => {
          if (!cancelled) setVaultMessages([]);
        });
    };
    loadVault();
    const onVaultUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid?: string }>).detail;
      if (!detail?.uid || detail.uid === profile.uid) {
        loadVault();
      }
    };
    window.addEventListener('chatly:local-vault-updated', onVaultUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('chatly:local-vault-updated', onVaultUpdated);
    };
  }, [profile?.uid, routeConvId, syncState?.status, syncState?.syncedAtMs]);

  // Subscribe to active conversation messages, members, and typing states
  useEffect(() => {
    if (!routeConvId || !profile) {
      setMessages([]);
      setTypingUsers([]);
      setActiveMembers([]);
      return;
    }
    setLoadingMessages(true);
    let latestItems: ChatMessage[] = [];

    const syncReceipts = (items: ChatMessage[]) => {
      const isActivelyViewing =
        !document.hidden &&
        document.hasFocus() &&
        syncStateRef.current?.status !== 'pending_sync';
      void markMessagesReadAndDelivered({
        conversationId: routeConvId,
        currentUid: profile.uid,
        messages: items,
        sendReadReceipt: isActivelyViewing && profile.privacyReadReceipts !== false,
        clearUnread: isActivelyViewing,
      });
    };

    const unsubMsgs = subscribeMessages(routeConvId, 40, (items, oldest, more) => {
      latestItems = items;
      setMessages(items);
      setOldestSnap(oldest);
      setHasMoreMessages(more);
      setLoadingMessages(false);

      // Persist received/sent messages into local vault when this device is trusted/synced,
      // then run Zalo-style 14-day server relay cleanup on already-delivered own messages.
      if (syncStateRef.current?.status !== 'pending_sync') {
        const conv = conversationsRef.current.find((c) => c.id === routeConvId);
        const isMyDoc = Boolean(conv?.directKey?.startsWith('mydoc_'));
        void saveMessagesToLocalVault(profile.uid, routeConvId, items).then((saved) => {
          if (saved && conv && !isMyDoc) {
            void cleanupDeliveredMessagesFromServer({
              uid: profile.uid,
              conversationId: routeConvId,
              participants: conv.participants || [],
              messages: items,
              isMyDocument: false,
            });
          }
        });
      }

      syncReceipts(items);
    });

    const handleActiveReturn = () => {
      if (!document.hidden && document.hasFocus() && latestItems.length > 0) {
        syncReceipts(latestItems);
      }
    };

    window.addEventListener('focus', handleActiveReturn);
    document.addEventListener('visibilitychange', handleActiveReturn);

    const unsubMembers = subscribeConversationMembers(routeConvId, setActiveMembers);
    const unsubTyping = subscribeTypingStates(routeConvId, profile.uid, setTypingUsers);

    return () => {
      window.removeEventListener('focus', handleActiveReturn);
      document.removeEventListener('visibilitychange', handleActiveReturn);
      unsubMsgs();
      unsubMembers();
      unsubTyping();
    };
  }, [routeConvId, profile?.uid, profile?.privacyReadReceipts]);

  const isPendingSync = syncState?.status === 'pending_sync';

  const displayConversations = useMemo(() => {
    if (!isPendingSync || !syncState) return conversations;
    return conversations.map((c) => {
      if (c.directKey?.startsWith('mydoc_')) return c;
      const lastMs = c.lastMessageAt?.toMillis?.() || 0;
      if (lastMs > 0 && lastMs < syncState.anchorMs) {
        return {
          ...c,
          lastMessageText:
            language === 'vi'
              ? 'Chưa đồng bộ lịch sử trên thiết bị này'
              : 'History not synced on this device',
          lastMessageType: 'text',
          lastMessageSenderId: '',
        };
      }
      return c;
    });
  }, [conversations, isPendingSync, syncState, language]);

  const { visible: displayedMessages, hiddenOldCount } = useMemo(() => {
    const isMyDoc = Boolean(activeConversation?.directKey?.startsWith('mydoc_'));
    if (isPendingSync && !isMyDoc) {
      return filterMessagesBySyncState(messages, syncState, false);
    }
    const merged = mergeMessagesWithLocalVault(messages, vaultMessages);
    return { visible: merged, hiddenOldCount: 0 };
  }, [messages, vaultMessages, syncState, isPendingSync, activeConversation?.directKey]);

  if (!profile) return null;

  const partner = partnerUid ? profilesMap[partnerUid] || null : null;
  const isBlocked = Boolean(partner && blockedUsers.some((b) => b.targetUid === partner.uid));
  const myActiveNote = isStatusNoteActive(profile);
  const fullName =
    profile.displayName?.trim() || profile.username || (language === 'vi' ? 'bạn' : 'there');
  const firstName = fullName.split(/\s+/)[0];

  const activeContactsCount = Object.values(profilesMap).filter(
    (u) => u.uid !== profile.uid && canSeePresence(u, friendIds.has(u.uid))
  ).length;
  const groupCount = conversations.filter((c) => c.type === 'group' && !hiddenMap[c.id]).length;
  const recentConversations = displayConversations.filter((c) => !hiddenMap[c.id]).slice(0, 3);
  const isActiveConversationLocked = Boolean(
    activeConversation &&
      hiddenMap[activeConversation.id] &&
      authorizedHiddenConvId !== activeConversation.id
  );

  const handleLoadOlder = async () => {
    if (!routeConvId || !oldestSnap || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await loadOlderMessages(routeConvId, oldestSnap, 30);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.messages.filter((m) => !existingIds.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setOldestSnap(older.oldestSnap);
      setHasMoreMessages(older.hasMore);

      // Persist scrolled older messages into local vault (and clean expired delivered own copies)
      if (profile?.uid && syncStateRef.current?.status !== 'pending_sync' && older.messages.length > 0) {
        const conv = conversationsRef.current.find((c) => c.id === routeConvId);
        const isMyDoc = Boolean(conv?.directKey?.startsWith('mydoc_'));
        void saveMessagesToLocalVault(profile.uid, routeConvId, older.messages).then((saved) => {
          if (saved && conv && !isMyDoc) {
            void cleanupDeliveredMessagesFromServer({
              uid: profile.uid,
              conversationId: routeConvId,
              participants: conv.participants || [],
              messages: older.messages,
              isMyDocument: false,
            });
          }
        });
      }
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleStartDirectChat = async (target: UserPublicProfile) => {
    const isBlockedTarget = blockedUsers.some((b) => b.targetUid === target.uid);
    const perm = evaluateInteractionPermission({
      action: 'message',
      targetProfile: target,
      isFriend: friendIds.has(target.uid),
      isBlockedByMe: isBlockedTarget,
    });
    if (!perm.allowed) {
      const desc =
        perm.reason === 'blocked'
          ? t('friends.messageBlocked')
          : t('friends.messageFriendsOnly', { name: target.displayName });
      showToast(t('friends.messagesRestrictedBtn'), 'error', desc);
      return;
    }

    try {
      setProfilesMap((prev) => ({ ...prev, [target.uid]: target }));
      const convId = await getOrCreateDirectConversation(profile.uid, target.uid);
      setShowNewMessageModal(false);
      navigate(`/chat/${convId}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      const lower = msg.toLowerCase();
      if (lower.includes('permission') || lower.includes('insufficient')) {
        showToast(
          t('friends.messagesRestrictedBtn'),
          'error',
          t('friends.messageFriendsOnly', { name: target.displayName })
        );
      } else {
        showToast(t('chat.couldNotOpen'), 'error', msg);
      }
    }
  };

  const handleCreatePoll = async (poll: MessagePoll) => {
    if (!activeConversation || activeConversation.type !== 'group') return;
    await sendMessage({
      conversationId: activeConversation.id,
      senderId: profile.uid,
      senderName: profile.displayName,
      participants: activeConversation.participants,
      content: poll.question,
      type: 'poll',
      poll,
      conversationTitle: activeConversation.groupName,
      disappearingDurationSec: activeConversation.disappearingDurationSec,
    });
  };

  const toggleTheme = () => {
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    updateUserSettings(profile.uid, {
      ...(privateInfo?.settings || DEFAULT_USER_SETTINGS),
      theme: nextTheme,
    })
      .then(() => refreshPrivateInfo())
      .catch(() => {});
  };

  const getConvPreviewMeta = (conv: Conversation) => {
    if (conv.type === 'group') {
      return {
        title: conv.groupName || t('chat.groupChat'),
        avatar: conv.groupAvatar,
        isGroup: true,
        isOnline: false,
      };
    }
    const uid = conv.participants.find((id) => id !== profile.uid);
    const p = uid ? profilesMap[uid] : undefined;
    return {
      title: (uid && conv.nicknames?.[uid]) || p?.displayName || t('chat.chatlyUser'),
      avatar: p?.avatar,
      isGroup: false,
      isOnline: Boolean(p && canSeePresence(p, friendIds.has(p.uid))),
    };
  };

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-[#ECECE8] dark:bg-[#090908] lg:p-2 lg:gap-2">
      {/* Desktop Top Floating Command Bar */}
      <header className="hidden lg:flex items-center justify-between gap-2 xl:gap-3 h-[52px] px-2.5 xl:px-3 rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] shadow-[0_1px_2px_rgba(20,20,19,0.03)] shrink-0">
        {/* Left: Brand + Primary Workspace Switcher */}
        <div className="flex items-center gap-2.5 xl:gap-3.5 shrink-0">
          <Link to="/chat" className="pl-1 shrink-0" title={t('chat.home')}>
            <ChatlyLogo size="sm" />
          </Link>

          <div className="h-5 w-px bg-[#E4E4E0] dark:bg-[#282825] shrink-0" />

          <nav className="flex items-center gap-0.5 xl:gap-1" aria-label={t('chat.primaryNav')}>
            <Link
              to="/chat"
              className="inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl bg-[#EFEFEC] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              {t('nav.inbox')}
              {totalUnreadMessages > 0 && (
                <span className="ml-0.5 font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-[#2563EB] text-white tabular-nums">
                  {totalUnreadMessages > 99 ? '99+' : totalUnreadMessages}
                </span>
              )}
            </Link>
            <Link
              to="/friends"
              className="inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#F7F7F5] dark:hover:bg-[#1E1E1B] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {t('nav.friends')}
              {incomingFriendRequestsCount > 0 && (
                <span className="ml-0.5 font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-[#2563EB] text-white tabular-nums">
                  {incomingFriendRequestsCount > 99 ? '99+' : incomingFriendRequestsCount}
                </span>
              )}
            </Link>
            <Link
              to="/groups"
              className="inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#F7F7F5] dark:hover:bg-[#1E1E1B] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5" />
              {t('nav.groups')}
            </Link>
            <Link
              to="/documents"
              className="inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#F7F7F5] dark:hover:bg-[#1E1E1B] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <FolderLock className="w-3.5 h-3.5" />
              {t('nav.myDoc')}
            </Link>
          </nav>
        </div>

        {/* Center: Command Search Trigger + Global Message Search */}
        <div
          className={`flex items-center gap-1.5 flex-1 min-w-0 ${
            isAdmin ? 'max-w-[240px] xl:max-w-[280px] 2xl:max-w-[360px]' : 'max-w-[360px]'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setNewMessageInitialQuery('');
              setShowNewMessageModal(true);
            }}
            className="flex items-center justify-between gap-2 flex-1 min-w-0 px-2.5 xl:px-3 py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#6E6E68] dark:text-[#9A9A92] hover:border-[#C8C8C0] dark:hover:border-[#3A3A35] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 text-xs truncate min-w-0">
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t('nav.findPlaceholder')}</span>
            </span>
            <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded-md border border-[#E4E4E0] dark:border-[#2C2C28] bg-white dark:bg-[#181816] text-[#9A9A92] shrink-0">
              ⌘K
            </kbd>
          </button>
          <button
            type="button"
            onClick={() => setShowGlobalSearch(true)}
            title={t('globalSearch.btnTitle')}
            aria-label={t('globalSearch.btnTitle')}
            className="p-2 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:border-[#2563EB]/40 transition-colors cursor-pointer shrink-0"
          >
            <MessageSquareText className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right: Quick Status Note, Theme, Settings, Profile */}
        <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowStatusNoteModal(true)}
            title={t('nav.updateNote')}
            aria-label={t('nav.updateNote')}
            className="hidden xl:inline-flex items-center gap-1.5 max-w-[150px] px-2 xl:px-2.5 py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB]/50 text-xs transition-colors cursor-pointer shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
            <span className="hidden 2xl:inline truncate text-[#141413] dark:text-[#E5E4DE]">
              {myActiveNote ? profile.statusNote : t('nav.setStatus')}
            </span>
          </button>

          {!isDesktopApp && downloadUrl && (
            <a
              href={downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={t('nav.downloadDesktop')}
              aria-label={t('nav.downloadDesktop')}
              className="inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB]/50 text-[#141413] dark:text-[#F5F4F0] hover:text-[#2563EB] dark:hover:text-[#60A5FA] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">{t('nav.downloadForWindows')}</span>
            </a>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            title={resolvedTheme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
            aria-label={t('common.toggleTheme')}
            className="p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer shrink-0"
          >
            {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {isAdmin && (
            <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
              <AdminCommandBar />
              <Link
                to="/admin"
                title={t('nav.adminPanel')}
                aria-label={t('nav.adminPanel')}
                className="inline-flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/18 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">{t('common.admin')}</span>
              </Link>
            </div>
          )}

          <Link
            to="/settings"
            title={t('common.settings')}
            aria-label={t('common.settings')}
            className="p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors shrink-0"
          >
            <Settings className="w-4 h-4" />
          </Link>

          <button
            type="button"
            onClick={() => setLogoutModalOpen(true)}
            title={t('common.logOut')}
            aria-label={t('common.logOut')}
            className="p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>

          <div className="h-5 w-px bg-[#E4E4E0] dark:bg-[#282825] mx-0.5 shrink-0" />

          <Link
            to="/profile"
            title={profile.displayName}
            className="inline-flex items-center gap-2 pl-1 pr-1.5 py-1 rounded-xl hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors shrink-0"
          >
            <Avatar
              src={profile.avatar}
              name={profile.displayName}
              size="xs"
              isOnline={profile.isOnline}
              showPresence
            />
            <span className="hidden 2xl:inline text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] max-w-[96px] truncate">
              {firstName}
            </span>
          </Link>
        </div>
      </header>

      {/* Main Floating Island Stage */}
      <div className="flex-1 min-h-0 flex lg:gap-2 overflow-hidden">
        {/* Left Floating Card: Inbox Sidebar + Mobile Bottom Nav */}
        <div
          className={`${
            routeConvId ? 'hidden lg:flex' : 'flex flex-col w-full lg:w-auto'
          } h-full shrink-0`}
        >
          <div className="flex-1 min-h-0 flex">
            <ChatSidebar
              currentUser={profile}
              conversations={displayConversations}
              profilesMap={profilesMap}
              unreadMap={unreadMap}
              pinnedMap={pinnedMap}
              pinnedAtMap={pinnedAtMap}
              archivedMap={archivedMap}
              hiddenMap={hiddenMap}
              draftsMap={draftsMap}
              hiddenPinConfigured={hiddenPinConfigured}
              labelMap={labelMap}
              activeConversationId={routeConvId || null}
              collapsed={sidebarCollapsed}
              onToggleCollapse={() =>
                setSidebarCollapsed((c) => {
                  const next = !c;
                  setStoredSidebarCollapsed(next);
                  return next;
                })
              }
              onSelectConversation={(id, skipHiddenPin) => {
                if (hiddenMap[id] && !skipHiddenPin && authorizedHiddenConvId !== id) {
                  if (hiddenPinConfigured) {
                    setHiddenPinModal({ open: true, mode: 'unlock', targetConvId: id });
                    return;
                  }
                }
                if (hiddenMap[id]) {
                  setAuthorizedHiddenConvId(id);
                }
                navigate(`/chat/${id}`);
              }}
              onTogglePin={(convId, nextPinned) => {
                togglePinConversation(convId, profile.uid, nextPinned).catch((err: unknown) =>
                  showToast(t('common.error'), 'error', (err as Error).message)
                );
              }}
              onToggleArchive={(convId, nextArchived) => {
                toggleArchiveConversation(convId, profile.uid, nextArchived)
                  .then(() => {
                    showToast(
                      nextArchived ? t('sidebar.archivedToast') : t('sidebar.unarchivedToast'),
                      'info'
                    );
                  })
                  .catch((err: unknown) =>
                    showToast(t('common.error'), 'error', (err as Error).message)
                  );
              }}
              onToggleHide={(convId, nextHidden) => {
                if (nextHidden && !hiddenPinConfigured) {
                  setHiddenPinModal({ open: true, mode: 'setup', targetConvId: convId });
                  return;
                }
                toggleHideConversation(convId, profile.uid, nextHidden)
                  .then(() => {
                    if (nextHidden) {
                      if (routeConvId === convId) navigate('/chat');
                      if (authorizedHiddenConvId === convId) setAuthorizedHiddenConvId(null);
                      showToast(t('hidden.hiddenToast'), 'info');
                    } else {
                      showToast(t('hidden.unhiddenToast'), 'info');
                    }
                  })
                  .catch((err: unknown) =>
                    showToast(t('common.error'), 'error', (err as Error).message)
                  );
              }}
              onVerifyHiddenPin={(pin) => verifyHiddenChatPin(pin, privateInfo?.settings)}
              onDropFilesOnConversation={(convId, files) => {
                if (files.length === 0) return;
                setPendingDrop({ convId, files });
                if (routeConvId !== convId) {
                  navigate(`/chat/${convId}`);
                }
              }}
              onChangeLabel={(convId, nextLabel) => {
                updateConversationLabel(convId, profile.uid, nextLabel).catch((err: unknown) =>
                  showToast(t('common.error'), 'error', (err as Error).message)
                );
              }}
              onOpenNewMessage={(initialQuery) => {
                setNewMessageInitialQuery(initialQuery || '');
                setShowNewMessageModal(true);
              }}
              onOpenCreateGroup={() => setShowCreateGroupModal(true)}
              onOpenStatusNote={() => setShowStatusNoteModal(true)}
              onStartDirectWithUser={handleStartDirectChat}
              onReportUser={(user, convId) =>
                setSidebarReportTarget({ user, conversationId: convId })
              }
            />
          </div>

          {/* Mobile bottom navigation */}
          <nav
            aria-label={t('chat.mobileNav')}
            className="lg:hidden border-t border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#141413] px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-0.5 shrink-0"
          >
            <Link
              to="/chat"
              className="flex flex-col items-center gap-0.5 py-0.5 text-[#2563EB] dark:text-[#60A5FA] text-[10px] font-medium whitespace-nowrap"
            >
              <MessageSquare className="w-5 h-5" />
              <span>{t('nav.inbox')}</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setNewMessageInitialQuery('');
                setShowNewMessageModal(true);
              }}
              className="flex flex-col items-center gap-0.5 py-0.5 text-[#6E6E68] dark:text-[#9A9A92] text-[10px] font-medium whitespace-nowrap cursor-pointer"
            >
              <UserSearch className="w-5 h-5" />
              <span>{t('nav.people')}</span>
            </button>
            <Link
              to="/friends"
              className="relative flex flex-col items-center gap-0.5 py-0.5 text-[#6E6E68] dark:text-[#9A9A92] text-[10px] font-medium whitespace-nowrap"
            >
              <UserPlus className="w-5 h-5" />
              {incomingFriendRequestsCount > 0 && (
                <span className="absolute top-0 right-[calc(50%-14px)] min-w-4 h-4 px-1 rounded-full bg-[#2563EB] text-white text-[9px] font-mono font-semibold flex items-center justify-center tabular-nums">
                  {incomingFriendRequestsCount > 9 ? '9+' : incomingFriendRequestsCount}
                </span>
              )}
              <span>{t('nav.friends')}</span>
            </Link>
            <Link
              to="/groups"
              className="flex flex-col items-center gap-0.5 py-0.5 text-[#6E6E68] dark:text-[#9A9A92] text-[10px] font-medium whitespace-nowrap"
            >
              <Users className="w-5 h-5" />
              <span>{t('nav.groups')}</span>
            </Link>
            <Link
              to="/settings"
              className="flex flex-col items-center gap-0.5 py-0.5 text-[#6E6E68] dark:text-[#9A9A92] text-[10px] font-medium whitespace-nowrap"
            >
              <Settings className="w-5 h-5" />
              <span>{t('common.settings')}</span>
            </Link>
          </nav>
        </div>

        {/* Center Floating Card: Conversation Stage or Bento Welcome Dashboard */}
        <main
          className={`${
            routeConvId ? 'flex' : 'hidden lg:flex'
          } flex-1 min-w-0 h-full overflow-hidden lg:rounded-2xl lg:border lg:border-[#DFDFDA] dark:lg:border-[#242421] bg-[#F7F7F5] dark:bg-[#111110] lg:shadow-[0_1px_2px_rgba(20,20,19,0.03)]`}
        >
          {activeConversation && isActiveConversationLocked ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center">
                <Lock className="w-7 h-7" />
              </div>
              <div className="space-y-1 max-w-xs">
                <h2 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('hidden.unlockTitle')}
                </h2>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('hidden.unlockDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setHiddenPinModal({
                    open: true,
                    mode: 'unlock',
                    targetConvId: activeConversation.id,
                  })
                }
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                {t('hidden.unlockBtn')}
              </button>
            </div>
          ) : activeConversation ? (
            <div className="flex-1 min-h-0 flex flex-col">
              {isPendingSync && !activeConversation.directKey?.startsWith('mydoc_') && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[#2563EB]/8 dark:bg-[#2563EB]/14 border-b border-[#2563EB]/20 text-xs text-[#141413] dark:text-[#F5F4F0] shrink-0">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <RefreshCw className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                    <span className="truncate">
                      {hiddenOldCount > 0
                        ? language === 'vi'
                          ? `Có ${hiddenOldCount} tin nhắn cũ chưa đồng bộ trên thiết bị này.`
                          : `${hiddenOldCount} older messages are hidden until synced.`
                        : language === 'vi'
                          ? 'Thiết bị mới chưa đồng bộ lịch sử tin nhắn cũ.'
                          : 'Older chat history is not synced on this device yet.'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setForceOpenSyncModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer shrink-0"
                  >
                    {language === 'vi' ? 'Đồng bộ ngay' : 'Sync now'}
                  </button>
                </div>
              )}
              <div className="flex-1 min-h-0 flex">
            <ChatWindow
              conversation={activeConversation}
              currentUser={profile}
              partner={partner}
              profilesMap={profilesMap}
              messages={displayedMessages}
              loadingMessages={loadingMessages}
              hasMoreMessages={isPendingSync ? false : hasMoreMessages}
              loadingOlder={loadingOlder}
              typingUsers={typingUsers}
              isBlocked={isBlocked}
              showSearchBar={showSearchInChat}
              detailsOpen={detailsOpen}
              onBackMobile={() => navigate('/chat')}
              onToggleDetails={() => setDetailsOpen((o) => !o)}
              onToggleSearchBar={() => setShowSearchInChat((s) => !s)}
              onLoadOlder={handleLoadOlder}
              onStartCall={(callType) => {
                if (!partner) return;
                const hasContacted = Boolean(
                  activeConversation.lastMessageAt ||
                    (activeConversation.lastMessageText &&
                      activeConversation.lastMessageText.trim())
                );
                const perm = evaluateInteractionPermission({
                  action: 'call',
                  targetProfile: partner,
                  isFriend: friendIds.has(partner.uid),
                  hasContacted,
                  isBlockedByMe: isBlocked,
                });
                if (!perm.allowed) {
                  const desc =
                    perm.reason === 'blocked'
                      ? t('friends.callBlocked')
                      : perm.reason === 'contacts_only'
                        ? t('friends.callContactsOnly', { name: partner.displayName })
                        : t('friends.callFriendsOnly', { name: partner.displayName });
                  showToast(t('friends.callsDisabledBtn'), 'error', desc);
                  return;
                }
                startCall({
                  conversationId: activeConversation.id,
                  calleeId: partner.uid,
                  calleeName: partner.displayName,
                  calleeAvatar: partner.avatar,
                  calleePrivacyAllowCalls: partner.privacyAllowCalls || 'everyone',
                  hasContacted,
                  participantIds: activeConversation.participants,
                  callType,
                });
              }}
              onOpenPollModal={() => {
                if (activeConversation.type === 'group') {
                  setShowCreatePollModal(true);
                }
              }}
              onForwardMessage={(msg) => setForwardingMessages([msg])}
              onForwardMessages={(msgs) => setForwardingMessages(msgs)}
              onOpenLightbox={(url, title, kind, gallery) => {
                const index = gallery ? Math.max(0, gallery.findIndex((g) => g.url === url)) : 0;
                setLightboxMedia({ url, title, kind, gallery, index });
              }}
              onUnblockPartner={() => {
                if (partner) unblockUser(profile.uid, partner.uid);
              }}
              onLeftGroup={() => navigate('/chat')}
              scheduledMessages={scheduledMessages.filter(
                (item) => item.conversationId === activeConversation.id
              )}
              onScheduleMessage={async (content, sendAtMs) => {
                await createScheduledMessage({
                  conversationId: activeConversation.id,
                  senderId: profile.uid,
                  senderName: profile.displayName,
                  content,
                  sendAtMs,
                });
                showToast(t('schedule.scheduledToast'), 'success');
              }}
              onSendScheduledNow={async (item) => {
                if (sendingScheduledIdsRef.current.has(item.id)) return;
                sendingScheduledIdsRef.current.add(item.id);
                try {
                  await sendMessage({
                    conversationId: activeConversation.id,
                    senderId: profile.uid,
                    senderName: profile.displayName,
                    participants: activeConversation.participants,
                    content: item.content,
                    conversationTitle:
                      activeConversation.type === 'group' ? activeConversation.groupName : undefined,
                    disappearingDurationSec: activeConversation.disappearingDurationSec,
                  });
                  await markScheduledMessageSent(item.id);
                  showToast(t('schedule.sentToast'), 'success');
                } finally {
                  sendingScheduledIdsRef.current.delete(item.id);
                }
              }}
              onCancelScheduled={async (scheduledId) => {
                await deleteScheduledMessage(scheduledId);
                showToast(t('schedule.cancelledToast'), 'info');
              }}
              initialDroppedFiles={
                pendingDrop?.convId === activeConversation.id ? pendingDrop.files : undefined
              }
              onConsumedDroppedFiles={() => setPendingDrop(null)}
            />
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto chat-canvas-bg p-8 xl:p-12 flex items-center justify-center">
              <div className="w-full max-w-2xl space-y-8 animate-chatly-in">
                {/* Editorial Greeting + Live Workspace Snapshot */}
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-[#E4E4E0] dark:border-[#242421]">
                  <div>
                    <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#60A5FA] mb-2">
                      {t('chat.workspaceReady')}
                    </p>
                    <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
                      {t('chat.greeting', { name: fullName })}
                    </h2>
                    <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92] mt-1.5">
                      {t('chat.pickOrStart')}
                    </p>
                  </div>

                  <div className="flex items-center gap-6 shrink-0">
                    <div>
                      <p className="font-display text-2xl font-semibold text-[#141413] dark:text-[#F5F4F0] tabular-nums">
                        {totalUnreadMessages}
                      </p>
                      <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                        {t('chat.unreadLabel')}
                      </p>
                    </div>
                    <div>
                      <p className="font-display text-2xl font-semibold text-[#141413] dark:text-[#F5F4F0] tabular-nums">
                        {activeContactsCount}
                      </p>
                      <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                        {t('common.online')}
                      </p>
                    </div>
                    <div>
                      <p className="font-display text-2xl font-semibold text-[#141413] dark:text-[#F5F4F0] tabular-nums">
                        {groupCount}
                      </p>
                      <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                        {t('nav.groups')}
                      </p>
                    </div>
                  </div>
                </div>

                {/* 3 Bento Launch Tiles */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setNewMessageInitialQuery('');
                      setShowNewMessageModal(true);
                    }}
                    className="group text-left rounded-2xl p-5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white transition-colors cursor-pointer flex flex-col justify-between min-h-[132px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
                        <Plus className="w-4 h-4" />
                      </span>
                      <ArrowUpRight className="w-4 h-4 opacity-70 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                    </div>
                    <div className="mt-4">
                      <p className="font-display text-sm font-semibold">{t('chat.startMessage')}</p>
                      <p className="text-xs text-white/80 mt-0.5">{t('chat.findByUsername')}</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCreateGroupModal(true)}
                    className="group text-left rounded-2xl p-5 border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] hover:border-[#C8C8C0] dark:hover:border-[#3A3A35] transition-colors cursor-pointer flex flex-col justify-between min-h-[132px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="w-9 h-9 rounded-xl bg-[#EFEFEC] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] flex items-center justify-center">
                        <Users className="w-4 h-4" />
                      </span>
                      <ArrowUpRight className="w-4 h-4 text-[#9A9A92] group-hover:text-[#141413] dark:group-hover:text-[#F5F4F0] transition-colors" />
                    </div>
                    <div className="mt-4">
                      <p className="font-display text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                        {t('chat.createGroup')}
                      </p>
                      <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                        {t('chat.roomsPollsMedia')}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowStatusNoteModal(true)}
                    className="group text-left rounded-2xl p-5 border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] hover:border-[#C8C8C0] dark:hover:border-[#3A3A35] transition-colors cursor-pointer flex flex-col justify-between min-h-[132px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="w-9 h-9 rounded-xl bg-[#EFEFEC] dark:bg-[#232320] text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center">
                        <Sparkles className="w-4 h-4" />
                      </span>
                      <ArrowUpRight className="w-4 h-4 text-[#9A9A92] group-hover:text-[#141413] dark:group-hover:text-[#F5F4F0] transition-colors" />
                    </div>
                    <div className="mt-4">
                      <p className="font-display text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                        {t('chat.statusNote24h')}
                      </p>
                      <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 truncate">
                        {myActiveNote ? profile.statusNote : t('chat.shareUpTo')}
                      </p>
                    </div>
                  </button>
                </div>

                {/* Quick Resume Recent Threads */}
                {recentConversations.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                      {t('chat.jumpBackIn')}
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {recentConversations.map((conv) => {
                        const meta = getConvPreviewMeta(conv);
                        const unread = unreadMap[conv.id] || 0;
                        return (
                          <button
                            key={conv.id}
                            type="button"
                            onClick={() => navigate(`/chat/${conv.id}`)}
                            className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-[#E4E4E0] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#181816] hover:border-[#C8C8C0] dark:hover:border-[#3A3A35] transition-colors text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Avatar
                                src={meta.avatar}
                                name={meta.title}
                                size="sm"
                                isGroup={meta.isGroup}
                                isOnline={meta.isOnline}
                                showPresence={!meta.isGroup}
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                                  {meta.title}
                                </p>
                                {(() => {
                                  const callPrev = getCallLogPreview(
                                    conv.lastMessageText,
                                    conv.lastMessageType,
                                    profile.uid,
                                    language
                                  );
                                  const specialPrev = callPrev
                                    ? null
                                    : getSpecialMessagePreview(conv.lastMessageText, language);
                                  return (
                                    <p
                                      className={`text-xs truncate ${
                                        callPrev?.isMissed
                                          ? 'font-semibold text-rose-600 dark:text-rose-400'
                                          : 'text-[#6E6E68] dark:text-[#9A9A92]'
                                      }`}
                                    >
                                      {callPrev
                                        ? callPrev.text
                                        : specialPrev || conv.lastMessageText || t('chat.openConversation')}
                                    </p>
                                  );
                                })()}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {unread > 0 && (
                                <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#2563EB] text-white font-mono text-[10px] font-semibold flex items-center justify-center tabular-nums">
                                  {unread}
                                </span>
                              )}
                              <span className="font-mono text-[11px] text-[#9A9A92] tabular-nums">
                                {formatConversationTime(conv.lastMessageAt || conv.updatedAt)}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>

        {/* Right Floating Card: Conversation Inspector (Desktop) */}
        {activeConversation && detailsOpen && (
          <div className="hidden xl:flex h-full shrink-0 overflow-hidden rounded-2xl border border-[#DFDFDA] dark:border-[#242421] shadow-[0_1px_2px_rgba(20,20,19,0.03)] animate-chatly-in">
            <ChatDetailsPanel
              conversation={activeConversation}
              currentUser={profile}
              partner={partner}
              profilesMap={profilesMap}
              members={activeMembers}
              messages={messages}
              isBlocked={isBlocked}
              isHidden={Boolean(hiddenMap[activeConversation.id])}
              isPlatformAdmin={isAdmin}
              onToggleSearchInChat={() => setShowSearchInChat(true)}
              onToggleHide={(nextHidden) => {
                const convId = activeConversation.id;
                if (nextHidden && !hiddenPinConfigured) {
                  setHiddenPinModal({ open: true, mode: 'setup', targetConvId: convId });
                  return;
                }
                toggleHideConversation(convId, profile.uid, nextHidden)
                  .then(() => {
                    if (nextHidden) {
                      navigate('/chat');
                      if (authorizedHiddenConvId === convId) setAuthorizedHiddenConvId(null);
                      showToast(t('hidden.hiddenToast'), 'info');
                    } else {
                      showToast(t('hidden.unhiddenToast'), 'info');
                    }
                  })
                  .catch((err: unknown) =>
                    showToast(t('common.error'), 'error', (err as Error).message)
                  );
              }}
              onOpenLightbox={(url, title, kind) => setLightboxMedia({ url, title, kind })}
              onDeleted={() => navigate('/chat')}
              onClose={() => setDetailsOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Mobile/Tablet overlay for Details Panel */}
      {activeConversation && detailsOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="xl:hidden fixed inset-0 z-40 flex justify-end bg-[#0C0C0B]/55 backdrop-blur-xs"
        >
          <div className="w-[min(calc(100vw-2.5rem),20rem)] h-full shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <ChatDetailsPanel
              conversation={activeConversation}
              currentUser={profile}
              partner={partner}
              profilesMap={profilesMap}
              members={activeMembers}
              messages={messages}
              isBlocked={isBlocked}
              isHidden={Boolean(hiddenMap[activeConversation.id])}
              isPlatformAdmin={isAdmin}
              onToggleSearchInChat={() => {
                setDetailsOpen(false);
                setShowSearchInChat(true);
              }}
              onToggleHide={(nextHidden) => {
                const convId = activeConversation.id;
                if (nextHidden && !hiddenPinConfigured) {
                  setHiddenPinModal({ open: true, mode: 'setup', targetConvId: convId });
                  return;
                }
                toggleHideConversation(convId, profile.uid, nextHidden)
                  .then(() => {
                    if (nextHidden) {
                      setDetailsOpen(false);
                      navigate('/chat');
                      if (authorizedHiddenConvId === convId) setAuthorizedHiddenConvId(null);
                      showToast(t('hidden.hiddenToast'), 'info');
                    } else {
                      showToast(t('hidden.unhiddenToast'), 'info');
                    }
                  })
                  .catch((err: unknown) =>
                    showToast(t('common.error'), 'error', (err as Error).message)
                  );
              }}
              onOpenLightbox={(url, title, kind) => setLightboxMedia({ url, title, kind })}
              onDeleted={() => navigate('/chat')}
              onClose={() => setDetailsOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Modals */}
      {showNewMessageModal && (
        <UserSearchPanel
          currentUid={profile.uid}
          initialQuery={newMessageInitialQuery}
          onStartChat={handleStartDirectChat}
          onClose={() => setShowNewMessageModal(false)}
        />
      )}

      <CreateGroupModal
        open={showCreateGroupModal}
        currentUid={profile.uid}
        currentDisplayName={profile.displayName}
        onCreated={(convId) => {
          setShowCreateGroupModal(false);
          navigate(`/chat/${convId}`);
        }}
        onClose={() => setShowCreateGroupModal(false)}
      />

      <CreatePollModal
        open={showCreatePollModal}
        onCreatePoll={handleCreatePoll}
        onClose={() => setShowCreatePollModal(false)}
      />

      <StatusNoteModal
        open={showStatusNoteModal}
        currentNote={profile.statusNote || ''}
        onSave={async (note) => {
          await updateStatusNote(profile.uid, note);
          showToast(note ? t('chat.noteShared') : t('chat.noteRemoved'), 'success');
        }}
        onClose={() => setShowStatusNoteModal(false)}
      />

      <ForwardModal
        messages={forwardingMessages}
        conversations={conversations}
        profilesMap={profilesMap}
        currentUid={profile.uid}
        onForward={async (targetConv) => {
          if (forwardingMessages.length === 0) return;
          for (const msg of forwardingMessages) {
            await sendMessage({
              conversationId: targetConv.id,
              senderId: profile.uid,
              senderName: profile.displayName,
              participants: targetConv.participants,
              content: msg.content,
              type: msg.type,
              attachments: msg.attachments,
              poll: msg.poll,
              forwarded: true,
              disappearingDurationSec: targetConv.disappearingDurationSec,
            });
          }
          showToast(
            forwardingMessages.length > 1
              ? t('cw.bulkForwardedToast', { count: forwardingMessages.length })
              : t('chat.msgForwarded'),
            'success'
          );
        }}
        onClose={() => setForwardingMessages([])}
      />

      <ReportUserModal
        open={Boolean(sidebarReportTarget)}
        reporter={profile}
        target={sidebarReportTarget?.user || null}
        conversationId={sidebarReportTarget?.conversationId}
        onClose={() => setSidebarReportTarget(null)}
      />

      <HiddenChatPinModal
        open={hiddenPinModal.open}
        mode={hiddenPinModal.mode}
        title={
          hiddenPinModal.mode === 'setup' && hiddenPinConfigured
            ? t('hidden.changeTitle')
            : undefined
        }
        onVerifyPin={async (pin) => {
          const ok = await verifyHiddenChatPin(pin, privateInfo?.settings);
          if (ok && hiddenPinModal.targetConvId) {
            const targetId = hiddenPinModal.targetConvId;
            setAuthorizedHiddenConvId(targetId);
            setHiddenPinModal({ open: false, mode: 'unlock', targetConvId: null });
            navigate(`/chat/${targetId}`);
          }
          return ok;
        }}
        onSetupPin={async (pin) => {
          const fields = await createHiddenChatPinFields(pin);
          await updateUserSettings(profile.uid, {
            ...(privateInfo?.settings || DEFAULT_USER_SETTINGS),
            ...fields,
          });
          await refreshPrivateInfo();
          showToast(t('hidden.pinSavedToast'), 'success');
          if (hiddenPinModal.targetConvId) {
            const convToHide = hiddenPinModal.targetConvId;
            await toggleHideConversation(convToHide, profile.uid, true);
            if (routeConvId === convToHide) navigate('/chat');
            showToast(t('hidden.hiddenToast'), 'info');
          }
        }}
        onClose={() => setHiddenPinModal({ open: false, mode: 'unlock', targetConvId: null })}
      />

      <GlobalSearchModal
        open={showGlobalSearch}
        currentUid={profile.uid}
        conversations={isPendingSync ? [] : conversations}
        profilesMap={profilesMap}
        hiddenMap={hiddenMap}
        onSelectResult={(convId) => navigate(`/chat/${convId}`)}
        onClose={() => setShowGlobalSearch(false)}
      />

      <DeviceSyncController
        uid={profile.uid}
        conversations={conversations}
        syncState={syncState}
        forceOpenRequestModal={forceOpenSyncModal}
        onRequestModalClose={() => setForceOpenSyncModal(false)}
        onSyncStateUpdated={(next) => setSyncState(next)}
      />

      {/* Lightbox Image & Video Preview */}
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0C0B]/92 p-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute -top-11 right-0 flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await downloadStoredFile(
                    lightboxMedia.url,
                    lightboxMedia.title || 'media'
                  );
                  if (!ok) {
                    showToast(
                      t('chat.mediaUnavailable'),
                      'error',
                      t('chat.mediaUnavailableDesc')
                    );
                  }
                }}
                aria-label={t('chat.downloadMedia')}
                className="p-2 rounded-xl bg-[#232320] text-[#F5F4F0] hover:bg-[#32322E] cursor-pointer"
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label={t('chat.closePreview')}
                className="p-2 rounded-xl bg-[#232320] text-[#F5F4F0] hover:bg-[#32322E] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative flex items-center justify-center">
              {lightboxMedia.gallery && lightboxMedia.gallery.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const g = lightboxMedia.gallery!;
                    const cur = lightboxMedia.index ?? 0;
                    const prevIdx = (cur - 1 + g.length) % g.length;
                    setLightboxMedia({ ...g[prevIdx], gallery: g, index: prevIdx });
                  }}
                  aria-label="Previous"
                  className="absolute left-2 sm:-left-12 z-10 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {lightboxMedia.kind === 'video' ? (
                <StoredVideo
                  url={lightboxMedia.url}
                  controls
                  autoPlay
                  className="max-h-[82vh] max-w-full rounded-2xl shadow-2xl bg-black"
                />
              ) : (
                <StoredImage
                  url={lightboxMedia.url}
                  alt={lightboxMedia.title || t('details.sharedMedia')}
                  className="max-h-[82vh] max-w-full rounded-2xl object-contain shadow-2xl"
                />
              )}
              {lightboxMedia.gallery && lightboxMedia.gallery.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const g = lightboxMedia.gallery!;
                    const cur = lightboxMedia.index ?? 0;
                    const nextIdx = (cur + 1) % g.length;
                    setLightboxMedia({ ...g[nextIdx], gallery: g, index: nextIdx });
                  }}
                  aria-label="Next"
                  className="absolute right-2 sm:-right-12 z-10 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
            {lightboxMedia.gallery && lightboxMedia.gallery.length > 1 && (
              <p className="mt-2 font-mono text-xs text-white/75 tabular-nums">
                {(lightboxMedia.index ?? 0) + 1} / {lightboxMedia.gallery.length}
              </p>
            )}
          </div>
        </div>
      )}

      <LogoutConfirmModal
        open={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
        onConfirm={async ({ clearLocalData }) => {
          await logoutCurrentUser({ clearLocalData });
          setLogoutModalOpen(false);
          navigate('/login', { replace: true });
        }}
      />
    </div>
  );
}
