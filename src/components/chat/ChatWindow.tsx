import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Phone,
  Video,
  Search,
  Info,
  Smile,
  Paperclip,
  Image as ImageIcon,
  Send,
  ChevronLeft,
  ChevronUp,
  ChevronDown,
  X,
  Check,
  CheckCheck,
  Clock,
  Pin,
  Reply,
  Copy,
  Edit3,
  Trash2,
  RotateCcw,
  Forward,
  FileText,
  FileCode2,
  Loader2,
  Mic,
  BarChart3,
  ArrowDown,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  PhoneOff,
  Plus,
  LogOut,
  Lock,
  UserPlus,
  CalendarClock,
  Timer,
  Scissors,
  Eye,
  BellRing,
  BellOff,
  Contact,
  MessageSquare,
  User,
  FolderLock,
  Zap,
  Settings,
  MoreHorizontal,
  CheckSquare,
} from 'lucide-react';
import { getCallLogDisplay, parseCallLog } from '../../utils/callLog';
import { Avatar } from '../common/Avatar';
import { ConfirmModal } from '../common/ConfirmModal';
import { StoredFileButton, StoredImage, StoredVideo } from '../common/StoredMedia';
import { TextFilePreviewModal } from '../common/TextFilePreviewModal';
import { PdfPreviewModal } from '../common/PdfPreviewModal';
import { GroupOwnershipModal } from './GroupOwnershipModal';
import { EmojiPickerPopover, QUICK_REACTIONS } from './EmojiPickerPopover';
import { VoiceRecorderBar } from './VoiceRecorderBar';
import { VoiceMessageBubble } from './VoiceMessageBubble';
import { PollBubble } from './PollBubble';
import { FormattedMessageContent } from './FormattedMessageContent';
import { EditHistoryModal } from './EditHistoryModal';
import { MessageInfoModal } from './MessageInfoModal';
import { ScheduleMessageModal } from './ScheduleMessageModal';
import { ShareContactModal } from './ShareContactModal';
import { CreateReminderModal } from './CreateReminderModal';
import { QuickRepliesModal } from './QuickRepliesModal';
import {
  MessageActionMenu,
  type MessageActionMenuTarget,
} from './MessageActionMenu';
import {
  ScreenCaptureCropModal,
  type ScreenCapturePayload,
} from './ScreenCaptureCropModal';
import {
  loadQuickReplies,
  type QuickReplyItem,
} from '../../utils/quickReplies';
import {
  MY_DOC_QUOTA_BYTES,
  addMyDocumentAttachment,
  ensureMyDocumentConversation,
  getMyDocumentConvId,
  getMyDocumentUsedBytes,
  saveMessageToMyDocument,
} from '../../services/documents/myDocumentService';
import { uploadPersonalDocumentFile } from '../../services/storage/storageService';
import {
  encodeContactCard,
  encodeReminder,
  encodeSticker,
  formatReminderCountdown,
  getSpecialMessagePreview,
  hasReminderFiredLocal,
  isReminderMutedLocal,
  isSpecialMessageContent,
  markReminderFiredLocal,
  parseContactCard,
  parseReminder,
  parseSticker,
  toggleReminderMutedLocal,
  type ReminderRepeat,
} from '../../utils/specialMessages';
import {
  formatDateDivider,
  formatLastSeen,
  formatMessageTime,
  getChatTheme,
  playChimeSound,
} from '../../utils/validation';
import { triggerDesktopAlert } from '../../services/notifications/notificationService';
import {
  CODE_TEXT_ACCEPT_EXTENSIONS,
  isPreviewableTextFile,
  isSyntaxHighlightable,
} from '../../utils/textFilePreview';
import {
  clearChatDraft,
  getChatDraft,
  setChatDraft,
} from '../../utils/chatDrafts';
import {
  deleteMessageForMe,
  editMessageContent,
  markViewOnceOpened,
  sendMessage,
  setTypingStatus,
  toggleMessageReaction,
  unsendMessage,
  voteInPoll,
} from '../../services/messages/messageService';
import {
  getOrCreateDirectConversation,
  leaveGroup,
  pinConversationMessage,
  unpinConversationMessage,
} from '../../services/conversations/conversationService';
import { uploadChatAttachment, type UploadHandle } from '../../services/storage/storageService';
import type {
  CallType,
  ChatMessage,
  Conversation,
  MessageAttachment,
  MessageReplyPreview,
  ScheduledMessageRecord,
  TypingState,
  UserPublicProfile,
} from '../../types/chatly';
import {
  acceptFriendRequest,
  canSeeLastSeen,
  canSeePresence,
  evaluateInteractionPermission,
  getFriendRelationStatus,
  sendFriendRequest,
} from '../../services/friends/friendService';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';

interface PendingUpload {
  id: string;
  file: File;
  previewUrl?: string;
  progress: number;
  handle: UploadHandle;
  attachment?: MessageAttachment;
  error?: string;
}

interface ChatWindowProps {
  conversation: Conversation;
  currentUser: UserPublicProfile;
  partner: UserPublicProfile | null;
  profilesMap: Record<string, UserPublicProfile>;
  messages: ChatMessage[];
  loadingMessages: boolean;
  hasMoreMessages: boolean;
  loadingOlder: boolean;
  typingUsers: TypingState[];
  isBlocked: boolean;
  showSearchBar: boolean;
  detailsOpen: boolean;
  onBackMobile: () => void;
  onToggleDetails: () => void;
  onToggleSearchBar: () => void;
  onLoadOlder: () => void;
  onStartCall: (callType: CallType) => void;
  onOpenPollModal: () => void;
  onForwardMessage: (msg: ChatMessage) => void;
  onForwardMessages?: (msgs: ChatMessage[]) => void;
  onOpenLightbox: (
    url: string,
    title?: string,
    kind?: 'image' | 'video',
    gallery?: Array<{ url: string; title?: string; kind: 'image' | 'video' }>
  ) => void;
  onUnblockPartner: () => void;
  onLeftGroup?: () => void;
  scheduledMessages?: ScheduledMessageRecord[];
  onScheduleMessage?: (content: string, sendAtMs: number) => Promise<void>;
  onSendScheduledNow?: (item: ScheduledMessageRecord) => Promise<void>;
  onCancelScheduled?: (scheduledId: string) => Promise<void>;
  initialDroppedFiles?: File[];
  onConsumedDroppedFiles?: () => void;
}

function extractMentionedUids(
  text: string,
  mentionLookup: Record<string, { uid: string; displayName: string }>,
  senderUid: string
): string[] {
  const regex = /(?:^|[\s(\[{'".,!?])@([a-zA-Z0-9._-]{2,32})/g;
  const uids = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const entry = mentionLookup[match[1].toLowerCase()];
    if (entry && entry.uid !== senderUid) {
      uids.add(entry.uid);
    }
  }
  return Array.from(uids).slice(0, 25);
}

export function ChatWindow({
  conversation,
  currentUser,
  partner,
  profilesMap,
  messages,
  loadingMessages,
  hasMoreMessages,
  loadingOlder,
  typingUsers,
  isBlocked,
  showSearchBar,
  detailsOpen,
  onBackMobile,
  onToggleDetails,
  onToggleSearchBar,
  onLoadOlder,
  onStartCall,
  onOpenPollModal,
  onForwardMessage,
  onForwardMessages,
  onOpenLightbox,
  onUnblockPartner,
  onLeftGroup,
  scheduledMessages = [],
  onScheduleMessage,
  onSendScheduledNow,
  onCancelScheduled,
  initialDroppedFiles,
  onConsumedDroppedFiles,
}: ChatWindowProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { t, language } = useLanguage();
  const { friendIds, friendRequests, friends } = useAuth();
  const [friendActionBusy, setFriendActionBusy] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [ownerLeaveModalOpen, setOwnerLeaveModalOpen] = useState(false);
  const [leavingGroup, setLeavingGroup] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageReplyPreview | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [sending, setSending] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [showMobileActions, setShowMobileActions] = useState(false);
  const [quickReplies, setQuickReplies] = useState<QuickReplyItem[]>([]);
  const [showQuickRepliesModal, setShowQuickRepliesModal] = useState(false);
  const [qrActiveIdx, setQrActiveIdx] = useState(0);
  const [savingToDocId, setSavingToDocId] = useState<string | null>(null);
  const [previewPendingFile, setPreviewPendingFile] = useState<File | null>(null);
  const [mentionQuery, setMentionQuery] = useState<{
    query: string;
    triggerIndex: number;
    cursorIndex: number;
  } | null>(null);
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const [historyMsg, setHistoryMsg] = useState<ChatMessage | null>(null);
  const [infoModalState, setInfoModalState] = useState<{
    message: ChatMessage;
    tab: 'reactions' | 'seen';
  } | null>(null);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [reminderMuteTick, setReminderMuteTick] = useState(0);
  const [openingContactUid, setOpeningContactUid] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [capturedScreen, setCapturedScreen] = useState<ScreenCapturePayload | null>(null);
  const [capturingScreen, setCapturingScreen] = useState(false);
  const [sendAsViewOnce, setSendAsViewOnce] = useState(false);
  const [viewOnceViewerMsg, setViewOnceViewerMsg] = useState<ChatMessage | null>(null);
  const [actionMenuTarget, setActionMenuTarget] = useState<MessageActionMenuTarget | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(() => new Set());
  const [bulkConfirm, setBulkConfirm] = useState<{
    action: 'delete' | 'unsend';
    count: number;
  } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const draftConvIdRef = useRef<string>('');
  const canCaptureScreen =
    typeof window !== 'undefined' && Boolean(window.chatlyDesktop?.captureScreen);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.chatlyDesktop?.onScreenshotCaptured) return;
    return window.chatlyDesktop.onScreenshotCaptured((payload) => {
      if (payload?.dataUrl) {
        setCapturedScreen(payload);
      }
    });
  }, []);

  const handleCaptureScreen = async () => {
    if (!window.chatlyDesktop?.captureScreen || capturingScreen) return;
    setCapturingScreen(true);
    try {
      const payload = await window.chatlyDesktop.captureScreen({ hideWindow: true });
      if (payload?.dataUrl) {
        setCapturedScreen(payload);
      } else {
        showToast(t('screenshot.captureFailed'), 'error');
      }
    } catch {
      showToast(t('screenshot.captureFailed'), 'error');
    } finally {
      setCapturingScreen(false);
    }
  };

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const emojiContainerRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const isNearBottomRef = useRef(true);
  const programmaticScrollUntilRef = useRef<number>(0);
  const lastScrolledConvRef = useRef<string>('');
  const prevLastMsgIdRef = useRef<string | null>(null);

  const theme = getChatTheme(conversation.themeId);
  const quickEmoji = conversation.quickEmoji || '👍';
  const isGroup = conversation.type === 'group';

  const getDisplayName = (uid: string, fallback?: string) => {
    const nick = conversation.nicknames?.[uid];
    if (nick) return nick;
    if (uid === currentUser.uid) return currentUser.displayName;
    return profilesMap[uid]?.displayName || fallback || t('cw.member');
  };

  const title = isGroup
    ? conversation.groupName || t('chat.groupChat')
    : getDisplayName(partner?.uid || '', partner?.displayName || t('chat.chatlyUser'));

  const isPartnerFriend = Boolean(!isGroup && partner && friendIds.has(partner.uid));
  const friendRelation = useMemo(() => {
    if (isGroup || !partner) return { status: 'none' as const, request: null };
    return getFriendRelationStatus({
      targetUid: partner.uid,
      currentUid: currentUser.uid,
      friendIds,
      friendRequests,
    });
  }, [isGroup, partner, currentUser.uid, friendIds, friendRequests]);

  const msgPerm = useMemo(() => {
    if (isGroup || !partner) return { allowed: true as const };
    return evaluateInteractionPermission({
      action: 'message',
      targetProfile: partner,
      isFriend: isPartnerFriend,
      isBlockedByMe: isBlocked,
    });
  }, [isGroup, partner, isPartnerFriend, isBlocked]);

  const hasDirectHistory = Boolean(
    !isGroup &&
      (conversation.lastMessageAt ||
        (conversation.lastMessageText && conversation.lastMessageText.trim()))
  );

  const callPerm = useMemo(() => {
    if (isGroup || !partner) return { allowed: true as const };
    return evaluateInteractionPermission({
      action: 'call',
      targetProfile: partner,
      isFriend: isPartnerFriend,
      hasContacted: hasDirectHistory,
      isBlockedByMe: isBlocked,
    });
  }, [isGroup, partner, isPartnerFriend, hasDirectHistory, isBlocked]);

  const friendReqPerm = useMemo(() => {
    if (isGroup || !partner) return { allowed: true as const };
    return evaluateInteractionPermission({
      action: 'friend_request',
      targetProfile: partner,
      isFriend: isPartnerFriend,
      isBlockedByMe: isBlocked,
    });
  }, [isGroup, partner, isPartnerFriend, isBlocked]);

  const isMessageRestricted = Boolean(!isGroup && partner && !isBlocked && !msgPerm.allowed);

  const handleQuickAddFriend = async () => {
    if (!partner || friendActionBusy) return;
    setFriendActionBusy(true);
    try {
      await sendFriendRequest({
        fromUser: currentUser,
        toUser: partner,
        existingRequest: friendRelation.request,
      });
      showToast(t('friends.requestSentToast', { name: partner.displayName }), 'success');
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      showToast(
        t('friends.actionFailed'),
        'error',
        code === 'FRIEND_REQUESTS_DISABLED'
          ? t('friends.requestsDisabledDesc', { name: partner.displayName })
          : t('friends.requestBlockedDesc')
      );
    } finally {
      setFriendActionBusy(false);
    }
  };

  const handleQuickAcceptFriend = async () => {
    if (!partner || !friendRelation.request || friendActionBusy) return;
    setFriendActionBusy(true);
    try {
      await acceptFriendRequest(friendRelation.request, currentUser.uid);
      showToast(t('friends.acceptedToast', { name: partner.displayName }), 'success');
    } catch (err: unknown) {
      showToast(t('friends.actionFailed'), 'error', (err as Error).message);
    } finally {
      setFriendActionBusy(false);
    }
  };

  const handleCallClick = (callType: CallType) => {
    if (!partner) return;
    if (!callPerm.allowed) {
      const desc =
        callPerm.reason === 'blocked'
          ? t('friends.callBlocked')
          : callPerm.reason === 'contacts_only'
            ? t('friends.callContactsOnly', { name: partner.displayName })
            : t('friends.callFriendsOnly', { name: partner.displayName });
      showToast(t('friends.callsDisabledBtn'), 'error', desc);
      return;
    }
    onStartCall(callType);
  };

  const partnerOnline = Boolean(!isGroup && partner && canSeePresence(partner, isPartnerFriend));
  const partnerSubtitle = isGroup
    ? t('chat.membersCount', { count: conversation.participants.length })
    : partnerOnline
      ? t('chat.activeNow')
      : !canSeeLastSeen(partner, isPartnerFriend)
        ? `@${partner?.username || 'user'}`
        : `${formatLastSeen(partner?.lastSeen)} · @${partner?.username || 'user'}`;

  const mentionLookup = useMemo(() => {
    const lookup: Record<string, { uid: string; displayName: string }> = {};
    for (const uid of conversation.participants) {
      const p = uid === currentUser.uid ? currentUser : profilesMap[uid];
      const uname = p?.username?.trim();
      if (uname) {
        lookup[uname.toLowerCase()] = {
          uid,
          displayName: conversation.nicknames?.[uid] || p.displayName || uname,
        };
      }
    }
    return lookup;
  }, [conversation.participants, conversation.nicknames, currentUser, profilesMap]);

  const mentionSuggestions = useMemo(() => {
    if (!isGroup || !mentionQuery || editingMsg || isBlocked) return [];
    const q = mentionQuery.query.toLowerCase();
    return conversation.participants
      .filter((uid) => uid !== currentUser.uid)
      .map((uid) => {
        const p = profilesMap[uid];
        if (!p || !p.username) return null;
        return {
          uid,
          username: p.username,
          displayName: conversation.nicknames?.[uid] || p.displayName || p.username,
          avatar: p.avatar,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .filter(
        (item) =>
          !q ||
          item.username.toLowerCase().includes(q) ||
          item.displayName.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [
    isGroup,
    mentionQuery,
    editingMsg,
    isBlocked,
    conversation.participants,
    conversation.nicknames,
    currentUser.uid,
    profilesMap,
  ]);

  useEffect(() => {
    const savedDraft = getChatDraft(currentUser.uid, conversation.id);
    draftConvIdRef.current = conversation.id;
    setDraft(savedDraft);
    setReplyTo(null);
    setEditingMsg(null);
    setSendAsViewOnce(false);
    setViewOnceViewerMsg(null);
    setShowEmojiPicker(false);
    setReactingMessageId(null);
    setActionMenuTarget(null);
    setSelectMode(false);
    setSelectedMsgIds(new Set());
    setBulkConfirm(null);
    setSearchTerm('');
    setSearchMatchIdx(0);
    setIsRecordingVoice(false);
    setShowMobileActions(false);
    setMentionQuery(null);
    setMentionActiveIdx(0);
    isNearBottomRef.current = true;
    lastScrolledConvRef.current = '';
    prevLastMsgIdRef.current = null;
    programmaticScrollUntilRef.current = 0;
    setShowScrollBottom(false);
  }, [conversation.id, currentUser.uid]);

  useEffect(() => {
    if (draftConvIdRef.current !== conversation.id) return;
    if (editingMsg) return;
    setChatDraft(currentUser.uid, conversation.id, draft);
  }, [draft, conversation.id, currentUser.uid, editingMsg]);

  useEffect(() => {
    const el = composerTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (!draft) {
      el.style.height = '';
      el.style.overflowY = 'hidden';
      return;
    }
    const maxHeight = 128;
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [draft]);

  // Outside click and Escape key close emoji & reaction popovers
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (actionMenuTarget) {
          setActionMenuTarget(null);
          return;
        }
        if (showEmojiPicker || reactingMessageId) {
          setShowEmojiPicker(false);
          setReactingMessageId(null);
          return;
        }
        if (selectMode) {
          setSelectMode(false);
          setSelectedMsgIds(new Set());
        }
      }
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (
        emojiContainerRef.current &&
        !emojiContainerRef.current.contains(e.target as Node)
      ) {
        setShowEmojiPicker(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [actionMenuTarget, showEmojiPicker, reactingMessageId, selectMode]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Local reminder alert dispatcher (no backend cron required)
  useEffect(() => {
    const checkReminders = () => {
      const now = Date.now();
      for (const m of messages) {
        if (m.unsent || m.deletedFor?.includes(currentUser.uid)) continue;
        const rem = parseReminder(m.content);
        if (!rem) continue;
        if (isReminderMutedLocal(rem.id)) continue;
        const info = formatReminderCountdown(rem.dueAt, rem.repeat, language, now);
        const diffMs = info.effectiveDueAt - now;
        if (diffMs <= 30_000 && diffMs >= -5 * 60_000) {
          const fireKey = `${rem.id}:${info.effectiveDueAt}`;
          if (hasReminderFiredLocal(fireKey)) continue;
          markReminderFiredLocal(fireKey);
          const alertTitle = t('reminder.alertTitle');
          const alertBody = rem.note ? `${rem.title} — ${rem.note}` : rem.title;
          playChimeSound('message');
          showToast(alertTitle, 'info', alertBody, {
            onClick: () => scrollToMessage(m.id),
          });
          if (document.hidden || !document.hasFocus()) {
            triggerDesktopAlert(alertTitle, alertBody, {
              tag: `rem-${rem.id}`,
              force: true,
              routePath: `/chat/${conversation.id}`,
            });
          }
        }
      }
    };
    checkReminders();
    const timer = window.setInterval(checkReminders, 15_000);
    return () => window.clearInterval(timer);
  }, [messages, currentUser.uid, language, conversation.id, showToast, t, reminderMuteTick]);

  const nonDeletedMessages = useMemo(
    () =>
      messages.filter((m) => {
        if (m.deletedFor?.includes(currentUser.uid)) return false;
        const exp = m.expiresAt?.toMillis?.();
        if (exp && exp <= nowMs) return false;
        return true;
      }),
    [messages, currentUser.uid, nowMs]
  );

  const selectableMessages = useMemo(
    () => nonDeletedMessages.filter((m) => m.type !== 'system' && m.type !== 'call'),
    [nonDeletedMessages]
  );

  const selectedMessages = useMemo(
    () => selectableMessages.filter((m) => selectedMsgIds.has(m.id)),
    [selectableMessages, selectedMsgIds]
  );

  const selectedUnsendable = useMemo(
    () => selectedMessages.filter((m) => m.senderId === currentUser.uid && !m.unsent),
    [selectedMessages, currentUser.uid]
  );

  const selectedForwardable = useMemo(
    () => selectedMessages.filter((m) => !m.unsent && !m.viewOnce),
    [selectedMessages]
  );

  const selectedCopyable = useMemo(
    () =>
      selectedMessages.filter(
        (m) => !m.unsent && m.content && !isSpecialMessageContent(m.content) && m.type !== 'poll'
      ),
    [selectedMessages]
  );

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  useEffect(() => () => clearLongPress(), [clearLongPress]);

  const toggleSelectMessage = useCallback((msgId: string) => {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  }, []);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedMsgIds(new Set());
    setBulkConfirm(null);
  }, []);

  const handleBulkCopy = useCallback(() => {
    if (selectedCopyable.length === 0) return;
    const text =
      selectedCopyable.length === 1
        ? selectedCopyable[0].content
        : selectedCopyable
            .map((m) => {
              const p = profilesMap[m.senderId];
              const name =
                (m.senderId === currentUser.uid ? currentUser.displayName : p?.displayName) ||
                m.senderName ||
                '';
              return name ? `[${name}]: ${m.content}` : m.content;
            })
            .join('\n');
    navigator.clipboard?.writeText(text).catch(() => {});
    showToast(
      selectedCopyable.length === 1
        ? t('chat.msgCopied')
        : t('cw.bulkCopiedToast', { count: selectedCopyable.length }),
      'info'
    );
    exitSelectMode();
  }, [selectedCopyable, profilesMap, currentUser, showToast, t, exitSelectMode]);

  const handleBulkForward = useCallback(() => {
    if (selectedForwardable.length === 0) return;
    if (onForwardMessages) {
      onForwardMessages(selectedForwardable);
    } else {
      onForwardMessage(selectedForwardable[0]);
    }
    exitSelectMode();
  }, [selectedForwardable, onForwardMessages, onForwardMessage, exitSelectMode]);

  const handleBulkConfirmExecute = useCallback(async () => {
    if (!bulkConfirm || bulkBusy) return;
    setBulkBusy(true);
    try {
      if (bulkConfirm.action === 'delete') {
        const targets = selectedMessages;
        const results = await Promise.allSettled(
          targets.map((m) => deleteMessageForMe(conversation.id, m.id, currentUser.uid))
        );
        const okCount = results.filter((r) => r.status === 'fulfilled').length;
        if (okCount > 0) {
          showToast(t('cw.bulkDeletedToast', { count: okCount }), 'success');
        } else {
          showToast(t('common.error'), 'error');
        }
      } else {
        const targets = selectedUnsendable;
        const latestMsgId = nonDeletedMessages[nonDeletedMessages.length - 1]?.id;
        const results = await Promise.allSettled(
          targets.map((m) => unsendMessage(conversation.id, m.id, m.id === latestMsgId))
        );
        const okCount = results.filter((r) => r.status === 'fulfilled').length;
        if (okCount > 0) {
          showToast(t('cw.bulkUnsentToast', { count: okCount }), 'success');
        } else {
          showToast(t('common.error'), 'error');
        }
      }
      exitSelectMode();
    } finally {
      setBulkBusy(false);
      setBulkConfirm(null);
    }
  }, [
    bulkConfirm,
    bulkBusy,
    selectedMessages,
    selectedUnsendable,
    nonDeletedMessages,
    conversation.id,
    currentUser.uid,
    showToast,
    t,
    exitSelectMode,
  ]);

  const disappearingLabel = useMemo(() => {
    const sec = conversation.disappearingDurationSec || 0;
    if (sec === 3600) return '1h';
    if (sec === 86400) return '24h';
    if (sec === 604800) return '7d';
    return '';
  }, [conversation.disappearingDurationSec]);

  // In-chat search matches (chronological)
  const searchMatches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return [];
    return nonDeletedMessages.filter((m) => {
      if (m.unsent) return false;
      const specialPrev = getSpecialMessagePreview(m.content, language);
      const searchable = specialPrev || m.content;
      const textMatch = searchable.toLowerCase().includes(q);
      const fileMatch = m.attachments?.some((a) => a.name.toLowerCase().includes(q));
      return textMatch || fileMatch;
    });
  }, [nonDeletedMessages, searchTerm, language]);

  useEffect(() => {
    setSearchMatchIdx(searchMatches.length > 0 ? searchMatches.length - 1 : 0);
  }, [searchTerm, searchMatches.length]);

  const scrollToMessage = (messageId: string) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMessageId(messageId);
      window.setTimeout(() => {
        setHighlightedMessageId((prev) => (prev === messageId ? null : prev));
      }, 1800);
    } else {
      showToast(t('cw.notLoadedYet'), 'info', t('cw.loadOlderHint'));
    }
  };

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    if (behavior === 'auto') {
      programmaticScrollUntilRef.current = Date.now() + 120;
      el.scrollTop = el.scrollHeight;
    } else {
      programmaticScrollUntilRef.current = Date.now() + 700;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, []);

  // Snap to bottom when opening a conversation or finishing initial message load
  useEffect(() => {
    if (loadingMessages) return;
    if (lastScrolledConvRef.current !== conversation.id) {
      lastScrolledConvRef.current = conversation.id;
      const last = nonDeletedMessages[nonDeletedMessages.length - 1];
      prevLastMsgIdRef.current = last?.id ?? null;
      requestAnimationFrame(() => scrollToBottom('auto'));
    }
  }, [conversation.id, loadingMessages, nonDeletedMessages, scrollToBottom]);

  // Auto-scroll when a new message arrives (or user sends a message) while near bottom
  useEffect(() => {
    if (loadingMessages || loadingOlder) return;
    const lastMsg = nonDeletedMessages[nonDeletedMessages.length - 1];
    const lastId = lastMsg?.id ?? null;
    if (lastId && lastId !== prevLastMsgIdRef.current) {
      const isMineNew = lastMsg.senderId === currentUser.uid;
      if (isNearBottomRef.current || isMineNew) {
        requestAnimationFrame(() => scrollToBottom('smooth'));
      }
    }
    prevLastMsgIdRef.current = lastId;
  }, [nonDeletedMessages, currentUser.uid, loadingMessages, loadingOlder, scrollToBottom]);

  // Keep pinned to bottom when async images/videos/typing resize the feed
  useEffect(() => {
    const listEl = messageListRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!loadingOlder && isNearBottomRef.current) {
        const container = scrollContainerRef.current;
        if (container) {
          programmaticScrollUntilRef.current = Date.now() + 100;
          container.scrollTop = container.scrollHeight;
        }
      }
    });
    observer.observe(listEl);
    return () => observer.disconnect();
  }, [loadingOlder, conversation.id]);

  // Map latest message index seen by each other participant (Messenger-style mini Seen avatars)
  const latestSeenByMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    const seenAssigned = new Set<string>();
    for (let i = nonDeletedMessages.length - 1; i >= 0; i--) {
      const m = nonDeletedMessages[i];
      if (m.unsent || m.pending) continue;
      for (const uid of m.readBy || []) {
        if (uid !== currentUser.uid && uid !== m.senderId && !seenAssigned.has(uid)) {
          seenAssigned.add(uid);
          if (!map[m.id]) map[m.id] = [];
          map[m.id].push(uid);
        }
      }
    }
    return map;
  }, [nonDeletedMessages, currentUser.uid]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 220;
    if (!near && Date.now() < programmaticScrollUntilRef.current) {
      return;
    }
    isNearBottomRef.current = near;
    setShowScrollBottom(!near);
  };

  const updateMentionFromCursor = (val: string, cursorPos: number | null) => {
    if (!isGroup || editingMsg) {
      setMentionQuery(null);
      return;
    }
    const pos = typeof cursorPos === 'number' ? cursorPos : val.length;
    const beforeCursor = val.slice(0, pos);
    const match = /(?:^|[\s(\[{])@([a-zA-Z0-9._-]*)$/.exec(beforeCursor);
    if (match) {
      const triggerIndex = beforeCursor.lastIndexOf('@');
      setMentionQuery({ query: match[1], triggerIndex, cursorIndex: pos });
      setMentionActiveIdx(0);
    } else {
      setMentionQuery(null);
    }
  };

  const insertMentionSuggestion = (username: string) => {
    if (!mentionQuery) return;
    const before = draft.slice(0, mentionQuery.triggerIndex);
    const after = draft.slice(mentionQuery.cursorIndex);
    const inserted = `@${username} `;
    const nextVal = `${before}${inserted}${after}`;
    setDraft(nextVal);
    setMentionQuery(null);
    setMentionActiveIdx(0);
    requestAnimationFrame(() => {
      const el = composerTextareaRef.current;
      if (el) {
        const nextPos = before.length + inserted.length;
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleDraftChange = (val: string, cursorPos?: number | null) => {
    setDraft(val);
    updateMentionFromCursor(val, cursorPos ?? null);
    const now = Date.now();
    if (val.trim().length > 0 && now - lastTypingEmitRef.current > 1500) {
      lastTypingEmitRef.current = now;
      setTypingStatus(conversation.id, currentUser.uid, currentUser.displayName, true).catch(() => {});
    }
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = window.setTimeout(() => {
      setTypingStatus(conversation.id, currentUser.uid, currentUser.displayName, false).catch(() => {});
    }, 2500);
  };

  useEffect(() => {
    const refresh = () => setQuickReplies(loadQuickReplies(currentUser.uid, language));
    refresh();
    window.addEventListener('chatly:quick-replies-updated', refresh);
    return () => window.removeEventListener('chatly:quick-replies-updated', refresh);
  }, [currentUser.uid, language]);

  const quickReplyMatches = useMemo(() => {
    if (!draft.startsWith('/') || draft.includes(' ') || draft.includes('\n')) return [];
    const q = draft.slice(1).toLowerCase();
    return quickReplies
      .filter((item) => item.shortcut.toLowerCase().includes(q))
      .slice(0, 6);
  }, [draft, quickReplies]);

  useEffect(() => {
    setQrActiveIdx(0);
  }, [quickReplyMatches.length, draft]);

  const handleSaveMsgToMyDoc = async (msg: ChatMessage) => {
    if (savingToDocId) return;
    setSavingToDocId(msg.id);
    try {
      await saveMessageToMyDocument({
        uid: currentUser.uid,
        displayName: currentUser.displayName,
        message: msg,
      });
      showToast(t('myDoc.savedFromChatToast'), 'success');
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'MY_DOC_QUOTA_EXCEEDED') {
        showToast(t('myDoc.quotaExceededTitle'), 'error', t('myDoc.quotaFullWarning'));
      } else {
        showToast(t('common.error'), 'error', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setSavingToDocId(null);
    }
  };

  const handleSaveScreenshotToMyDoc = async (file: File) => {
    setCapturedScreen(null);
    try {
      await ensureMyDocumentConversation(currentUser.uid);
      const used = await getMyDocumentUsedBytes(currentUser.uid);
      if (used + file.size > MY_DOC_QUOTA_BYTES) {
        showToast(t('myDoc.quotaExceededTitle'), 'error', t('myDoc.quotaFullWarning'));
        return;
      }
      const handle = uploadPersonalDocumentFile({
        file,
        ownerUid: currentUser.uid,
        conversationId: getMyDocumentConvId(currentUser.uid),
      });
      const attachment = await handle.promise;
      await addMyDocumentAttachment({
        uid: currentUser.uid,
        displayName: currentUser.displayName,
        attachment,
      });
      showToast(t('myDoc.fileSaved'), 'success', file.name);
    } catch (err: unknown) {
      showToast(t('myDoc.uploadFailed'), 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleFilesSelected = (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    Array.from(files).slice(0, 5).forEach((file) => {
      const id = crypto.randomUUID();
      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      try {
        const handle = uploadChatAttachment({
          conversationId: conversation.id,
          senderUid: currentUser.uid,
          file,
          onProgress: (progress) => {
            setPendingUploads((prev) =>
              prev.map((item) => (item.id === id ? { ...item, progress } : item))
            );
          },
        });

        setPendingUploads((prev) => [
          ...prev,
          { id, file, previewUrl, progress: 0, handle },
        ]);

        handle.promise
          .then((attachment) => {
            setPendingUploads((prev) =>
              prev.map((item) =>
                item.id === id ? { ...item, progress: 100, attachment } : item
              )
            );
          })
          .catch((err: Error) => {
            if (err.message === 'Upload cancelled.') return;
            setPendingUploads((prev) =>
              prev.map((item) => (item.id === id ? { ...item, error: err.message } : item))
            );
            showToast(t('chat.uploadFailed'), 'error', err.message);
          });
      } catch (err: unknown) {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        showToast(t('cw.invalidFile'), 'error', (err as Error).message);
      }
    });
  };

  const cancelUpload = (upload: PendingUpload) => {
    upload.handle.cancel();
    if (upload.previewUrl) URL.revokeObjectURL(upload.previewUrl);
    setPendingUploads((prev) => prev.filter((item) => item.id !== upload.id));
  };

  useEffect(() => {
    if (!initialDroppedFiles || initialDroppedFiles.length === 0) return;
    handleFilesSelected(initialDroppedFiles);
    onConsumedDroppedFiles?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDroppedFiles]);

  const allPendingVisual =
    pendingUploads.length > 0 &&
    pendingUploads.every(
      (u) => u.file.type.startsWith('image/') || u.file.type.startsWith('video/')
    );

  const handleSendVoiceNote = async (file: File, durationSec: number) => {
    const handle = uploadChatAttachment({
      conversationId: conversation.id,
      senderUid: currentUser.uid,
      file,
      durationSec,
    });
    const attachment = await handle.promise;
    isNearBottomRef.current = true;
    await sendMessage({
      conversationId: conversation.id,
      senderId: currentUser.uid,
      senderName: currentUser.displayName,
      participants: conversation.participants,
      content: '',
      type: 'audio',
      attachments: [attachment],
      replyTo: replyTo || undefined,
      conversationTitle: isGroup ? conversation.groupName : undefined,
      disappearingDurationSec: conversation.disappearingDurationSec,
    });
    setReplyTo(null);
  };

  const handleQuickEmoji = async () => {
    if (isBlocked || isMessageRestricted || sending) return;
    isNearBottomRef.current = true;
    try {
      await sendMessage({
        conversationId: conversation.id,
        senderId: currentUser.uid,
        senderName: currentUser.displayName,
        participants: conversation.participants,
        content: quickEmoji,
        type: 'text',
        conversationTitle: isGroup ? conversation.groupName : undefined,
        disappearingDurationSec: conversation.disappearingDurationSec,
      });
    } catch (err: unknown) {
      showToast(t('cw.failedToSend'), 'error', (err as Error).message);
    }
  };

  const handleSendSticker = async (stickerId: string) => {
    if (isBlocked || isMessageRestricted || sending) return;
    setShowEmojiPicker(false);
    isNearBottomRef.current = true;
    try {
      await sendMessage({
        conversationId: conversation.id,
        senderId: currentUser.uid,
        senderName: currentUser.displayName,
        participants: conversation.participants,
        content: encodeSticker(stickerId),
        type: 'text',
        replyTo: replyTo || undefined,
        conversationTitle: isGroup ? conversation.groupName : undefined,
        disappearingDurationSec: conversation.disappearingDurationSec,
      });
      setReplyTo(null);
    } catch (err: unknown) {
      showToast(t('cw.failedToSend'), 'error', (err as Error).message);
    }
  };

  const handleSendContactCard = async (contact: {
    uid: string;
    displayName: string;
    username: string;
    avatar?: string;
  }) => {
    if (isBlocked || isMessageRestricted) return;
    const directRecipientUid = !isGroup
      ? partner?.uid || conversation.participants.find((id) => id !== currentUser.uid)
      : undefined;
    if (directRecipientUid && contact.uid === directRecipientUid) return;
    isNearBottomRef.current = true;
    await sendMessage({
      conversationId: conversation.id,
      senderId: currentUser.uid,
      senderName: currentUser.displayName,
      participants: conversation.participants,
      content: encodeContactCard(contact),
      type: 'text',
      replyTo: replyTo || undefined,
      conversationTitle: isGroup ? conversation.groupName : undefined,
      disappearingDurationSec: conversation.disappearingDurationSec,
    });
    setReplyTo(null);
  };

  const handleCreateReminder = async (data: {
    title: string;
    dueAt: number;
    note?: string;
    repeat: ReminderRepeat;
  }) => {
    if (isBlocked || isMessageRestricted) return;
    isNearBottomRef.current = true;
    await sendMessage({
      conversationId: conversation.id,
      senderId: currentUser.uid,
      senderName: currentUser.displayName,
      participants: conversation.participants,
      content: encodeReminder({
        ...data,
        creatorId: currentUser.uid,
      }),
      type: 'text',
      conversationTitle: isGroup ? conversation.groupName : undefined,
      disappearingDurationSec: conversation.disappearingDurationSec,
    });
    showToast(t('reminder.createdToast'), 'success');
  };

  const handleMessageContact = async (targetUid: string) => {
    if (targetUid === currentUser.uid || openingContactUid) return;
    setOpeningContactUid(targetUid);
    try {
      const convId = await getOrCreateDirectConversation(currentUser.uid, targetUid);
      navigate(`/chat/${convId}`);
    } catch (err: unknown) {
      showToast(t('chat.couldNotOpen'), 'error', (err as Error).message);
    } finally {
      setOpeningContactUid(null);
    }
  };

  const handleSend = async () => {
    if (isBlocked || isMessageRestricted) return;
    if (editingMsg) {
      if (!draft.trim()) return;
      setSending(true);
      try {
        await editMessageContent(conversation.id, editingMsg.id, draft);
        setEditingMsg(null);
        setDraft('');
      } catch (err: unknown) {
        showToast(t('cw.couldNotEdit'), 'error', (err as Error).message);
      } finally {
        setSending(false);
      }
      return;
    }

    const stillUploading = pendingUploads.some((u) => !u.attachment && !u.error);
    if (stillUploading) {
      showToast(t('cw.waitUploads'), 'info');
      return;
    }

    const readyAttachments = pendingUploads
      .map((u) => u.attachment)
      .filter((a): a is MessageAttachment => Boolean(a));

    if (!draft.trim() && readyAttachments.length === 0) {
      const failedUpload = pendingUploads.find((u) => u.error);
      if (failedUpload) {
        showToast(t('chat.uploadFailed'), 'error', failedUpload.error);
      }
      return;
    }

    const textToSend = draft;
    const isSendingViewOnce = sendAsViewOnce && allPendingVisual;
    const mentionedUids = isGroup
      ? extractMentionedUids(textToSend, mentionLookup, currentUser.uid)
      : [];
    setDraft('');
    clearChatDraft(currentUser.uid, conversation.id);
    setSendAsViewOnce(false);
    setMentionQuery(null);
    const currentReply = replyTo;
    setReplyTo(null);
    pendingUploads.forEach((u) => u.previewUrl && URL.revokeObjectURL(u.previewUrl));
    setPendingUploads([]);
    setShowEmojiPicker(false);
    isNearBottomRef.current = true;

    try {
      await sendMessage({
        conversationId: conversation.id,
        senderId: currentUser.uid,
        senderName: currentUser.displayName,
        participants: conversation.participants,
        content: textToSend,
        attachments: readyAttachments,
        replyTo: currentReply || undefined,
        conversationTitle: isGroup ? conversation.groupName : undefined,
        mentions: mentionedUids,
        disappearingDurationSec: conversation.disappearingDurationSec,
        viewOnce: isSendingViewOnce,
      });
    } catch (err: unknown) {
      setDraft(textToSend);
      showToast(t('chat.sendFailed'), 'error', (err as Error).message);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionActiveIdx((prev) => (prev + 1) % mentionSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionActiveIdx(
          (prev) => (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = mentionSuggestions[mentionActiveIdx] || mentionSuggestions[0];
        if (chosen) insertMentionSuggestion(chosen.username);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }

    if (quickReplyMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setQrActiveIdx((prev) => (prev + 1) % quickReplyMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setQrActiveIdx(
          (prev) => (prev - 1 + quickReplyMatches.length) % quickReplyMatches.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = quickReplyMatches[qrActiveIdx] || quickReplyMatches[0];
        if (chosen) {
          setDraft(chosen.text);
          requestAnimationFrame(() => composerTextareaRef.current?.focus());
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDraft('');
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    const items = e.clipboardData?.items;
    if (items) {
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length === 0 && e.clipboardData?.files?.length) {
      for (const f of Array.from(e.clipboardData.files)) {
        files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      const normalized = files.map((f) => {
        if (f.type.startsWith('image/') && (!f.name || f.name === 'image.png' || f.name === 'blob')) {
          const rawExt = f.type.split('/')[1]?.replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '') || 'png';
          return new File([f], `pasted-image-${Date.now()}.${rawExt}`, { type: f.type });
        }
        return f;
      });
      handleFilesSelected(normalized);
    }
  };

  const handleStepMatch = (delta: number) => {
    if (searchMatches.length === 0) return;
    const nextIdx = (searchMatchIdx + delta + searchMatches.length) % searchMatches.length;
    setSearchMatchIdx(nextIdx);
    scrollToMessage(searchMatches[nextIdx].id);
  };

  const hasDraftOrFiles = Boolean(draft.trim() || pendingUploads.length > 0 || editingMsg);

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        if (!isBlocked && !isMessageRestricted) setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (!isBlocked && !isMessageRestricted && e.dataTransfer?.files?.length) {
          handleFilesSelected(e.dataTransfer.files);
        }
      }}
      className="relative flex-1 flex flex-col h-full min-w-0 chat-canvas-bg"
    >
      {/* Drag-and-drop overlay */}
      {isDraggingOver && (
        <div className="absolute inset-4 z-40 rounded-3xl border-2 border-dashed border-[#2563EB] dark:border-[#60A5FA] bg-[#F7F7F5]/90 dark:bg-[#111110]/90 backdrop-blur-xs flex flex-col items-center justify-center pointer-events-none">
          <ImageIcon className="w-10 h-10 text-[#2563EB] dark:text-[#60A5FA] mb-2" />
          <p className="font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0]">
            {t('cw.dropTitle')}
          </p>
          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1">
            {t('cw.dropDesc')}
          </p>
        </div>
      )}

      {/* Floating Glass Header */}
      <header className="px-2.5 sm:px-5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 sm:py-3 border-b border-[#E4E4E0] dark:border-[#242421] bg-[#FFFFFF]/90 dark:bg-[#141413]/90 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-3 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label={t('cw.backToConvs')}
            className="lg:hidden p-1.5 -ml-0.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <Avatar
            src={isGroup ? conversation.groupAvatar : partner?.avatar}
            name={title}
            size="sm"
            isOnline={partnerOnline}
            showPresence={!isGroup}
            isGroup={isGroup}
          />
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-[15px] font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0] truncate">
              {title}
            </h2>
            <div className="flex items-center gap-2 text-[11px] sm:text-[11.5px] text-[#6E6E68] dark:text-[#9A9A92] min-w-0">
              <span className="truncate">{partnerSubtitle}</span>
              {disappearingLabel && (
                <span
                  title={t('disappearing.badge', { duration: disappearingLabel })}
                  className="inline-flex items-center gap-0.5 text-[10px] font-mono text-[#2563EB] dark:text-[#60A5FA] shrink-0"
                >
                  <Timer className="w-3 h-3" />
                  {disappearingLabel}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Grouped Floating Action Toolbar */}
        <div className="flex items-center gap-0.5 p-0.5 sm:p-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] border border-[#E4E4E0] dark:border-[#242421] shrink-0">
          {!isGroup && partner && !isBlocked && (
            <>
              <button
                type="button"
                onClick={() => handleCallClick('voice')}
                title={callPerm.allowed ? t('chat.voiceCall') : t('friends.callsDisabledBtn')}
                aria-label={callPerm.allowed ? t('chat.voiceCall') : t('friends.callsDisabledBtn')}
                className={`p-1.5 sm:p-2 rounded-lg transition-colors cursor-pointer ${
                  callPerm.allowed
                    ? 'text-[#141413] dark:text-[#F5F4F0] hover:bg-[#FFFFFF] dark:hover:bg-[#232320]'
                    : 'text-[#9A9A92] opacity-55 hover:bg-[#FFFFFF]/60 dark:hover:bg-[#232320]/60'
                }`}
              >
                <Phone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleCallClick('video')}
                title={callPerm.allowed ? t('chat.videoCall') : t('friends.callsDisabledBtn')}
                aria-label={callPerm.allowed ? t('chat.videoCall') : t('friends.callsDisabledBtn')}
                className={`p-1.5 sm:p-2 rounded-lg transition-colors cursor-pointer ${
                  callPerm.allowed
                    ? 'text-[#141413] dark:text-[#F5F4F0] hover:bg-[#FFFFFF] dark:hover:bg-[#232320]'
                    : 'text-[#9A9A92] opacity-55 hover:bg-[#FFFFFF]/60 dark:hover:bg-[#232320]/60'
                }`}
              >
                <Video className="w-4 h-4" />
              </button>
              <div className="w-px h-4 bg-[#E4E4E0] dark:bg-[#282825] mx-0.5" />
            </>
          )}
          <button
            type="button"
            onClick={onToggleSearchBar}
            title={t('chat.searchInChat')}
            aria-label={t('chat.searchInChat')}
            className={`p-1.5 sm:p-2 rounded-lg transition-colors cursor-pointer ${
              showSearchBar
                ? 'bg-[#FFFFFF] dark:bg-[#232320] text-[#2563EB] dark:text-[#60A5FA] shadow-xs'
                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#FFFFFF] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleDetails}
            title={t('chat.details')}
            aria-label={t('chat.details')}
            className={`p-1.5 sm:p-2 rounded-lg transition-colors cursor-pointer ${
              detailsOpen
                ? 'bg-[#FFFFFF] dark:bg-[#232320] text-[#2563EB] dark:text-[#60A5FA] shadow-xs'
                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#FFFFFF] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
          {isGroup && (
            <button
              type="button"
              onClick={() => {
                if (conversation.createdBy === currentUser.uid && conversation.participants.length > 1) {
                  setOwnerLeaveModalOpen(true);
                } else {
                  setConfirmLeaveOpen(true);
                }
              }}
              title={t('details.leaveGroup')}
              aria-label={t('details.leaveGroup')}
              className="p-1.5 sm:p-2 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* Search in Conversation Bar with Match Stepper */}
      {showSearchBar && (
        <div className="px-4 py-2.5 border-b border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] flex items-center gap-2">
          <Search className="w-4 h-4 text-[#9A9A92] shrink-0" />
          <input
            type="text"
            autoFocus
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchMatches.length > 0) {
                e.preventDefault();
                scrollToMessage(searchMatches[searchMatchIdx].id);
              }
            }}
            placeholder={t('cw.searchPlaceholder')}
            className="flex-1 bg-transparent text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none"
          />
          {searchTerm && (
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] tabular-nums mr-1">
                {searchMatches.length === 0
                  ? t('cw.zeroMatches')
                  : `${searchMatchIdx + 1} / ${searchMatches.length}`}
              </span>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => handleStepMatch(-1)}
                aria-label={t('cw.prevMatch')}
                className="p-1 rounded-lg hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[#6E6E68] dark:text-[#9A9A92] disabled:opacity-40 cursor-pointer"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => handleStepMatch(1)}
                aria-label={t('cw.nextMatch')}
                className="p-1 rounded-lg hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[#6E6E68] dark:text-[#9A9A92] disabled:opacity-40 cursor-pointer"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchTerm('');
              onToggleSearchBar();
            }}
            aria-label={t('cw.closeSearch')}
            className="p-1 text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clickable Pinned Message Banner */}
      {conversation.pinnedMessageId && conversation.pinnedMessageText && (
        <div className="px-4 py-2 border-b border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF]/90 dark:bg-[#181816]/90 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => scrollToMessage(conversation.pinnedMessageId!)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left hover:opacity-80 cursor-pointer"
          >
            <Pin className={`w-3.5 h-3.5 shrink-0 ${theme.accentText}`} />
            <p className="text-xs text-[#141413] dark:text-[#E5E4DE] truncate">
              <span className="font-semibold">{t('chat.pinned')}:</span>{' '}
              {getSpecialMessagePreview(conversation.pinnedMessageText, language) ||
                conversation.pinnedMessageText}
            </p>
          </button>
          <button
            type="button"
            onClick={() => unpinConversationMessage(conversation.id)}
            aria-label={t('cw.unpinMessage')}
            className="text-xs text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Message Feed */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        onWheel={() => {
          programmaticScrollUntilRef.current = 0;
        }}
        onTouchMove={() => {
          programmaticScrollUntilRef.current = 0;
        }}
        onClick={() => setReactingMessageId(null)}
        className="flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-6 py-4 sm:py-5"
      >
        <div ref={messageListRef} className="max-w-[820px] mx-auto w-full space-y-1.5">
        {hasMoreMessages && !loadingMessages && (
          <div className="flex justify-center pb-3">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={loadingOlder}
              className="px-4 py-1.5 rounded-full border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
            >
              {loadingOlder ? t('chat.loadingOlder') : t('chat.loadOlder')}
            </button>
          </div>
        )}

        {loadingMessages ? (
          <div className="space-y-4 py-6">
            {[1, 2, 3, 4].map((skeleton) => (
              <div
                key={skeleton}
                className={`flex ${skeleton % 2 === 0 ? 'justify-end' : 'justify-start'}`}
              >
                <div className="h-12 w-56 rounded-2xl bg-[#E4E4E0]/70 dark:bg-[#232320] animate-pulse" />
              </div>
            ))}
          </div>
        ) : nonDeletedMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12">
            <Avatar
              src={isGroup ? conversation.groupAvatar : partner?.avatar}
              name={title}
              size="xl"
              isGroup={isGroup}
            />
            <h3 className="mt-4 font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {title}
            </h3>
            <p className="mt-1 text-sm text-[#6E6E68] dark:text-[#9A9A92] max-w-xs">
              {t('cw.emptyPrompt')}
            </p>
          </div>
        ) : (
          nonDeletedMessages.map((msg, idx) => {
            const prev = nonDeletedMessages[idx - 1];
            const dateLabel = formatDateDivider(msg.createdAt);
            const prevDateLabel = prev ? formatDateDivider(prev.createdAt) : null;
            const showDateDivider = dateLabel !== prevDateLabel;

            if (msg.type === 'system') {
              return (
                <div key={msg.id} id={`msg-${msg.id}`}>
                  {showDateDivider && (
                    <div className="my-4 text-center">
                      <span className="text-[11px] font-mono text-[#9A9A92]">{dateLabel}</span>
                    </div>
                  )}
                  <div className="my-2 text-center text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {msg.content}
                  </div>
                </div>
              );
            }

            if (msg.type === 'call') {
              const callPayload = parseCallLog(msg.content);
              if (!callPayload) {
                return (
                  <div key={msg.id} id={`msg-${msg.id}`}>
                    {showDateDivider && (
                      <div className="my-4 text-center">
                        <span className="text-[11px] font-mono text-[#9A9A92]">{dateLabel}</span>
                      </div>
                    )}
                    <div className="my-3 flex justify-center">
                      <div className="inline-flex items-center gap-2 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] px-3.5 py-1.5 text-xs text-[#6E6E68] dark:text-[#D5D4CE]">
                        <PhoneCall className={`w-3.5 h-3.5 ${theme.accentText}`} />
                        <span>{msg.content}</span>
                        <span className="text-[#9A9A92] font-mono tabular-nums">
                          · {formatMessageTime(msg.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              }

              const info = getCallLogDisplay(callPayload, currentUser.uid, language);
              const isVideoCall = info.callType === 'video';
              const iconBgClass = info.isMissed
                ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                : info.isRejectedOrCancelled
                  ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                  : info.isOutgoing
                    ? 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA]'
                    : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400';

              return (
                <div key={msg.id} id={`msg-${msg.id}`}>
                  {showDateDivider && (
                    <div className="my-4 text-center">
                      <span className="text-[11px] font-mono text-[#9A9A92]">{dateLabel}</span>
                    </div>
                  )}
                  <div
                    className={`my-2.5 flex ${info.isOutgoing ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`w-[236px] max-w-[82%] rounded-2xl border overflow-hidden shadow-xs ${
                        info.isMissed
                          ? 'border-rose-300/70 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/20'
                          : 'border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816]'
                      }`}
                    >
                      <div className="flex items-center gap-3 px-3.5 py-3">
                        <div
                          className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center ${iconBgClass}`}
                        >
                          {info.isMissed ? (
                            <PhoneMissed className="w-4.5 h-4.5" />
                          ) : info.isRejectedOrCancelled ? (
                            <PhoneOff className="w-4.5 h-4.5" />
                          ) : isVideoCall ? (
                            <Video className="w-4.5 h-4.5" />
                          ) : info.isOutgoing ? (
                            <PhoneOutgoing className="w-4.5 h-4.5" />
                          ) : (
                            <PhoneIncoming className="w-4.5 h-4.5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-sm font-semibold leading-snug truncate ${
                              info.isMissed
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-[#141413] dark:text-[#F5F4F0]'
                            }`}
                          >
                            {info.title}
                          </p>
                          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate mt-0.5 tabular-nums">
                            {info.subtitle} · {formatMessageTime(msg.createdAt)}
                          </p>
                        </div>
                      </div>
                      {!isGroup && (
                        <button
                          type="button"
                          onClick={() => handleCallClick(info.callType)}
                          className={`w-full py-2 px-3 border-t text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            info.isMissed
                              ? 'border-rose-200/80 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-100/70 dark:hover:bg-rose-950/40'
                              : 'border-[#EFEFEC] dark:border-[#262623] text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#F7F7F5] dark:hover:bg-[#232320]'
                          }`}
                        >
                          {isVideoCall ? (
                            <Video className="w-3.5 h-3.5" />
                          ) : (
                            <Phone className="w-3.5 h-3.5" />
                          )}
                          <span>{info.ctaLabel}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            // Reminder event card (centered notification-style card, zero extra Firestore rules)
            const reminderPayload = !msg.unsent ? parseReminder(msg.content) : null;
            if (reminderPayload) {
              const countdown = formatReminderCountdown(
                reminderPayload.dueAt,
                reminderPayload.repeat,
                language,
                nowMs
              );
              const isMutedRem = isReminderMutedLocal(reminderPayload.id);
              void reminderMuteTick;
              const dueDate = new Date(countdown.effectiveDueAt);
              const dueFormatted = dueDate.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US', {
                weekday: 'short',
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              });
              const repeatLabel =
                reminderPayload.repeat === 'daily'
                  ? t('reminder.repeatDaily')
                  : reminderPayload.repeat === 'weekly'
                    ? t('reminder.repeatWeekly')
                    : '';
              const badgeTone =
                countdown.state === 'due'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : countdown.state === 'past'
                    ? 'bg-[#EFEFEC] dark:bg-[#232320] text-[#6E6E68] dark:text-[#9A9A92] border-[#E4E4E0] dark:border-[#2C2C28]'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30';
              const remCreator = getDisplayName(msg.senderId, msg.senderName);
              const isRemHighlighted = highlightedMessageId === msg.id;

              return (
                <div
                  key={msg.id}
                  id={`msg-${msg.id}`}
                  className={`transition-all rounded-2xl ${
                    isRemHighlighted ? 'ring-2 ring-[#2563EB]/50 bg-[#2563EB]/5 p-1 -m-1' : ''
                  }`}
                >
                  {showDateDivider && (
                    <div className="my-5 flex items-center gap-3">
                      <span className="flex-1 h-px bg-[#E4E4E0] dark:bg-[#242421]" />
                      <span className="text-[11px] font-mono text-[#9A9A92] shrink-0">
                        {dateLabel}
                      </span>
                      <span className="flex-1 h-px bg-[#E4E4E0] dark:bg-[#242421]" />
                    </div>
                  )}
                  <div className="my-3 flex justify-center">
                    <div className="w-full max-w-xs sm:max-w-sm rounded-2xl border border-amber-300/60 dark:border-amber-700/50 bg-[#FFFFFF] dark:bg-[#181816] shadow-xs overflow-hidden">
                      <div className="px-3.5 py-2 bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/40 dark:to-orange-950/30 border-b border-amber-200/70 dark:border-amber-800/40 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                          <BellRing className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('reminder.badge')}</span>
                          {repeatLabel && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-amber-200/60 dark:bg-amber-900/60">
                              {repeatLabel}
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 tabular-nums ${badgeTone}`}
                        >
                          {countdown.label}
                        </span>
                      </div>
                      <div className="px-3.5 py-3 space-y-1.5">
                        <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0] leading-snug">
                          {reminderPayload.title}
                        </p>
                        <p className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] tabular-nums flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span>{dueFormatted}</span>
                        </p>
                        {reminderPayload.note && (
                          <p className="text-xs text-[#575652] dark:text-[#B4B3AC] whitespace-pre-wrap pt-0.5">
                            {reminderPayload.note}
                          </p>
                        )}
                      </div>
                      <div className="px-3.5 py-2 border-t border-[#EFEFEC] dark:border-[#242421] flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#9A9A92] truncate">
                          {remCreator} · {formatMessageTime(msg.createdAt)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            toggleReminderMutedLocal(reminderPayload.id);
                            setReminderMuteTick((n) => n + 1);
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
                            isMutedRem
                              ? 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#F7F7F5] dark:hover:bg-[#232320]'
                              : 'border-amber-300/80 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70'
                          }`}
                        >
                          {isMutedRem ? (
                            <>
                              <BellOff className="w-3 h-3" />
                              <span>{t('reminder.remindOff')}</span>
                            </>
                          ) : (
                            <>
                              <BellRing className="w-3 h-3" />
                              <span>{t('reminder.remindOn')}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            const isMine = msg.senderId === currentUser.uid;
            const stickerDef = !msg.unsent ? parseSticker(msg.content) : null;
            const contactCard = !msg.unsent && !stickerDef ? parseContactCard(msg.content) : null;
            const isSpecialMessage = Boolean(stickerDef || contactCard || isSpecialMessageContent(msg.content));
            const previewForAction =
              getSpecialMessagePreview(msg.content, language) || msg.content || t('cw.attachment');
            const senderProfile = profilesMap[msg.senderId];
            const senderLabel = getDisplayName(msg.senderId, msg.senderName);
            const sameSenderAsPrev =
              prev &&
              prev.type !== 'system' &&
              prev.type !== 'call' &&
              prev.senderId === msg.senderId &&
              !showDateDivider;

            const readByOthers = (msg.readBy || []).filter((id) => id !== msg.senderId);
            const deliveredToOthers = (msg.deliveredTo || []).filter((id) => id !== msg.senderId);
            const seenHereUids = latestSeenByMap[msg.id] || [];

            const reactionEntries = Object.entries(msg.reactions || {}).filter(
              ([, users]) => Array.isArray(users) && users.length > 0
            );

            const isLatestMessage = idx === nonDeletedMessages.length - 1;
            const isHighlighted = highlightedMessageId === msg.id;
            const isDisappearing = Boolean(msg.expiresAt) && !msg.unsent;
            const hasOnlyVisualMedia =
              !msg.unsent &&
              msg.type !== 'poll' &&
              Boolean(msg.attachments && msg.attachments.length > 0) &&
              msg.attachments!.every((att) => att.kind === 'image' || att.kind === 'video');
            const isStandaloneVisualMedia =
              hasOnlyVisualMedia && !msg.content && !msg.replyTo && !msg.forwarded;

            const isSelected = selectMode && selectedMsgIds.has(msg.id);
            const openMenuForMessage = (opts: {
              mode: 'popover' | 'sheet';
              anchorRect?: DOMRect;
              point?: { x: number; y: number };
              showQuickReactions?: boolean;
            }) => {
              setReactingMessageId(null);
              setActionMenuTarget({
                message: msg,
                mode: opts.mode,
                anchorRect: opts.anchorRect
                  ? {
                      top: opts.anchorRect.top,
                      bottom: opts.anchorRect.bottom,
                      left: opts.anchorRect.left,
                      right: opts.anchorRect.right,
                    }
                  : undefined,
                point: opts.point,
                showQuickReactions: Boolean(opts.showQuickReactions),
                preview: previewForAction,
                isMine,
                canCopy: Boolean(msg.content && !isSpecialMessage && msg.type !== 'poll'),
                canEdit: Boolean(isMine && !msg.unsent && msg.type === 'text' && !isSpecialMessage),
                canSaveToMyDoc: Boolean(!isSpecialMessage && !msg.viewOnce && !msg.unsent),
                savingToMyDoc: savingToDocId === msg.id,
              });
            };

            return (
              <div
                key={msg.id}
                id={`msg-${msg.id}`}
                onClick={() => {
                  if (selectMode) toggleSelectMessage(msg.id);
                }}
                className={`transition-all rounded-2xl ${
                  selectMode ? 'cursor-pointer px-2 py-0.5 -mx-2 select-none' : ''
                } ${
                  isSelected
                    ? 'bg-[#2563EB]/10 dark:bg-[#60A5FA]/14'
                    : selectMode
                      ? 'hover:bg-[#EFEFEC]/70 dark:hover:bg-[#232320]/60'
                      : ''
                } ${
                  isHighlighted ? 'ring-2 ring-[#2563EB]/50 bg-[#2563EB]/5 p-1 -m-1' : ''
                }`}
              >
                {showDateDivider && (
                  <div className="my-5 flex items-center gap-3">
                    <span className="flex-1 h-px bg-[#E4E4E0] dark:bg-[#242421]" />
                    <span className="text-[11px] font-mono text-[#9A9A92] shrink-0">
                      {dateLabel}
                    </span>
                    <span className="flex-1 h-px bg-[#E4E4E0] dark:bg-[#242421]" />
                  </div>
                )}

                <div
                  className={`group flex items-end gap-2 ${
                    isMine ? 'justify-end' : 'justify-start'
                  } ${sameSenderAsPrev ? 'mt-0.5' : 'mt-3'}`}
                >
                  {selectMode && (
                    <div className={`shrink-0 self-center pr-1 ${isMine ? 'mr-auto' : ''}`}>
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center border-2 transition-colors ${
                          isSelected
                            ? 'bg-[#2563EB] border-[#2563EB] text-white'
                            : 'border-[#C8C8C0] dark:border-[#44443E] bg-white dark:bg-[#181816]'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </div>
                  )}

                  {!isMine && (
                    <div className="w-7 shrink-0">
                      {!sameSenderAsPrev && (
                        <Avatar
                          src={senderProfile?.avatar}
                          name={senderLabel}
                          size="xs"
                        />
                      )}
                    </div>
                  )}

                  <div
                    className={`flex flex-col max-w-[85%] sm:max-w-[66%] min-w-0 ${
                      isMine ? 'items-end' : 'items-start'
                    }`}
                  >
                    {!isMine && isGroup && !sameSenderAsPrev && (
                      <span className="text-[11px] font-medium text-[#6E6E68] dark:text-[#9A9A92] ml-1 mb-0.5">
                        {senderLabel}
                      </span>
                    )}

                    <div
                      className="relative flex items-center gap-1.5"
                      onClick={(e) => {
                        if (!selectMode) e.stopPropagation();
                      }}
                    >
                      {/* Minimal Zalo-style Hover Actions (left side for mine) */}
                      {!selectMode && isMine && !msg.unsent && (
                        <div className="hidden sm:flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity items-center gap-0.5 bg-[#FFFFFF] dark:bg-[#181816] border border-[#E4E4E0] dark:border-[#2C2C28] rounded-lg px-1 py-0.5 shadow-xs">
                          <button
                            type="button"
                            onClick={() =>
                              setReactingMessageId(reactingMessageId === msg.id ? null : msg.id)
                            }
                            title={t('chat.react')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <Smile className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTo({
                                messageId: msg.id,
                                senderId: msg.senderId,
                                senderName: senderLabel,
                                content:
                                  getSpecialMessagePreview(msg.content, language) ||
                                  msg.content ||
                                  `[${t('cw.attachment')}]`,
                                type: msg.type,
                              })
                            }
                            title={t('chat.reply')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) =>
                              openMenuForMessage({
                                mode: 'popover',
                                anchorRect: e.currentTarget.getBoundingClientRect(),
                              })
                            }
                            title={t('cw.moreActions')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {!selectMode && msg.unsent && (
                        <div
                          className={`hidden sm:flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity items-center gap-0.5 bg-[#FFFFFF] dark:bg-[#181816] border border-[#E4E4E0] dark:border-[#2C2C28] rounded-lg px-1 py-0.5 shadow-xs ${
                            isMine ? '' : 'order-last'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) =>
                              openMenuForMessage({
                                mode: 'popover',
                                anchorRect: e.currentTarget.getBoundingClientRect(),
                              })
                            }
                            title={t('cw.moreActions')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Bubble */}
                      <div
                        onContextMenu={(e) => {
                          if (selectMode) return;
                          e.preventDefault();
                          openMenuForMessage({
                            mode: window.innerWidth < 640 ? 'sheet' : 'popover',
                            point: { x: e.clientX, y: e.clientY },
                            showQuickReactions: true,
                          });
                        }}
                        onTouchStart={(e) => {
                          if (selectMode) return;
                          const touch = e.touches[0];
                          if (!touch) return;
                          longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
                          longPressTimerRef.current = window.setTimeout(() => {
                            if (typeof navigator !== 'undefined' && navigator.vibrate) {
                              navigator.vibrate(15);
                            }
                            openMenuForMessage({
                              mode: 'sheet',
                              showQuickReactions: true,
                            });
                            clearLongPress();
                          }, 420);
                        }}
                        onTouchMove={(e) => {
                          if (!longPressStartRef.current) return;
                          const touch = e.touches[0];
                          if (!touch) return;
                          const dx = Math.abs(touch.clientX - longPressStartRef.current.x);
                          const dy = Math.abs(touch.clientY - longPressStartRef.current.y);
                          if (dx > 10 || dy > 10) clearLongPress();
                        }}
                        onTouchEnd={clearLongPress}
                        onTouchCancel={clearLongPress}
                        className={`rounded-2xl text-sm leading-relaxed break-words select-none sm:select-text ${
                          selectMode ? 'pointer-events-none' : ''
                        } ${
                          stickerDef || contactCard
                            ? 'p-0 bg-transparent shadow-none border-0'
                            : isStandaloneVisualMedia
                              ? `p-0 bg-transparent shadow-none overflow-hidden ${
                                  isDisappearing
                                    ? 'border-2 border-dashed border-[#2563EB]/80 dark:border-[#60A5FA]/80'
                                    : 'border-0'
                                }`
                            : hasOnlyVisualMedia
                              ? `overflow-hidden ${
                                  isMine
                                    ? `${theme.bubbleBg} text-white rounded-br-sm ${
                                        isDisappearing
                                          ? 'border-2 border-dashed border-white/75'
                                          : ''
                                      }`
                                    : `bg-[#FFFFFF] dark:bg-[#181816] text-[#141413] dark:text-[#F5F4F0] rounded-bl-sm ${
                                        isDisappearing
                                          ? 'border-[1.5px] border-dashed border-[#2563EB]/70 dark:border-[#60A5FA]/70'
                                          : 'border border-[#E4E4E0] dark:border-[#282825]'
                                      }`
                                }`
                              : `px-3.5 py-2.5 ${
                                  msg.unsent
                                    ? 'border border-[#E4E4E0] dark:border-[#2C2C28] bg-transparent text-[#9A9A92] italic'
                                    : isMine
                                      ? `${theme.bubbleBg} text-white rounded-br-sm ${
                                          isDisappearing
                                            ? 'border-2 border-dashed border-white/75'
                                            : ''
                                        }`
                                      : `bg-[#FFFFFF] dark:bg-[#181816] text-[#141413] dark:text-[#F5F4F0] rounded-bl-sm ${
                                          isDisappearing
                                            ? 'border-[1.5px] border-dashed border-[#2563EB]/70 dark:border-[#60A5FA]/70'
                                            : 'border border-[#E4E4E0] dark:border-[#282825]'
                                        }`
                                }`
                        }`}
                      >
                        {msg.forwarded && !msg.unsent && (
                          <p
                            className={`text-[11px] flex items-center gap-1 ${
                              hasOnlyVisualMedia ? 'px-3.5 pt-2 pb-1' : 'mb-1'
                            } ${
                              stickerDef || contactCard
                                ? 'text-[#6E6E68] dark:text-[#9A9A92]'
                                : isMine
                                  ? 'text-white/80'
                                  : 'text-[#9A9A92]'
                            }`}
                          >
                            <Forward className="w-3 h-3" /> {t('cw.forwarded')}
                          </p>
                        )}

                        {msg.replyTo && !msg.unsent && (
                          <div className={hasOnlyVisualMedia ? 'px-3 pt-2 pb-1.5' : ''}>
                            <button
                              type="button"
                              onClick={() => scrollToMessage(msg.replyTo!.messageId)}
                              className={`w-full text-left ${hasOnlyVisualMedia ? '' : 'mb-2'} px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                                isMine && !stickerDef && !contactCard
                                  ? 'bg-black/15 border-white/25 text-white/95'
                                  : 'bg-[#F7F7F5] dark:bg-[#111110] border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#D5D4CE]'
                              }`}
                            >
                              <p className="font-semibold text-[11px]">{msg.replyTo.senderName}</p>
                              <p className="truncate">{msg.replyTo.content}</p>
                            </button>
                          </div>
                        )}

                        {!msg.unsent && msg.type === 'poll' && msg.poll && (
                          <PollBubble
                            poll={msg.poll}
                            currentUid={currentUser.uid}
                            profilesMap={profilesMap}
                            isMine={isMine}
                            onVote={(optionId) =>
                              voteInPoll({
                                conversationId: conversation.id,
                                messageId: msg.id,
                                optionId,
                                uid: currentUser.uid,
                              })
                            }
                          />
                        )}

                        {!msg.unsent && msg.attachments && msg.attachments.length > 0 && (
                          msg.viewOnce ? (
                            (() => {
                              const hasVideo = msg.attachments.some((a) => a.kind === 'video');
                              const mediaLabel = hasVideo ? t('viewOnce.video') : t('viewOnce.photo');
                              const openedByMe = Boolean(msg.viewOnceOpenedBy?.includes(currentUser.uid));

                              if (isMine) {
                                const openedByOther = Boolean(
                                  msg.viewOnceOpenedBy?.some((id) => id !== currentUser.uid)
                                );
                                return (
                                  <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white/15 border border-white/20 text-xs mb-1">
                                    <span className="w-6 h-6 rounded-full border border-dashed border-current flex items-center justify-center font-mono text-[10px] font-bold shrink-0">
                                      1
                                    </span>
                                    <div className="min-w-0">
                                      <p className="font-semibold truncate">{mediaLabel}</p>
                                      <p className="text-[10px] opacity-80">
                                        {openedByOther ? t('viewOnce.opened') : t('viewOnce.sentHint')}
                                      </p>
                                    </div>
                                  </div>
                                );
                              }

                              if (openedByMe) {
                                return (
                                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5]/60 dark:bg-[#0C0C0B]/60 text-xs text-[#85847E] dark:text-[#9A9A92] italic mb-1">
                                    <span className="w-5 h-5 rounded-full border border-dashed border-current flex items-center justify-center font-mono text-[10px] shrink-0">
                                      1
                                    </span>
                                    <span>{t('viewOnce.opened')}</span>
                                  </div>
                                );
                              }

                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setViewOnceViewerMsg(msg);
                                    markViewOnceOpened(conversation.id, msg.id, currentUser.uid).catch(
                                      () => {}
                                    );
                                  }}
                                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-[#2563EB]/10 hover:bg-[#2563EB]/16 border border-[#2563EB]/25 text-xs text-[#2563EB] dark:text-[#60A5FA] transition-colors cursor-pointer mb-1 text-left"
                                >
                                  <span className="w-6 h-6 rounded-full border-2 border-[#2563EB] dark:border-[#60A5FA] flex items-center justify-center font-mono text-[10px] font-bold shrink-0">
                                    1
                                  </span>
                                  <div className="min-w-0">
                                    <p className="font-semibold truncate">{mediaLabel}</p>
                                    <p className="text-[10px] opacity-80">{t('viewOnce.tapToView')}</p>
                                  </div>
                                </button>
                              );
                            })()
                          ) : (() => {
                            const imageAtts = msg.attachments.filter((a) => a.kind === 'image');
                            const otherAtts = msg.attachments.filter((a) => a.kind !== 'image');
                            const msgGallery = imageAtts.map((a) => ({
                              url: a.url,
                              title: a.name,
                              kind: 'image' as const,
                            }));
                            return (
                              <div className={hasOnlyVisualMedia ? 'space-y-1.5' : 'space-y-2 mb-1'}>
                                {imageAtts.length >= 2 ? (
                                  <div
                                    className={`grid gap-1 overflow-hidden max-w-xs sm:max-w-sm ${
                                      isStandaloneVisualMedia ? 'rounded-2xl' : 'rounded-xl'
                                    } ${imageAtts.length === 2 ? 'grid-cols-2' : 'grid-cols-2'}`}
                                  >
                                    {imageAtts.slice(0, 4).map((att, aIdx) => {
                                      const extraCount = imageAtts.length - 4;
                                      const isOverflowTile = aIdx === 3 && extraCount > 0;
                                      return (
                                        <button
                                          key={`${att.storagePath}-${aIdx}`}
                                          type="button"
                                          onClick={() =>
                                            onOpenLightbox(att.url, att.name, 'image', msgGallery)
                                          }
                                          className="relative aspect-square overflow-hidden bg-[#EFEFEC] dark:bg-[#232320] cursor-pointer group/img"
                                        >
                                          <StoredImage
                                            url={att.url}
                                            alt={att.name}
                                            compact
                                            className="w-full h-full object-cover transition-transform duration-200 group-hover/img:scale-[1.03]"
                                          />
                                          {isOverflowTile && (
                                            <span className="absolute inset-0 bg-black/55 text-white font-display text-lg font-semibold flex items-center justify-center">
                                              +{extraCount}
                                            </span>
                                          )}
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  imageAtts.map((att, aIdx) => (
                                    <button
                                      key={`${att.storagePath}-${aIdx}`}
                                      type="button"
                                      onClick={() =>
                                        onOpenLightbox(att.url, att.name, 'image', msgGallery)
                                      }
                                      className={`block overflow-hidden max-w-xs cursor-pointer ${
                                        isStandaloneVisualMedia
                                          ? 'rounded-2xl'
                                          : hasOnlyVisualMedia
                                            ? 'w-full'
                                            : 'rounded-xl'
                                      }`}
                                    >
                                      <StoredImage
                                        url={att.url}
                                        alt={att.name}
                                        className={`block max-h-72 object-cover ${
                                          isStandaloneVisualMedia
                                            ? 'w-auto rounded-2xl'
                                            : hasOnlyVisualMedia
                                              ? 'w-full'
                                              : 'w-auto rounded-xl'
                                        }`}
                                      />
                                    </button>
                                  ))
                                )}
                                {otherAtts.map((att, aIdx) => {
                                  if (att.kind === 'video') {
                                    return (
                                      <StoredVideo
                                        key={`${att.storagePath}-v-${aIdx}`}
                                        url={att.url}
                                        controls
                                        className={`block max-h-72 max-w-xs bg-black ${
                                          isStandaloneVisualMedia
                                            ? 'rounded-2xl'
                                            : hasOnlyVisualMedia
                                              ? 'w-full'
                                              : 'rounded-xl'
                                        }`}
                                      />
                                    );
                                  }
                                  if (att.kind === 'audio') {
                                    return (
                                      <VoiceMessageBubble
                                        key={`${att.storagePath}-a-${aIdx}`}
                                        url={att.url}
                                        durationSec={att.durationSec}
                                        isMine={isMine}
                                      />
                                    );
                                  }
                                  return (
                                    <StoredFileButton
                                      key={`${att.storagePath}-f-${aIdx}`}
                                      url={att.url}
                                      name={att.name}
                                      size={att.size}
                                      mimeType={att.mimeType}
                                      variant={isMine ? 'mine' : 'other'}
                                      onMissing={() =>
                                        showToast(
                                          t('chat.mediaUnavailable'),
                                          'error',
                                          t('cw.oldFileMissing')
                                        )
                                      }
                                    />
                                  );
                                })}
                              </div>
                            );
                          })()
                        )}

                        {stickerDef ? (
                          <div
                            className={`flex flex-col items-center justify-center rounded-3xl border bg-gradient-to-br px-6 py-4 shadow-xs select-none transition-transform hover:scale-[1.03] ${stickerDef.bgClass} ${stickerDef.borderClass}`}
                          >
                            <span className="text-6xl leading-none drop-shadow-xs">
                              {stickerDef.emoji}
                            </span>
                            <span
                              className={`mt-2 text-xs font-bold tracking-tight ${stickerDef.textClass}`}
                            >
                              {language === 'vi' ? stickerDef.labelVi : stickerDef.labelEn}
                            </span>
                          </div>
                        ) : contactCard ? (
                          <div className="w-[248px] max-w-[78vw] rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-xs overflow-hidden">
                            <div className="px-3.5 py-2 bg-[#F7F7F5] dark:bg-[#121210] border-b border-[#EFEFEC] dark:border-[#242421] flex items-center gap-1.5 text-[11px] font-semibold text-[#6E6E68] dark:text-[#9A9A92]">
                              <Contact className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                              <span>{t('contactCard.badge')}</span>
                            </div>
                            <div className="p-3.5 flex items-center gap-3">
                              <Avatar
                                src={contactCard.avatar}
                                name={contactCard.displayName}
                                size="md"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                                  {contactCard.displayName}
                                </p>
                                <p className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] truncate">
                                  @{contactCard.username}
                                </p>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 border-t border-[#EFEFEC] dark:border-[#242421] divide-x divide-[#EFEFEC] dark:divide-[#242421]">
                              {contactCard.uid === currentUser.uid ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/profile/${contactCard.username}`)}
                                  className="col-span-2 py-2.5 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#F7F7F5] dark:hover:bg-[#232320] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  <User className="w-3.5 h-3.5" />
                                  <span>{t('contactCard.myProfileBtn')}</span>
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={openingContactUid === contactCard.uid}
                                    onClick={() => void handleMessageContact(contactCard.uid)}
                                    className="py-2.5 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#F7F7F5] dark:hover:bg-[#232320] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {openingContactUid === contactCard.uid ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <MessageSquare className="w-3.5 h-3.5" />
                                    )}
                                    <span>{t('contactCard.messageBtn')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/profile/${contactCard.username}`)}
                                    className="py-2.5 text-xs font-semibold text-[#575652] dark:text-[#D5D4CE] hover:bg-[#F7F7F5] dark:hover:bg-[#232320] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                  >
                                    <User className="w-3.5 h-3.5" />
                                    <span>{t('contactCard.profileBtn')}</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ) : (
                          msg.content && msg.type !== 'poll' && (
                            msg.unsent ? (
                              <p className={`whitespace-pre-wrap ${hasOnlyVisualMedia ? 'px-3.5 py-2' : ''}`}>
                                {msg.content}
                              </p>
                            ) : (
                              <FormattedMessageContent
                                content={msg.content}
                                highlightTerm={searchTerm}
                                isMine={isMine}
                                currentUsername={currentUser.username}
                                mentionLookup={mentionLookup}
                                paddingClassName={hasOnlyVisualMedia ? 'px-3.5 py-2' : ''}
                              />
                            )
                          )
                        )}
                      </div>

                      {/* Minimal Zalo-style Hover Actions (right side for partner) */}
                      {!selectMode && !isMine && !msg.unsent && (
                        <div className="hidden sm:flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity items-center gap-0.5 bg-[#FFFFFF] dark:bg-[#181816] border border-[#E4E4E0] dark:border-[#2C2C28] rounded-lg px-1 py-0.5 shadow-xs">
                          <button
                            type="button"
                            onClick={() =>
                              setReactingMessageId(reactingMessageId === msg.id ? null : msg.id)
                            }
                            title={t('chat.react')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <Smile className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTo({
                                messageId: msg.id,
                                senderId: msg.senderId,
                                senderName: senderLabel,
                                content:
                                  getSpecialMessagePreview(msg.content, language) ||
                                  msg.content ||
                                  `[${t('cw.attachment')}]`,
                                type: msg.type,
                              })
                            }
                            title={t('chat.reply')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) =>
                              openMenuForMessage({
                                mode: 'popover',
                                anchorRect: e.currentTarget.getBoundingClientRect(),
                              })
                            }
                            title={t('cw.moreActions')}
                            className="p-1 text-[#6E6E68] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Quick Reaction Bar */}
                      {reactingMessageId === msg.id && (
                        <div
                          className={`absolute -top-11 ${
                            isMine ? 'right-0' : 'left-0'
                          } z-30 flex items-center gap-1 rounded-full border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] px-2 py-1 shadow-lg animate-chatly-in`}
                        >
                          {QUICK_REACTIONS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                toggleMessageReaction({
                                  conversationId: conversation.id,
                                  messageId: msg.id,
                                  emoji,
                                  uid: currentUser.uid,
                                  currentReactions: msg.reactions,
                                });
                                setReactingMessageId(null);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#EFEFEC] dark:hover:bg-[#232320] flex items-center justify-center text-base cursor-pointer"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Reactions summary with voter tooltip */}
                    {reactionEntries.length > 0 && !msg.unsent && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {reactionEntries.map(([emoji, users]) => {
                          const iReacted = users.includes(currentUser.uid);
                          const reactorNames = users
                            .map((u) => (u === currentUser.uid ? t('cw.you') : getDisplayName(u)))
                            .join(', ');
                          return (
                            <button
                              key={emoji}
                              type="button"
                              title={reactorNames}
                              onClick={() =>
                                toggleMessageReaction({
                                  conversationId: conversation.id,
                                  messageId: msg.id,
                                  emoji,
                                  uid: currentUser.uid,
                                  currentReactions: msg.reactions,
                                })
                              }
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition-colors cursor-pointer ${
                                iReacted
                                  ? `${theme.softBg} border-[#2563EB]/35 ${theme.accentText}`
                                  : 'bg-[#FFFFFF] dark:bg-[#181816] border-[#E4E4E0] dark:border-[#2C2C28] text-[#141413] dark:text-[#D5D4CE]'
                              }`}
                            >
                              <span>{emoji}</span>
                              <span className="font-mono tabular-nums font-medium">{users.length}</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setInfoModalState({ message: msg, tab: 'reactions' })}
                          title={t('msgInfo.tabReactions')}
                          aria-label={t('msgInfo.tabReactions')}
                          className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[10px] border bg-[#FFFFFF] dark:bg-[#181816] border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:border-[#2563EB]/40 cursor-pointer"
                        >
                          <Info className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {/* Timestamp + Delivery + Seen mini avatars */}
                    <div className="flex items-center gap-1.5 mt-1 px-1 text-[11px] font-mono text-[#9A9A92] tabular-nums">
                      {isDisappearing && (
                        <span
                          title={t('disappearing.msgTooltip')}
                          className="inline-flex items-center text-[#2563EB] dark:text-[#60A5FA]"
                        >
                          <Timer className="w-3 h-3" />
                        </span>
                      )}
                      <span>{formatMessageTime(msg.createdAt)}</span>
                      {msg.editedAt && !msg.unsent && (
                        <button
                          type="button"
                          onClick={() => setHistoryMsg(msg)}
                          title={t('editHistory.clickHint')}
                          className="font-sans hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:underline cursor-pointer"
                        >
                          · {t('chat.edited')}
                        </button>
                      )}
                      {isMine && !msg.unsent && (
                        <button
                          type="button"
                          onClick={() => setInfoModalState({ message: msg, tab: 'seen' })}
                          title={
                            msg.pending
                              ? t('cw.sending')
                              : readByOthers.length > 0
                                ? t('chat.seen')
                                : deliveredToOthers.length > 0
                                  ? t('chat.delivered')
                                  : t('chat.sent')
                          }
                          className="inline-flex items-center cursor-pointer hover:opacity-80"
                        >
                          {msg.pending ? (
                            <Clock className="w-3 h-3 text-[#9A9A92]" />
                          ) : readByOthers.length > 0 ? (
                            <CheckCheck className={`w-3.5 h-3.5 ${theme.accentText}`} />
                          ) : deliveredToOthers.length > 0 ? (
                            <CheckCheck className="w-3.5 h-3.5 text-[#9A9A92]" />
                          ) : (
                            <Check className="w-3.5 h-3.5 text-[#9A9A92]" />
                          )}
                        </button>
                      )}
                      {seenHereUids.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setInfoModalState({ message: msg, tab: 'seen' })}
                          className="inline-flex items-center -space-x-1 ml-1 cursor-pointer hover:opacity-80"
                          title={t('cw.seenBy', {
                            names: seenHereUids.map((id) => getDisplayName(id)).join(', '),
                          })}
                        >
                          {seenHereUids.slice(0, 4).map((uid) => {
                            const p = profilesMap[uid];
                            return (
                              <span
                                key={uid}
                                className="inline-flex rounded-full ring-1 ring-[#F7F7F5] dark:ring-[#111110]"
                              >
                                <Avatar
                                  src={p?.avatar}
                                  name={getDisplayName(uid)}
                                  size="2xs"
                                />
                              </span>
                            );
                          })}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {/* Messenger-style Typing Indicator */}
        {typingUsers.length > 0 && (() => {
          const typingNames = typingUsers
            .map((tUser) => getDisplayName(tUser.uid, tUser.displayName))
            .join(', ');
          const typingLabel = t(
            typingUsers.length === 1 ? 'cw.typingIs' : 'cw.typingAre',
            { names: typingNames }
          );
          return (
            <div
              className="flex items-end gap-2 pt-2 animate-chatly-in"
              aria-label={typingLabel}
              title={typingLabel}
            >
              {typingUsers.length === 1 ? (
                <div className="w-7 shrink-0">
                  <Avatar
                    src={profilesMap[typingUsers[0].uid]?.avatar}
                    name={getDisplayName(typingUsers[0].uid, typingUsers[0].displayName)}
                    size="xs"
                  />
                </div>
              ) : (
                <div className="flex items-center -space-x-1.5 shrink-0 min-w-7">
                  {typingUsers.slice(0, 3).map((tUser) => (
                    <span
                      key={tUser.uid}
                      className="inline-flex rounded-full ring-2 ring-[#F7F7F5] dark:ring-[#111110]"
                    >
                      <Avatar
                        src={profilesMap[tUser.uid]?.avatar}
                        name={getDisplayName(tUser.uid, tUser.displayName)}
                        size="2xs"
                      />
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-col items-start min-w-0">
                {isGroup && (
                  <span className="text-[11px] font-medium text-[#6E6E68] dark:text-[#9A9A92] ml-1 mb-0.5 truncate max-w-[220px]">
                    {typingNames}
                  </span>
                )}
                <div className="inline-flex items-center gap-1.5 rounded-[18px] rounded-bl-sm bg-[#EFEFEC] dark:bg-[#232320] border border-[#E4E4E0]/80 dark:border-[#2C2C28] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(20,20,19,0.04)]">
                  <span
                    className="w-[7px] h-[7px] rounded-full bg-[#85847E] dark:bg-[#9A9A92] messenger-typing-dot"
                    style={{ animationDelay: '0ms' }}
                  />
                  <span
                    className="w-[7px] h-[7px] rounded-full bg-[#85847E] dark:bg-[#9A9A92] messenger-typing-dot"
                    style={{ animationDelay: '160ms' }}
                  />
                  <span
                    className="w-[7px] h-[7px] rounded-full bg-[#85847E] dark:bg-[#9A9A92] messenger-typing-dot"
                    style={{ animationDelay: '320ms' }}
                  />
                </div>
              </div>
            </div>
          );
        })()}

        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Floating Scroll-to-latest Button */}
      {showScrollBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          aria-label={t('cw.scrollLatest')}
          className="absolute bottom-24 right-3 sm:bottom-28 sm:right-6 z-30 p-2.5 rounded-full border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-[#141413] dark:text-[#F5F4F0] shadow-lg hover:scale-105 transition-transform cursor-pointer"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}

      {/* Detached Floating Composer Dock */}
      <div className="px-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-1 sm:px-5 sm:pb-4 shrink-0">
        <div className="max-w-[820px] mx-auto rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-2 sm:p-3 shadow-[0_8px_24px_rgba(20,20,19,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.45)]">
        {selectMode ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 py-0.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={exitSelectMode}
                aria-label={t('common.cancel')}
                className="p-1.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
              <span className="text-xs sm:text-sm font-semibold text-[#141413] dark:text-[#F5F4F0] tabular-nums whitespace-nowrap">
                {t('cw.selectedCount', { count: selectedMessages.length })}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (selectedMessages.length === selectableMessages.length) {
                    setSelectedMsgIds(new Set());
                  } else {
                    setSelectedMsgIds(new Set(selectableMessages.map((m) => m.id)));
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10 cursor-pointer whitespace-nowrap"
              >
                <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {selectedMessages.length === selectableMessages.length
                    ? t('cw.clearSelection')
                    : t('cw.selectAll')}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                disabled={selectedCopyable.length === 0 || bulkBusy}
                onClick={handleBulkCopy}
                title={t('chat.copy')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-medium text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] disabled:opacity-40 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('chat.copy')}</span>
              </button>
              <button
                type="button"
                disabled={selectedForwardable.length === 0 || bulkBusy}
                onClick={handleBulkForward}
                title={t('chat.forward')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-medium text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] disabled:opacity-40 cursor-pointer"
              >
                <Forward className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('chat.forward')}</span>
              </button>
              {selectedUnsendable.length > 0 && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() =>
                    setBulkConfirm({ action: 'unsend', count: selectedUnsendable.length })
                  }
                  title={t('cw.unsend')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-rose-500/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {t('cw.unsend')} ({selectedUnsendable.length})
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={selectedMessages.length === 0 || bulkBusy}
                onClick={() =>
                  setBulkConfirm({ action: 'delete', count: selectedMessages.length })
                }
                title={t('cw.deleteForMe')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('cw.deleteForMe')}</span>
              </button>
            </div>
          </div>
        ) : isBlocked ? (
          <div className="flex items-center justify-between gap-4 rounded-xl bg-[#EFEFEC] dark:bg-[#232320] px-4 py-3 text-xs text-[#6E6E68] dark:text-[#D5D4CE]">
            <span>{t('chat.blockedBanner')}</span>
            <button
              type="button"
              onClick={onUnblockPartner}
              className="font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline shrink-0 cursor-pointer"
            >
              {t('chat.unblock')}
            </button>
          </div>
        ) : isMessageRestricted && partner ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#EFEFEC] dark:bg-[#232320] px-4 py-3 text-xs text-[#6E6E68] dark:text-[#D5D4CE]">
            <div className="flex items-center gap-2 min-w-0">
              <Lock className="w-4 h-4 text-[#85847E] dark:text-[#9A9A92] shrink-0" />
              <span>{t('friends.messageFriendsOnly', { name: partner.displayName })}</span>
            </div>
            {msgPerm.reason === 'friends_only' && friendRelation.status === 'incoming' ? (
              <button
                type="button"
                disabled={friendActionBusy}
                onClick={handleQuickAcceptFriend}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Check className="w-3.5 h-3.5" />
                {t('friends.accept')}
              </button>
            ) : msgPerm.reason === 'friends_only' && friendRelation.status === 'outgoing' ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#181816] border border-[#DFDFDA] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] font-medium shrink-0">
                <Clock className="w-3.5 h-3.5" />
                {t('friends.pendingBadge')}
              </span>
            ) : msgPerm.reason === 'friends_only' && friendReqPerm.allowed ? (
              <button
                type="button"
                disabled={friendActionBusy}
                onClick={handleQuickAddFriend}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shrink-0 cursor-pointer disabled:opacity-60"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {t('friends.addFriend')}
              </button>
            ) : null}
          </div>
        ) : isRecordingVoice ? (
          <VoiceRecorderBar
            onSendVoice={handleSendVoiceNote}
            onCancel={() => setIsRecordingVoice(false)}
            onError={(msg) => showToast(t('cw.voiceError'), 'error', msg)}
          />
        ) : (
          <div className="space-y-2.5 relative">
            {/* Scheduled Messages Pending Banner */}
            {scheduledMessages.length > 0 && onScheduleMessage && (
              <button
                type="button"
                onClick={() => setShowScheduleModal(true)}
                className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#2563EB]/8 border border-[#2563EB]/20 text-xs text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/12 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-medium truncate">
                  <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('schedule.pendingBanner', { count: scheduledMessages.length })}</span>
                </span>
                <span className="text-[11px] font-semibold shrink-0">{t('schedule.queueTitle')}</span>
              </button>
            )}

            {/* Reply or Edit Banner */}
            {(replyTo || editingMsg) && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#F7F7F5] dark:bg-[#0C0C0B] border border-[#E4E4E0] dark:border-[#282825] text-xs">
                <div className="min-w-0">
                  <p className={`font-semibold ${theme.accentText}`}>
                    {editingMsg
                      ? t('chat.editing')
                      : t('chat.replyingTo', { name: replyTo?.senderName || '' })}
                  </p>
                  <p className="text-[#6E6E68] dark:text-[#9A9A92] truncate">
                    {editingMsg ? editingMsg.content : replyTo?.content}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    if (editingMsg) setDraft('');
                  }}
                  className="p-1 text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Pending Upload Previews */}
            {pendingUploads.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {pendingUploads.map((item) => {
                  const canPreviewText = isPreviewableTextFile(item.file.name, item.file.type);
                  const canPreviewPdf =
                    item.file.type.toLowerCase() === 'application/pdf' ||
                    item.file.name.toLowerCase().endsWith('.pdf');
                  const canPreview = canPreviewText || canPreviewPdf;
                  const isCodeFile = canPreviewText && isSyntaxHighlightable(item.file.name);
                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        if (canPreview) setPreviewPendingFile(item.file);
                      }}
                      title={canPreview ? t('preview.clickToPreview') : undefined}
                      className={`relative flex items-center gap-2 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-2 pr-8 max-w-[220px] ${
                        canPreview ? 'cursor-pointer hover:bg-[#EFEFEC] dark:hover:bg-[#191917] transition-colors' : ''
                      }`}
                    >
                      {item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                        />
                      ) : isCodeFile ? (
                        <FileCode2 className="w-8 h-8 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                      ) : (
                        <FileText className="w-8 h-8 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                          {item.file.name}
                        </p>
                        {item.error ? (
                          <p className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400 truncate">
                            {item.error}
                          </p>
                        ) : (
                          <div className="mt-1 h-1.5 w-full rounded-full bg-[#E4E4E0] dark:bg-[#282825] overflow-hidden">
                            <div
                              className="h-full transition-all bg-[#2563EB] dark:bg-[#3B82F6]"
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          cancelUpload(item);
                        }}
                        aria-label={t('cw.cancelUpload')}
                        className="absolute right-1.5 top-1.5 p-1 text-[#9A9A92] hover:text-rose-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                {allPendingVisual && (
                  <button
                    type="button"
                    onClick={() => setSendAsViewOnce((v) => !v)}
                    title={t('viewOnce.toggleHint')}
                    className={`self-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer ${
                      sendAsViewOnce
                        ? 'border-[#2563EB] bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA]'
                        : 'border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center font-mono text-[9px] font-bold ${
                        sendAsViewOnce ? 'border-[#2563EB] dark:border-[#60A5FA]' : 'border-current'
                      }`}
                    >
                      1
                    </span>
                    <Eye className="w-3.5 h-3.5" />
                    <span>{t('viewOnce.toggle')}</span>
                  </button>
                )}
              </div>
            )}

            {/* Emoji Picker Popover */}
            {showEmojiPicker && (
              <div ref={emojiContainerRef} className="absolute bottom-full mb-2 left-0 max-w-full z-40">
                <EmojiPickerPopover
                  onSelect={(emoji) => setDraft((prev) => prev + emoji)}
                  onSelectSticker={(stickerId) => void handleSendSticker(stickerId)}
                  onClose={() => setShowEmojiPicker(false)}
                />
              </div>
            )}

            {/* Group @mention Autocomplete Popover */}
            {mentionSuggestions.length > 0 && (
              <div
                role="listbox"
                aria-label={t('cw.mentionMembers')}
                className="absolute bottom-full mb-2 left-0 right-0 sm:right-auto sm:w-80 z-40 rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-xl p-1.5 animate-chatly-in"
              >
                <p className="px-2.5 py-1 text-[11px] font-medium text-[#85847E] dark:text-[#9A9A92]">
                  {t('cw.mentionTitle')}
                </p>
                <div className="space-y-0.5 max-h-56 overflow-y-auto">
                  {mentionSuggestions.map((item, idx) => (
                    <button
                      key={item.uid}
                      type="button"
                      role="option"
                      aria-selected={idx === mentionActiveIdx}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        insertMentionSuggestion(item.username);
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                        idx === mentionActiveIdx
                          ? 'bg-[#EFEFEC] dark:bg-[#232320]'
                          : 'hover:bg-[#F7F7F5] dark:hover:bg-[#1F1F1D]'
                      }`}
                    >
                      <Avatar src={item.avatar} name={item.displayName} size="xs" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                          {item.displayName}
                        </p>
                        <p className="text-[11px] font-mono text-[#6E6E68] dark:text-[#9A9A92] truncate">
                          @{item.username}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Reply /shortcut Autocomplete Popup */}
            {quickReplyMatches.length > 0 && (
              <div className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-lg overflow-hidden animate-chatly-in">
                <div className="px-3 py-1.5 border-b border-[#EFEFEC] dark:border-[#242421] flex items-center justify-between text-[10.5px] font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                  <span className="inline-flex items-center gap-1">
                    <Zap className="w-3 h-3 text-[#2563EB] dark:text-[#60A5FA]" />
                    {t('qr.title')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowQuickRepliesModal(true)}
                    className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    <Settings className="w-3 h-3" />
                    {t('qr.manage')}
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto p-1">
                  {quickReplyMatches.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setDraft(item.text);
                        requestAnimationFrame(() => composerTextareaRef.current?.focus());
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        idx === qrActiveIdx
                          ? 'bg-[#2563EB]/10 dark:bg-[#60A5FA]/15'
                          : 'hover:bg-[#F4F4F1] dark:hover:bg-[#232320]'
                      }`}
                    >
                      <span className="font-mono text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] shrink-0">
                        /{item.shortcut}
                      </span>
                      <span className="text-xs text-[#141413] dark:text-[#F5F4F0] truncate">
                        {item.text}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept={`.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.7z,${CODE_TEXT_ACCEPT_EXTENSIONS}`}
              multiple
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Mobile Quick-Action Tray */}
            {showMobileActions && (
              <div className="sm:hidden grid grid-cols-4 gap-1.5 pb-1 border-b border-[#EFEFEC] dark:border-[#242421] animate-chatly-in">
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    imageInputRef.current?.click();
                  }}
                  className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <ImageIcon className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{t('cw.photoLabel')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <Paperclip className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{t('cw.fileLabel')}</span>
                </button>
                {canCaptureScreen && (
                  <button
                    type="button"
                    disabled={capturingScreen}
                    onClick={() => {
                      setShowMobileActions(false);
                      void handleCaptureScreen();
                    }}
                    className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer disabled:opacity-50"
                  >
                    <Scissors className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{t('screenshot.btnLabel')}</span>
                  </button>
                )}
                {isGroup && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileActions(false);
                      onOpenPollModal();
                    }}
                    className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                  >
                    <BarChart3 className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{t('cw.pollLabel')}</span>
                  </button>
                )}
                {onScheduleMessage && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileActions(false);
                      setShowScheduleModal(true);
                    }}
                    className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                  >
                    <CalendarClock className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{t('schedule.btnLabel')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    setShowReminderModal(true);
                  }}
                  className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <BellRing className="w-4.5 h-4.5 text-amber-600 dark:text-amber-400" />
                  <span>{t('reminder.btnLabel')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    setShowContactModal(true);
                  }}
                  className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <Contact className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{t('contactCard.btnLabel')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    setIsRecordingVoice(true);
                  }}
                  className="flex flex-col items-center gap-1 py-2 px-1 rounded-xl text-[11px] font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <Mic className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{t('cw.voiceLabel')}</span>
                </button>
              </div>
            )}

            <div className="flex items-end gap-1.5 sm:gap-2 min-w-0">
              <div className="flex items-center gap-0.5 pb-0.5 shrink-0">
                {/* Mobile '+' expander button */}
                <button
                  type="button"
                  onClick={() => {
                    setShowEmojiPicker(false);
                    setShowMobileActions((prev) => !prev);
                  }}
                  title={t('cw.moreActions')}
                  aria-label={t('cw.moreActions')}
                  className={`sm:hidden w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                    showMobileActions
                      ? 'bg-[#2563EB]/12 text-[#2563EB] dark:bg-[#60A5FA]/15 dark:text-[#60A5FA] rotate-45'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                  }`}
                >
                  <Plus className="w-5 h-5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileActions(false);
                    setShowEmojiPicker((prev) => !prev);
                  }}
                  title={t('chat.emoji')}
                  aria-label={t('chat.emoji')}
                  className="w-9 h-9 sm:w-auto sm:h-auto sm:p-2 rounded-xl flex items-center justify-center text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                >
                  <Smile className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  title={t('cw.uploadMedia')}
                  aria-label={t('cw.uploadMedia')}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-5 h-5" />
                </button>
                {canCaptureScreen && (
                  <button
                    type="button"
                    disabled={capturingScreen}
                    onClick={handleCaptureScreen}
                    title={t('screenshot.btnTitle')}
                    aria-label={t('screenshot.btnTitle')}
                    className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Scissors className="w-5 h-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title={t('cw.attachDoc')}
                  aria-label={t('cw.attachDoc')}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                >
                  <Paperclip className="w-5 h-5" />
                </button>
                {isGroup && (
                  <button
                    type="button"
                    onClick={onOpenPollModal}
                    title={t('chat.createPoll')}
                    aria-label={t('chat.createPoll')}
                    className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                  >
                    <BarChart3 className="w-5 h-5" />
                  </button>
                )}
                {onScheduleMessage && (
                  <button
                    type="button"
                    onClick={() => setShowScheduleModal(true)}
                    title={t('schedule.title')}
                    aria-label={t('schedule.title')}
                    className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                  >
                    <CalendarClock className="w-5 h-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowReminderModal(true)}
                  title={t('reminder.btnTitle')}
                  aria-label={t('reminder.btnTitle')}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-amber-600 dark:hover:text-amber-400 hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                >
                  <BellRing className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowContactModal(true)}
                  title={t('contactCard.btnTitle')}
                  aria-label={t('contactCard.btnTitle')}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                >
                  <Contact className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsRecordingVoice(true)}
                  title={t('chat.recordVoice')}
                  aria-label={t('chat.recordVoice')}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#2563EB] dark:hover:text-[#60A5FA] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
                >
                  <Mic className="w-5 h-5" />
                </button>
              </div>

              <textarea
                ref={composerTextareaRef}
                rows={1}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value, e.target.selectionStart)}
                onClick={(e) =>
                  updateMentionFromCursor(e.currentTarget.value, e.currentTarget.selectionStart)
                }
                onKeyDown={handleComposerKeyDown}
                onPaste={handleComposerPaste}
                placeholder={t('chat.typePlaceholder')}
                className="flex-1 min-w-0 max-h-32 min-h-[40px] resize-none overflow-hidden rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 sm:px-4 py-2 text-sm leading-6 text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] placeholder:whitespace-nowrap focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA] transition-colors"
              />

              {hasDraftOrFiles ? (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={sending}
                  aria-label={t('chat.send')}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center text-white transition-transform active:scale-95 disabled:opacity-60 shrink-0 cursor-pointer ${theme.bubbleBg}`}
                >
                  {sending ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Send className="w-5 h-5" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleQuickEmoji}
                  title={t('cw.sendEmoji', { emoji: quickEmoji })}
                  aria-label={t('cw.sendEmoji', { emoji: quickEmoji })}
                  className="w-10 h-10 rounded-xl hover:bg-[#EFEFEC] dark:hover:bg-[#232320] flex items-center justify-center text-xl transition-transform active:scale-90 shrink-0 cursor-pointer"
                >
                  {quickEmoji}
                </button>
              )}
            </div>
          </div>
        )}
        </div>
      </div>

      <ConfirmModal
        open={confirmLeaveOpen}
        title={t('details.leaveTitle')}
        description={t('det.leaveConfirmDesc')}
        confirmLabel={t('details.leaveGroup')}
        danger
        loading={leavingGroup}
        onConfirm={async () => {
          setLeavingGroup(true);
          try {
            await leaveGroup(conversation.id, currentUser.uid, currentUser.displayName);
            setConfirmLeaveOpen(false);
            showToast(t('det.leftGroup'), 'info');
            if (onLeftGroup) {
              onLeftGroup();
            } else {
              onBackMobile();
            }
          } catch (err: unknown) {
            showToast(t('det.leaveGroupFailed'), 'error', (err as Error).message);
          } finally {
            setLeavingGroup(false);
          }
        }}
        onCancel={() => setConfirmLeaveOpen(false)}
      />

      <GroupOwnershipModal
        open={ownerLeaveModalOpen}
        mode="leave"
        conversation={conversation}
        currentUid={currentUser.uid}
        currentDisplayName={currentUser.displayName}
        profilesMap={profilesMap}
        onSuccess={() => {
          setOwnerLeaveModalOpen(false);
          if (onLeftGroup) {
            onLeftGroup();
          } else {
            onBackMobile();
          }
        }}
        onClose={() => setOwnerLeaveModalOpen(false)}
      />

      {previewPendingFile &&
      (previewPendingFile.type.toLowerCase() === 'application/pdf' ||
        previewPendingFile.name.toLowerCase().endsWith('.pdf')) ? (
        <PdfPreviewModal
          open
          fileName={previewPendingFile.name}
          fileSize={previewPendingFile.size}
          file={previewPendingFile}
          onClose={() => setPreviewPendingFile(null)}
        />
      ) : (
        <TextFilePreviewModal
          open={Boolean(previewPendingFile)}
          fileName={previewPendingFile?.name || ''}
          fileSize={previewPendingFile?.size || 0}
          mimeType={previewPendingFile?.type}
          file={previewPendingFile || undefined}
          onClose={() => setPreviewPendingFile(null)}
        />
      )}

      <EditHistoryModal message={historyMsg} onClose={() => setHistoryMsg(null)} />

      {infoModalState && (
        <MessageInfoModal
          message={infoModalState.message}
          initialTab={infoModalState.tab}
          participants={conversation.participants}
          currentUser={currentUser}
          profilesMap={profilesMap}
          nicknames={conversation.nicknames}
          onClose={() => setInfoModalState(null)}
        />
      )}

      {onScheduleMessage && onSendScheduledNow && onCancelScheduled && (
        <ScheduleMessageModal
          open={showScheduleModal}
          initialContent={draft}
          pendingItems={scheduledMessages}
          onSchedule={async (content, sendAtMs) => {
            await onScheduleMessage(content, sendAtMs);
            if (draft.trim() === content.trim()) setDraft('');
          }}
          onSendNow={onSendScheduledNow}
          onCancelScheduled={onCancelScheduled}
          onClose={() => setShowScheduleModal(false)}
        />
      )}

      <ShareContactModal
        open={showContactModal}
        currentUser={currentUser}
        friends={friends}
        excludedUids={
          !isGroup
            ? [
                partner?.uid ||
                  conversation.participants.find((id) => id !== currentUser.uid) ||
                  '',
              ].filter(Boolean)
            : []
        }
        onSendCard={handleSendContactCard}
        onClose={() => setShowContactModal(false)}
      />

      <CreateReminderModal
        open={showReminderModal}
        onCreate={handleCreateReminder}
        onClose={() => setShowReminderModal(false)}
      />

      <ScreenCaptureCropModal
        capture={capturedScreen}
        onConfirmFile={(file) => {
          handleFilesSelected([file]);
          setCapturedScreen(null);
        }}
        onSaveToMyDoc={(file) => void handleSaveScreenshotToMyDoc(file)}
        onRetake={handleCaptureScreen}
        onClose={() => setCapturedScreen(null)}
      />

      <QuickRepliesModal
        open={showQuickRepliesModal}
        uid={currentUser.uid}
        onClose={() => setShowQuickRepliesModal(false)}
      />

      <MessageActionMenu
        target={actionMenuTarget}
        onClose={() => setActionMenuTarget(null)}
        onReact={(msg, emoji) => {
          void toggleMessageReaction({
            conversationId: conversation.id,
            messageId: msg.id,
            emoji,
            uid: currentUser.uid,
            currentReactions: msg.reactions,
          });
        }}
        onReply={(msg) => {
          const senderLabel =
            msg.senderId === currentUser.uid
              ? currentUser.displayName
              : conversation.nicknames?.[msg.senderId] ||
                profilesMap[msg.senderId]?.displayName ||
                msg.senderName ||
                t('cw.member');
          setReplyTo({
            messageId: msg.id,
            senderId: msg.senderId,
            senderName: senderLabel,
            content:
              getSpecialMessagePreview(msg.content, language) ||
              msg.content ||
              `[${t('cw.attachment')}]`,
            type: msg.type,
          });
          requestAnimationFrame(() => composerTextareaRef.current?.focus());
        }}
        onCopy={(msg) => {
          navigator.clipboard?.writeText(msg.content).catch(() => {});
          showToast(t('chat.msgCopied'), 'info');
        }}
        onSaveToMyDoc={(msg) => void handleSaveMsgToMyDoc(msg)}
        onForward={(msg) => onForwardMessage(msg)}
        onPin={(msg) => {
          const preview =
            getSpecialMessagePreview(msg.content, language) ||
            msg.content ||
            t('cw.attachment');
          void pinConversationMessage(conversation.id, msg.id, preview);
        }}
        onEdit={(msg) => {
          setEditingMsg(msg);
          setDraft(msg.content);
          requestAnimationFrame(() => composerTextareaRef.current?.focus());
        }}
        onInfo={(msg) => setInfoModalState({ message: msg, tab: 'seen' })}
        onSelectMultiple={(msg) => {
          setSelectMode(true);
          setSelectedMsgIds(new Set([msg.id]));
        }}
        onUnsend={(msg) => {
          const isLatest = nonDeletedMessages[nonDeletedMessages.length - 1]?.id === msg.id;
          unsendMessage(conversation.id, msg.id, isLatest).catch((e) =>
            showToast(t('common.error'), 'error', e?.message)
          );
        }}
        onDeleteForMe={(msg) => {
          deleteMessageForMe(conversation.id, msg.id, currentUser.uid).catch((e) =>
            showToast(t('common.error'), 'error', e?.message)
          );
        }}
      />

      <ConfirmModal
        open={Boolean(bulkConfirm)}
        title={
          bulkConfirm?.action === 'unsend'
            ? t('cw.bulkUnsendTitle', { count: bulkConfirm.count })
            : t('cw.bulkDeleteTitle', { count: bulkConfirm?.count || 0 })
        }
        description={
          bulkConfirm?.action === 'unsend'
            ? t('cw.bulkUnsendDesc')
            : t('cw.bulkDeleteDesc')
        }
        confirmLabel={
          bulkConfirm?.action === 'unsend' ? t('cw.unsend') : t('cw.deleteForMe')
        }
        cancelLabel={t('common.cancel')}
        danger
        loading={bulkBusy}
        onConfirm={() => void handleBulkConfirmExecute()}
        onCancel={() => {
          if (!bulkBusy) setBulkConfirm(null);
        }}
      />

      {viewOnceViewerMsg &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setViewOnceViewerMsg(null)}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed inset-0 z-[150] flex flex-col items-center justify-center bg-black/92 p-4 select-none"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-4xl flex items-center justify-between gap-3 mb-3 px-2">
              <div className="flex items-center gap-2 text-white/90 text-xs">
                <span className="w-5 h-5 rounded-full border border-white/60 flex items-center justify-center font-mono text-[10px] font-bold">
                  1
                </span>
                <span>{t('viewOnce.modalNotice')}</span>
              </div>
              <button
                type="button"
                onClick={() => setViewOnceViewerMsg(null)}
                aria-label={t('common.cancel')}
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex flex-col items-center gap-3 max-h-[82vh] max-w-full overflow-auto"
            >
              {(viewOnceViewerMsg.attachments || []).map((att, idx) =>
                att.kind === 'video' ? (
                  <StoredVideo
                    key={`${att.storagePath}-${idx}`}
                    url={att.url}
                    controls
                    controlsList="nodownload"
                    className="max-h-[78vh] max-w-full rounded-xl bg-black"
                  />
                ) : (
                  <StoredImage
                    key={`${att.storagePath}-${idx}`}
                    url={att.url}
                    alt={att.name}
                    draggable={false}
                    className="max-h-[78vh] max-w-full object-contain rounded-xl"
                  />
                )
              )}
              {viewOnceViewerMsg.content && (
                <p className="text-sm text-white/90 text-center max-w-lg px-4">
                  {viewOnceViewerMsg.content}
                </p>
              )}
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
