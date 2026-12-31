import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Bell,
  BellOff,
  Search,
  Ban,
  Trash2,
  UserPlus,
  Shield,
  LogOut,
  Camera,
  Check,
  UserMinus,
  Palette,
  Edit3,
  Link2,
  Play,
  Crown,
  RotateCcw,
  Copy,
  RefreshCw,
  UserCheck,
  Clock,
  Lock,
  Flag,
  QrCode,
  Eye,
  EyeOff,
  Download,
} from 'lucide-react';
import { Avatar } from '../common/Avatar';
import { AvatarCropModal, type AvatarOutputSize } from '../common/AvatarCropModal';
import { ConfirmModal } from '../common/ConfirmModal';
import { QrShareModal } from '../common/QrShareModal';
import { StoredFileButton, StoredImage, StoredVideo } from '../common/StoredMedia';
import { GroupOwnershipModal } from './GroupOwnershipModal';
import { ReportUserModal } from './ReportUserModal';
import {
  ALLOWED_IMAGE_TYPES,
  CHAT_THEMES,
  extractUrls,
  LIMITS,
} from '../../utils/validation';
import {
  addGroupMember,
  banGroupMember,
  createOrRotateGroupInvite,
  deleteConversation,
  kickGroupMember,
  leaveGroup,
  revokeGroupInvite,
  setGroupAdminRole,
  toggleMuteConversation,
  unbanGroupMember,
  updateConversationCustomization,
  updateConversationDisappearingTimer,
  updateGroupDetails,
} from '../../services/conversations/conversationService';
import { uploadGroupAvatar } from '../../services/storage/storageService';
import {
  blockUser,
  getUserPublicProfile,
  searchUsers,
  unblockUser,
} from '../../services/users/userService';
import type {
  ChatMessage,
  ChatThemeId,
  Conversation,
  ConversationMember,
  DisappearingDurationSec,
  UserPublicProfile,
} from '../../types/chatly';
import {
  acceptFriendRequest,
  cancelFriendRequest,
  evaluateInteractionPermission,
  getFriendRelationStatus,
  removeFriend,
  sendFriendRequest,
} from '../../services/friends/friendService';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';

interface ChatDetailsPanelProps {
  conversation: Conversation;
  currentUser: UserPublicProfile;
  partner: UserPublicProfile | null;
  profilesMap: Record<string, UserPublicProfile>;
  members: ConversationMember[];
  messages: ChatMessage[];
  isBlocked: boolean;
  isHidden?: boolean;
  isPlatformAdmin?: boolean;
  onToggleSearchInChat: () => void;
  onToggleHide?: (hidden: boolean) => void;
  onOpenLightbox: (url: string, title?: string, kind?: 'image' | 'video') => void;
  onDeleted: () => void;
  onClose: () => void;
}

const QUICK_EMOJI_CHOICES = ['👍', '❤️', '😂', '🔥', '🎉', '🚀'];

export function ChatDetailsPanel({
  conversation,
  currentUser,
  partner,
  profilesMap,
  members,
  messages,
  isBlocked,
  isHidden = false,
  isPlatformAdmin = false,
  onToggleSearchInChat,
  onToggleHide,
  onOpenLightbox,
  onDeleted,
  onClose,
}: ChatDetailsPanelProps) {
  const { showToast } = useToast();
  const { t } = useLanguage();
  const { friends, friendIds, friendRequests } = useAuth();
  const groupAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [confirmUnfriendOpen, setConfirmUnfriendOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<UserPublicProfile | null>(null);

  const [editingGroupName, setEditingGroupName] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState(conversation.groupName || '');
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [searchResults, setSearchResults] = useState<UserPublicProfile[]>([]);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [editingNickUid, setEditingNickUid] = useState<string | null>(null);
  const [nickDraft, setNickDraft] = useState('');
  const [sharedTab, setSharedTab] = useState<'media' | 'files' | 'links'>('media');
  const [sharedSenderFilter, setSharedSenderFilter] = useState<string>('all');
  const [pendingGroupAvatarFile, setPendingGroupAvatarFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [ownershipModalState, setOwnershipModalState] = useState<{
    open: boolean;
    mode: 'transfer' | 'leave';
    initialUid?: string;
  }>({ open: false, mode: 'transfer' });
  const [kickBanTarget, setKickBanTarget] = useState<{
    uid: string;
    name: string;
    action: 'kick' | 'ban';
  } | null>(null);
  const [bannedProfiles, setBannedProfiles] = useState<Record<string, UserPublicProfile>>({});
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteQrOpen, setInviteQrOpen] = useState(false);

  const isGroup = conversation.type === 'group';
  const isGroupOwner = isGroup && conversation.createdBy === currentUser.uid;
  const isGroupAdmin = isGroup && conversation.adminIds.includes(currentUser.uid);
  const canManageGroup = isGroup && (isGroupOwner || isGroupAdmin);
  const canDeleteGroup = isGroup && (isGroupOwner || isPlatformAdmin);
  const bannedMemberIds = conversation.bannedMemberIds || [];

  const partnerFriendRelation = useMemo(() => {
    if (isGroup || !partner) return { status: 'none' as const, request: null };
    return getFriendRelationStatus({
      targetUid: partner.uid,
      currentUid: currentUser.uid,
      friendIds,
      friendRequests,
    });
  }, [isGroup, partner, currentUser.uid, friendIds, friendRequests]);

  const partnerFriendReqPerm = useMemo(() => {
    if (isGroup || !partner) return { allowed: true as const };
    return evaluateInteractionPermission({
      action: 'friend_request',
      targetProfile: partner,
      isFriend: partnerFriendRelation.status === 'friends',
      isBlockedByMe: isBlocked,
    });
  }, [isGroup, partner, partnerFriendRelation.status, isBlocked]);

  useEffect(() => {
    if (!canManageGroup || bannedMemberIds.length === 0) return;
    const missing = bannedMemberIds.filter(
      (uid) => !profilesMap[uid] && !bannedProfiles[uid]
    );
    if (missing.length === 0) return;
    let active = true;
    Promise.all(missing.map((uid) => getUserPublicProfile(uid).catch(() => null))).then((docs) => {
      if (!active) return;
      setBannedProfiles((prev) => {
        const next = { ...prev };
        for (const doc of docs) {
          if (doc) next[doc.uid] = doc;
        }
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [canManageGroup, bannedMemberIds, profilesMap, bannedProfiles]);

  const sortedParticipants = useMemo(() => {
    return [...conversation.participants].sort((a, b) => {
      if (a === conversation.createdBy) return -1;
      if (b === conversation.createdBy) return 1;
      const aAdmin = conversation.adminIds.includes(a) ? 0 : 1;
      const bAdmin = conversation.adminIds.includes(b) ? 0 : 1;
      return aAdmin - bAdmin;
    });
  }, [conversation.participants, conversation.createdBy, conversation.adminIds]);
  const myMemberDoc = members.find((m) => m.uid === currentUser.uid);
  const isMuted = Boolean(myMemberDoc?.muted);
  const activeThemeId: ChatThemeId = conversation.themeId || 'signal';
  const activeQuickEmoji = conversation.quickEmoji || '👍';

  const filteredVaultMessages = useMemo(() => {
    const nowMs = Date.now();
    return messages.filter((m) => {
      if (m.unsent) return false;
      if (m.expiresAt?.toMillis?.() && m.expiresAt.toMillis() <= nowMs) return false;
      if (sharedSenderFilter !== 'all' && m.senderId !== sharedSenderFilter) return false;
      return true;
    });
  }, [messages, sharedSenderFilter]);

  const sharedMedia = useMemo(
    () =>
      filteredVaultMessages.flatMap((m) =>
        (m.attachments || []).filter((a) => a.kind === 'image' || a.kind === 'video')
      ),
    [filteredVaultMessages]
  );

  const sharedFiles = useMemo(
    () =>
      filteredVaultMessages.flatMap((m) =>
        (m.attachments || []).filter((a) => a.kind === 'file' || a.kind === 'audio')
      ),
    [filteredVaultMessages]
  );

  const sharedLinks = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{ url: string; domain: string; senderId: string }> = [];
    for (const m of filteredVaultMessages) {
      if (!m.content) continue;
      for (const u of extractUrls(m.content)) {
        if (seen.has(u)) continue;
        seen.add(u);
        let domain = u;
        try {
          domain = new URL(u).hostname.replace(/^www\./, '');
        } catch {
          // keep raw
        }
        items.push({ url: u, domain, senderId: m.senderId });
      }
    }
    return items;
  }, [filteredVaultMessages]);

  const handleGroupAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && !ALLOWED_IMAGE_TYPES.includes(file.type)) {
      showToast(t('det.invalidImage'), 'error', t('det.invalidImageDesc'));
      return;
    }
    if (file.size > LIMITS.MAX_IMAGE_BYTES) {
      showToast(t('det.fileTooLarge'), 'error', t('det.fileTooLargeDesc'));
      return;
    }
    setPendingGroupAvatarFile(file);
  };

  const handleConfirmGroupAvatar = async (croppedFile: File, outputSize: AvatarOutputSize) => {
    try {
      setBusy(true);
      const url = await uploadGroupAvatar(conversation.id, croppedFile, outputSize);
      await updateGroupDetails({ conversationId: conversation.id, groupAvatar: url });
      setPendingGroupAvatarFile(null);
      showToast(t('details.groupPhotoUpdated'), 'success', t('det.savedAtSize', { size: outputSize }));
    } catch (err: unknown) {
      showToast(t('chat.uploadFailed'), 'error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGroupName = async () => {
    if (!groupNameDraft.trim()) return;
    try {
      await updateGroupDetails({
        conversationId: conversation.id,
        groupName: groupNameDraft.trim(),
      });
      setEditingGroupName(false);
      showToast(t('details.groupRenamed'), 'success');
    } catch (err: unknown) {
      showToast(t('det.updateFailed'), 'error', (err as Error).message);
    }
  };

  const handleSaveNickname = async (uid: string) => {
    const nextNicks = { ...(conversation.nicknames || {}) };
    const clean = nickDraft.trim().slice(0, 40);
    if (clean) {
      nextNicks[uid] = clean;
    } else {
      delete nextNicks[uid];
    }
    try {
      await updateConversationCustomization({
        conversationId: conversation.id,
        nicknames: nextNicks,
      });
      setEditingNickUid(null);
      showToast(clean ? t('details.nicknameUpdated') : t('det.nicknameCleared'), 'success');
    } catch (err: unknown) {
      showToast(t('det.nicknameFailed'), 'error', (err as Error).message);
    }
  };

  const handleSearchAddMembers = async (term: string) => {
    setMemberSearch(term);
    if (!term.trim()) {
      setSearchResults([]);
      return;
    }
    try {
      const found = await searchUsers(term, currentUser.uid);
      setSearchResults(
        found.filter(
          (u) =>
            !conversation.participants.includes(u.uid) &&
            !bannedMemberIds.includes(u.uid)
        )
      );
    } catch {
      setSearchResults([]);
    }
  };

  const handleCopyOrCreateInviteLink = async () => {
    setInviteBusy(true);
    try {
      let code = conversation.inviteCode;
      if (!code) {
        code = await createOrRotateGroupInvite({
          conversationId: conversation.id,
          actorUid: currentUser.uid,
          groupName: conversation.groupName || t('chat.groupChat'),
          groupAvatar: conversation.groupAvatar,
          memberCount: conversation.participants.length,
        });
      }
      const url = `${window.location.origin}/join/${code}`;
      await navigator.clipboard.writeText(url).catch(() => {});
      setInviteCopied(true);
      showToast(t('det.inviteCopied'), 'success');
      window.setTimeout(() => setInviteCopied(false), 1800);
    } catch (err: unknown) {
      showToast(t('det.actionFailed'), 'error', (err as Error).message);
    } finally {
      setInviteBusy(false);
    }
  };

  const availableFriendsToAdd = useMemo(() => {
    const q = memberSearch.trim().toLowerCase().replace(/^@+/, '');
    return friends.filter((f) => {
      if (conversation.participants.includes(f.uid) || bannedMemberIds.includes(f.uid)) {
        return false;
      }
      if (!q) return true;
      return (
        (f.displayName || '').toLowerCase().includes(q) ||
        (f.username || '').toLowerCase().includes(q)
      );
    });
  }, [friends, memberSearch, conversation.participants, bannedMemberIds]);

  const nonFriendSearchResults = useMemo(() => {
    if (!memberSearch.trim()) return [];
    return searchResults.filter((u) => !friendIds.has(u.uid));
  }, [searchResults, friendIds, memberSearch]);

  const handleToggleMute = async () => {
    try {
      await toggleMuteConversation(conversation.id, currentUser.uid, !isMuted);
      showToast(!isMuted ? t('details.mutedToast') : t('details.unmutedToast'), 'info');
    } catch (err: unknown) {
      showToast(t('det.muteFailed'), 'error', (err as Error).message);
    }
  };

  const handleToggleBlock = async () => {
    if (!partner) return;
    try {
      if (isBlocked) {
        await unblockUser(currentUser.uid, partner.uid);
        showToast(t('det.unblockedUser', { name: partner.displayName }), 'info');
      } else {
        await blockUser(currentUser.uid, partner);
        showToast(t('det.blockedUser', { name: partner.displayName }), 'info');
      }
    } catch (err: unknown) {
      showToast(t('det.actionFailed'), 'error', (err as Error).message);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await deleteConversation(conversation.id);
      setConfirmDeleteOpen(false);
      showToast(isGroup ? t('det.groupDeleted') : t('det.convDeleted'), 'info');
      onDeleted();
    } catch (err: unknown) {
      showToast(t('det.deleteConvFailed'), 'error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveGroup = async () => {
    setBusy(true);
    try {
      await leaveGroup(conversation.id, currentUser.uid, currentUser.displayName);
      setConfirmLeaveOpen(false);
      showToast(t('det.leftGroup'), 'info');
      onDeleted();
    } catch (err: unknown) {
      showToast(t('det.leaveGroupFailed'), 'error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmKickBan = async () => {
    if (!kickBanTarget) return;
    setBusy(true);
    try {
      if (kickBanTarget.action === 'ban') {
        await banGroupMember({
          conversationId: conversation.id,
          actorUid: currentUser.uid,
          actorName: currentUser.displayName,
          targetUid: kickBanTarget.uid,
          targetName: kickBanTarget.name,
        });
        showToast(t('det.memberBanned', { name: kickBanTarget.name }), 'info');
      } else {
        await kickGroupMember({
          conversationId: conversation.id,
          actorUid: currentUser.uid,
          actorName: currentUser.displayName,
          targetUid: kickBanTarget.uid,
          targetName: kickBanTarget.name,
        });
        showToast(t('det.memberRemoved'), 'info');
      }
      setKickBanTarget(null);
    } catch (err: unknown) {
      showToast(t('det.actionFailed'), 'error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const displayTitle = isGroup
    ? conversation.groupName || t('chat.groupChat')
    : (partner && conversation.nicknames?.[partner.uid]) || partner?.displayName || t('privacy.userFallback');

  return (
    <aside className="w-full lg:w-[308px] xl:w-[324px] shrink-0 h-full bg-[#FFFFFF] dark:bg-[#141413] flex flex-col overflow-y-auto pb-[env(safe-area-inset-bottom)]">
      <div className="px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:py-3 border-b border-[#EFEFEC] dark:border-[#232320] flex items-center justify-between shrink-0">
        <h2 className="font-display text-sm font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
          {t('det.inspector')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('det.closePanel')}
          className="p-1.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Identity */}
      <div className="p-5 text-center border-b border-[#E4E4E0] dark:border-[#282825]">
        <div className="relative inline-block">
          <Avatar
            src={isGroup ? conversation.groupAvatar : partner?.avatar}
            name={displayTitle}
            size="xl"
            isGroup={isGroup}
          />
          {canManageGroup && (
            <>
              <input
                ref={groupAvatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={handleGroupAvatarChange}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => groupAvatarInputRef.current?.click()}
                title={t('details.changePhoto')}
                className="absolute bottom-0 right-0 p-1.5 rounded-full bg-[#2563EB] dark:bg-[#3B82F6] text-white hover:opacity-90 ring-2 ring-[#FFFFFF] dark:ring-[#181816] cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        {isGroup && editingGroupName ? (
          <div className="mt-3 flex items-center gap-1.5">
            <input
              type="text"
              value={groupNameDraft}
              onChange={(e) => setGroupNameDraft(e.target.value)}
              className="flex-1 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-2.5 py-1 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
            />
            <button
              type="button"
              onClick={handleSaveGroupName}
              className="p-1.5 rounded-lg bg-[#2563EB] text-white cursor-pointer"
            >
              <Check className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <h3 className="mt-3 font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
            {displayTitle}
          </h3>
        )}

        <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 font-mono">
          {isGroup
            ? t('chat.membersCount', { count: conversation.participants.length })
            : partner?.username
              ? `@${partner.username}`
              : ''}
        </p>

        {!isGroup && partner?.bio && (
          <p className="mt-2.5 text-xs text-[#6E6E68] dark:text-[#9A9A92] leading-relaxed">
            {partner.bio}
          </p>
        )}

        {!isGroup && partner && !isBlocked && (
          <div className="mt-3 flex items-center justify-center gap-2">
            {partnerFriendRelation.status === 'friends' ? (
              <>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold">
                  <UserCheck className="w-3.5 h-3.5" />
                  {t('friends.friendsBadge')}
                </span>
                <button
                  type="button"
                  disabled={friendBusy}
                  onClick={() => setConfirmUnfriendOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-rose-300 dark:hover:border-rose-800 text-[#6E6E68] dark:text-[#9A9A92] hover:text-rose-600 dark:hover:text-rose-400 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  <UserMinus className="w-3.5 h-3.5" />
                  {t('friends.unfriend')}
                </button>
              </>
            ) : partnerFriendRelation.status === 'incoming' && partnerFriendRelation.request ? (
              <button
                type="button"
                disabled={friendBusy}
                onClick={async () => {
                  if (!partnerFriendRelation.request) return;
                  setFriendBusy(true);
                  try {
                    await acceptFriendRequest(partnerFriendRelation.request, currentUser.uid);
                    showToast(t('friends.acceptedToast', { name: partner.displayName }), 'success');
                  } catch (err: unknown) {
                    showToast(t('friends.actionFailed'), 'error', (err as Error).message);
                  } finally {
                    setFriendBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {t('friends.accept')}
              </button>
            ) : partnerFriendRelation.status === 'outgoing' && partnerFriendRelation.request ? (
              <button
                type="button"
                disabled={friendBusy}
                onClick={async () => {
                  if (!partnerFriendRelation.request) return;
                  setFriendBusy(true);
                  try {
                    await cancelFriendRequest(partnerFriendRelation.request.id);
                    showToast(t('friends.cancelledToast'), 'info');
                  } catch (err: unknown) {
                    showToast(t('friends.actionFailed'), 'error', (err as Error).message);
                  } finally {
                    setFriendBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[#6E6E68] dark:text-[#D5D4CE] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                <Clock className="w-3.5 h-3.5" />
                {t('friends.pendingBadge')} · {t('friends.cancelRequest')}
              </button>
            ) : !partnerFriendReqPerm.allowed ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F4F4F1] dark:bg-[#0C0C0B] text-[#85847E] dark:text-[#9A9A92] text-[11px] font-medium">
                <Lock className="w-3 h-3" />
                {t('friends.requestsDisabled')}
              </span>
            ) : (
              <button
                type="button"
                disabled={friendBusy}
                onClick={async () => {
                  setFriendBusy(true);
                  try {
                    await sendFriendRequest({
                      fromUser: currentUser,
                      toUser: partner,
                      existingRequest: partnerFriendRelation.request,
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
                    setFriendBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {t('friends.addFriend')}
              </button>
            )}
          </div>
        )}

        {canManageGroup && !editingGroupName && (
          <button
            type="button"
            onClick={() => {
              setGroupNameDraft(conversation.groupName || '');
              setEditingGroupName(true);
            }}
            className="mt-2 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
          >
            {t('det.editGroupName')}
          </button>
        )}
      </div>

      {/* Bento Quick Actions */}
      <div
        className={`p-3.5 grid gap-2 border-b border-[#EFEFEC] dark:border-[#232320] ${
          onToggleHide ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        <button
          type="button"
          onClick={handleToggleMute}
          className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl bg-[#F4F4F1] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer whitespace-nowrap"
        >
          {isMuted ? (
            <BellOff className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
          ) : (
            <Bell className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92]" />
          )}
          <span className="truncate max-w-full">{isMuted ? t('details.unmute') : t('details.mute')}</span>
        </button>
        <button
          type="button"
          onClick={onToggleSearchInChat}
          className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl bg-[#F4F4F1] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Search className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92]" />
          <span className="truncate max-w-full">{t('det.searchChat')}</span>
        </button>
        {onToggleHide && (
          <button
            type="button"
            onClick={() => onToggleHide(!isHidden)}
            className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              isHidden
                ? 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/18'
                : 'bg-[#F4F4F1] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[#141413] dark:text-[#F5F4F0]'
            }`}
          >
            {isHidden ? (
              <Eye className="w-4 h-4" />
            ) : (
              <EyeOff className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92]" />
            )}
            <span className="truncate max-w-full">
              {isHidden ? t('hidden.unhideShort') : t('hidden.hideShort')}
            </span>
          </button>
        )}
      </div>

      {/* Export Chat History (TXT / JSON) */}
      <div className="px-4 pb-3 border-b border-[#E4E4E0] dark:border-[#282825] flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            const title =
              conversation.type === 'group'
                ? conversation.groupName || 'group-chat'
                : partner?.displayName || 'direct-chat';
            const safeName = title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'chat';
            const lines = messages
              .filter((m) => !m.unsent)
              .map((m) => {
                const ts = m.createdAt?.toDate?.()?.toISOString?.() || '';
                const who = m.senderName || m.senderId;
                const body = m.content || (m.attachments?.[0] ? `[File: ${m.attachments[0].name}]` : '');
                return `[${ts}] ${who}: ${body}`;
              });
            const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `echatly_${safeName}.txt`;
            a.click();
            URL.revokeObjectURL(url);
            showToast(t('det.exportDone'), 'success');
          }}
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#6E6E68] dark:text-[#9A9A92]" />
          <span>{t('det.exportTxt')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            const title =
              conversation.type === 'group'
                ? conversation.groupName || 'group-chat'
                : partner?.displayName || 'direct-chat';
            const safeName = title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'chat';
            const payload = messages
              .filter((m) => !m.unsent)
              .map((m) => ({
                id: m.id,
                senderId: m.senderId,
                senderName: m.senderName,
                type: m.type,
                content: m.content,
                attachments: (m.attachments || []).map((a) => ({
                  name: a.name,
                  kind: a.kind,
                  size: a.size,
                })),
                createdAt: m.createdAt?.toDate?.()?.toISOString?.() || null,
              }));
            const blob = new Blob([JSON.stringify({ conversation: title, exportedAt: new Date().toISOString(), messages: payload }, null, 2)], {
              type: 'application/json;charset=utf-8',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `echatly_${safeName}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast(t('det.exportDone'), 'success');
          }}
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#6E6E68] dark:text-[#9A9A92]" />
          <span>{t('det.exportJson')}</span>
        </button>
      </div>

      {/* Customize */}
      <div className="p-4 border-b border-[#E4E4E0] dark:border-[#282825] space-y-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-2.5">
            <Palette className="w-3.5 h-3.5" />
            <span>{t('details.theme')}</span>
          </div>
          <div className="flex items-center gap-2">
            {Object.values(CHAT_THEMES).map((themeItem) => {
              const selected = activeThemeId === themeItem.id;
              return (
                <button
                  key={themeItem.id}
                  type="button"
                  title={themeItem.name}
                  aria-label={t('det.setTheme', { name: themeItem.name })}
                  onClick={() =>
                    updateConversationCustomization({
                      conversationId: conversation.id,
                      themeId: themeItem.id,
                    }).catch((e) => showToast(t('det.themeFailed'), 'error', e.message))
                  }
                  style={{ backgroundColor: themeItem.swatch }}
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-white transition-transform cursor-pointer ${
                    selected
                      ? 'ring-2 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#181816] ring-[#141413] dark:ring-[#F5F4F0] scale-105'
                      : 'hover:scale-105 opacity-85 hover:opacity-100'
                  }`}
                >
                  {selected && <Check className="w-3.5 h-3.5" />}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-2">
            {t('det.quickReaction')}
          </p>
          <div className="flex items-center gap-1">
            {QUICK_EMOJI_CHOICES.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() =>
                  updateConversationCustomization({
                    conversationId: conversation.id,
                    quickEmoji: emoji,
                  }).catch((e) => showToast(t('common.error'), 'error', e.message))
                }
                className={`w-8 h-8 rounded-lg flex items-center justify-center text-base transition-colors cursor-pointer ${
                  activeQuickEmoji === emoji
                    ? 'bg-[#2563EB]/12 ring-1 ring-[#2563EB] dark:ring-[#60A5FA]'
                    : 'hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        {/* Disappearing Messages Timer */}
        <div>
          <p className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] flex items-center gap-1.5 mb-2">
            <Clock className="w-3.5 h-3.5" />
            <span>{t('disappearing.title')}</span>
          </p>
          {(() => {
            const canChangeDisappearing = !isGroup || isGroupOwner;
            return (
              <>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { value: 0, label: t('disappearing.off') },
                      { value: 3600, label: '1h' },
                      { value: 86400, label: '24h' },
                      { value: 604800, label: '7d' },
                    ] as Array<{ value: DisappearingDurationSec; label: string }>
                  ).map((opt) => {
                    const selected = (conversation.disappearingDurationSec || 0) === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={!canChangeDisappearing}
                        onClick={() => {
                          if (!canChangeDisappearing) return;
                          updateConversationDisappearingTimer(conversation.id, opt.value)
                            .then(() =>
                              showToast(
                                opt.value === 0
                                  ? t('disappearing.disabledToast')
                                  : t('disappearing.enabledToast', { duration: opt.label }),
                                'info'
                              )
                            )
                            .catch((e) => showToast(t('common.error'), 'error', e.message));
                        }}
                        className={`py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                          canChangeDisappearing ? 'cursor-pointer' : 'cursor-not-allowed opacity-65'
                        } ${
                          selected
                            ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                            : canChangeDisappearing
                              ? 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                              : 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#9A9A92]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10.5px] text-[#9A9A92] mt-1.5 leading-snug">
                  {canChangeDisappearing
                    ? t('disappearing.hint')
                    : t('disappearing.ownerOnlyHint')}
                </p>
              </>
            );
          })()}
        </div>

        {/* Nicknames */}
        <div>
          <p className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-2">
            {t('details.nicknames')}
          </p>
          <div className="space-y-1.5">
            {conversation.participants.map((uid) => {
              const p = uid === currentUser.uid ? currentUser : profilesMap[uid];
              const currentNick = conversation.nicknames?.[uid] || '';
              const isEditing = editingNickUid === uid;
              return (
                <div key={uid} className="flex items-center justify-between gap-2 text-xs">
                  {isEditing ? (
                    <div className="flex items-center gap-1.5 w-full">
                      <input
                        type="text"
                        autoFocus
                        maxLength={40}
                        value={nickDraft}
                        onChange={(e) => setNickDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveNickname(uid);
                          if (e.key === 'Escape') setEditingNickUid(null);
                        }}
                        placeholder={p?.displayName || t('details.nicknames')}
                        className="flex-1 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-2.5 py-1 text-xs text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveNickname(uid)}
                        className="p-1.5 rounded-lg bg-[#2563EB] text-white cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                          {currentNick || p?.displayName || t('cw.member')}
                          {uid === currentUser.uid ? t('cw.youParen') : ''}
                        </p>
                        {currentNick && (
                          <p className="text-[11px] text-[#9A9A92] truncate">{p?.displayName}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNickUid(uid);
                          setNickDraft(currentNick);
                        }}
                        title={t('det.editNickname')}
                        className="p-1.5 rounded-lg text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer shrink-0"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Group Members */}
      {isGroup && (
        <div className="p-4 border-b border-[#E4E4E0] dark:border-[#282825] space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
              {t('details.members')} ({conversation.participants.length})
            </h4>
            {canManageGroup && (
              <button
                type="button"
                onClick={() => {
                  const next = !showAddMember;
                  setShowAddMember(next);
                  if (next) handleSearchAddMembers('');
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {t('det.add')}
              </button>
            )}
          </div>

          {showAddMember && canManageGroup && (
            <div className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] p-2.5 space-y-2 bg-[#F7F7F5] dark:bg-[#0C0C0B]">
              <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] flex items-start gap-1.5 leading-snug">
                <Link2 className="w-3 h-3 mt-0.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>{t('det.friendsOnlyAddHint')}</span>
              </p>
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => handleSearchAddMembers(e.target.value)}
                placeholder={t('det.searchUsername')}
                className="w-full rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
              />
              <div className="max-h-40 overflow-y-auto space-y-1">
                {availableFriendsToAdd.map((f) => (
                  <button
                    key={f.uid}
                    type="button"
                    onClick={async () => {
                      try {
                        await addGroupMember({
                          conversationId: conversation.id,
                          actorUid: currentUser.uid,
                          actorName: currentUser.displayName,
                          targetUid: f.uid,
                          groupName: conversation.groupName || t('chat.groupChat'),
                        });
                        setShowAddMember(false);
                        showToast(t('det.addedUser', { name: f.displayName }), 'success');
                      } catch (err: unknown) {
                        const msg = (err as Error).message;
                        showToast(
                          t('det.actionFailed'),
                          'error',
                          msg === 'NOT_FRIENDS_GROUP_ADD' ? t('det.friendsOnlyAddHint') : msg
                        );
                      }
                    }}
                    className="w-full flex items-center justify-between gap-2 p-1.5 rounded-lg hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-left text-xs cursor-pointer"
                  >
                    <span className="truncate font-medium text-[#141413] dark:text-[#F5F4F0]">
                      {f.displayName} (@{f.username})
                    </span>
                    <span className="text-[#2563EB] dark:text-[#60A5FA] font-semibold shrink-0">{t('det.add')}</span>
                  </button>
                ))}
                {nonFriendSearchResults.map((u) => (
                  <div
                    key={u.uid}
                    className="w-full flex items-center justify-between gap-2 p-1.5 rounded-lg bg-[#FFFFFF]/70 dark:bg-[#181816]/70 text-left text-xs"
                  >
                    <span className="truncate text-[#6E6E68] dark:text-[#9A9A92]">
                      {u.displayName} (@{u.username})
                    </span>
                    <button
                      type="button"
                      disabled={inviteBusy}
                      onClick={handleCopyOrCreateInviteLink}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/20 font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>{t('det.sendInviteLink')}</span>
                    </button>
                  </div>
                ))}
                {availableFriendsToAdd.length === 0 && nonFriendSearchResults.length === 0 && (
                  <p className="text-[11px] text-[#9A9A92] text-center py-2">
                    {t('det.noFriendsToAdd')}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="space-y-2">
            {sortedParticipants.map((uid) => {
              const p = uid === currentUser.uid ? currentUser : profilesMap[uid];
              const targetIsOwner = uid === conversation.createdBy;
              const targetIsAdmin = !targetIsOwner && conversation.adminIds.includes(uid);
              const isSelf = uid === currentUser.uid;
              const canTransferToTarget = isGroupOwner && !isSelf;
              const canManageAdmin = isGroupOwner && !isSelf && !targetIsOwner;
              const canModerateTarget =
                !isSelf &&
                (isGroupOwner || (isGroupAdmin && !targetIsOwner && !targetIsAdmin));

              return (
                <div key={uid} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar src={p?.avatar} name={p?.displayName || uid} size="xs" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                        {p?.displayName || t('cw.member')}
                        {isSelf ? t('cw.youParen') : ''}
                      </p>
                      <p className="text-[11px] text-[#9A9A92] truncate">
                        {targetIsOwner ? (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                            <Crown className="w-3 h-3" />
                            {t('cw.ownerRole')}
                          </span>
                        ) : targetIsAdmin ? (
                          <span className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] font-medium">
                            <Shield className="w-3 h-3" />
                            {t('cw.adminRole')}
                          </span>
                        ) : (
                          t('cw.member')
                        )}
                      </p>
                    </div>
                  </div>
                  {(canTransferToTarget || canManageAdmin || canModerateTarget || (!isSelf && p)) && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isSelf && p && (
                        <button
                          type="button"
                          onClick={() => setReportTarget(p)}
                          title={t('report.actionLabel')}
                          aria-label={t('report.actionLabel')}
                          className="p-1 rounded-lg text-[#9A9A92] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canTransferToTarget && (
                        <button
                          type="button"
                          onClick={() =>
                            setOwnershipModalState({
                              open: true,
                              mode: 'transfer',
                              initialUid: uid,
                            })
                          }
                          title={t('det.transferOwnership')}
                          aria-label={t('det.transferOwnership')}
                          className="p-1 rounded-lg text-[#9A9A92] hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                        >
                          <Crown className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canManageAdmin && (
                        <button
                          type="button"
                          onClick={() =>
                            setGroupAdminRole(conversation.id, uid, !targetIsAdmin)
                              .then(() =>
                                showToast(
                                  targetIsAdmin ? t('det.removedAdmin') : t('det.promotedAdmin'),
                                  'info'
                                )
                              )
                              .catch((err: unknown) =>
                                showToast(t('det.actionFailed'), 'error', (err as Error).message)
                              )
                          }
                          title={targetIsAdmin ? t('det.demoteAdmin') : t('det.makeAdmin')}
                          aria-label={targetIsAdmin ? t('det.demoteAdmin') : t('det.makeAdmin')}
                          className={`p-1 rounded-lg transition-colors cursor-pointer ${
                            targetIsAdmin
                              ? 'text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10'
                              : 'text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                          }`}
                        >
                          <Shield className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canModerateTarget && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setKickBanTarget({
                                uid,
                                name: p?.displayName || t('cw.member'),
                                action: 'kick',
                              })
                            }
                            title={t('det.kickMember')}
                            aria-label={t('det.kickMember')}
                            className="p-1 rounded-lg text-[#9A9A92] hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setKickBanTarget({
                                uid,
                                name: p?.displayName || t('cw.member'),
                                action: 'ban',
                              })
                            }
                            title={t('det.banMember')}
                            aria-label={t('det.banMember')}
                            className="p-1 rounded-lg text-[#9A9A92] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {canManageGroup && (
            <div className="pt-3 mt-3 border-t border-[#EFEFEC] dark:border-[#232320] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{t('det.inviteLinkTitle')}</span>
                </h5>
              </div>

              {conversation.inviteCode ? (
                <div className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-2.5 space-y-2">
                  <p className="text-[11px] font-mono text-[#141413] dark:text-[#D5D4CE] truncate select-all">
                    {`${window.location.origin}/join/${conversation.inviteCode}`}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={inviteBusy}
                      onClick={() => {
                        const url = `${window.location.origin}/join/${conversation.inviteCode}`;
                        navigator.clipboard.writeText(url).catch(() => {});
                        setInviteCopied(true);
                        showToast(t('det.inviteCopied'), 'success');
                        window.setTimeout(() => setInviteCopied(false), 1800);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {inviteCopied ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{inviteCopied ? t('chat.copied') : t('det.copyInvite')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInviteQrOpen(true)}
                      title={t('qr.groupTitle')}
                      aria-label={t('qr.groupTitle')}
                      className="p-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={inviteBusy}
                      onClick={async () => {
                        setInviteBusy(true);
                        try {
                          await createOrRotateGroupInvite({
                            conversationId: conversation.id,
                            actorUid: currentUser.uid,
                            groupName: conversation.groupName || t('chat.groupChat'),
                            groupAvatar: conversation.groupAvatar,
                            memberCount: conversation.participants.length,
                            previousCode: conversation.inviteCode,
                          });
                          showToast(t('det.inviteReset'), 'info');
                        } catch (err: unknown) {
                          showToast(t('det.actionFailed'), 'error', (err as Error).message);
                        } finally {
                          setInviteBusy(false);
                        }
                      }}
                      title={t('det.resetInvite')}
                      aria-label={t('det.resetInvite')}
                      className="p-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${inviteBusy ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      disabled={inviteBusy}
                      onClick={async () => {
                        setInviteBusy(true);
                        try {
                          await revokeGroupInvite(conversation.id, conversation.inviteCode);
                          showToast(t('det.inviteRevoked'), 'info');
                        } catch (err: unknown) {
                          showToast(t('det.actionFailed'), 'error', (err as Error).message);
                        } finally {
                          setInviteBusy(false);
                        }
                      }}
                      title={t('det.revokeInvite')}
                      aria-label={t('det.revokeInvite')}
                      className="p-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={inviteBusy}
                  onClick={async () => {
                    setInviteBusy(true);
                    try {
                      await createOrRotateGroupInvite({
                        conversationId: conversation.id,
                        actorUid: currentUser.uid,
                        groupName: conversation.groupName || t('chat.groupChat'),
                        groupAvatar: conversation.groupAvatar,
                        memberCount: conversation.participants.length,
                      });
                      showToast(t('det.inviteCreated'), 'success');
                    } catch (err: unknown) {
                      showToast(t('det.actionFailed'), 'error', (err as Error).message);
                    } finally {
                      setInviteBusy(false);
                    }
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{t('det.generateInvite')}</span>
                </button>
              )}
            </div>
          )}

          {canManageGroup && bannedMemberIds.length > 0 && (
            <div className="pt-3 mt-3 border-t border-[#EFEFEC] dark:border-[#232320] space-y-2">
              <h5 className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {t('det.bannedMembers')} ({bannedMemberIds.length})
              </h5>
              <div className="space-y-1.5">
                {bannedMemberIds.map((bannedUid) => {
                  const p = profilesMap[bannedUid] || bannedProfiles[bannedUid];
                  const targetName = p?.displayName || t('cw.member');
                  return (
                    <div key={bannedUid} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar src={p?.avatar} name={targetName} size="xs" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                            {targetName}
                          </p>
                          {p?.username && (
                            <p className="text-[10px] font-mono text-[#9A9A92] truncate">
                              @{p.username}
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          unbanGroupMember({
                            conversationId: conversation.id,
                            actorUid: currentUser.uid,
                            actorName: currentUser.displayName,
                            targetUid: bannedUid,
                            targetName,
                          })
                            .then(() =>
                              showToast(t('det.memberUnbanned', { name: targetName }), 'info')
                            )
                            .catch((err: unknown) =>
                              showToast(t('det.actionFailed'), 'error', (err as Error).message)
                            )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10 cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t('det.unbanMember')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Shared Media / Files / Links */}
      <div className="p-4 border-b border-[#E4E4E0] dark:border-[#282825]">
        <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E0] dark:border-[#282825] mb-3">
          <div className="flex items-center gap-3.5">
            {(['media', 'files', 'links'] as const).map((tabKey) => {
              const active = sharedTab === tabKey;
              const count =
                tabKey === 'media'
                  ? sharedMedia.length
                  : tabKey === 'files'
                    ? sharedFiles.length
                    : sharedLinks.length;
              const tabLabel =
                tabKey === 'media'
                  ? t('details.media')
                  : tabKey === 'files'
                    ? t('details.files')
                    : t('det.links');
              return (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setSharedTab(tabKey)}
                  className={`relative pb-2 text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1 ${
                    active
                      ? 'text-[#141413] dark:text-[#F5F4F0]'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  <span>{tabLabel}</span>
                  {count > 0 && (
                    <span className="font-mono text-[10px] text-[#9A9A92] tabular-nums">
                      {count}
                    </span>
                  )}
                  {active && (
                    <span className="absolute inset-x-0 bottom-[-1px] h-[2px] rounded-full bg-[#2563EB] dark:bg-[#3B82F6]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {isGroup && (
          <div className="mb-3">
            <select
              value={sharedSenderFilter}
              onChange={(e) => setSharedSenderFilter(e.target.value)}
              aria-label={t('vault.filterBySender')}
              className="w-full rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">{t('vault.allSenders')}</option>
              {conversation.participants.map((uid) => {
                const p = uid === currentUser.uid ? currentUser : profilesMap[uid];
                const label = conversation.nicknames?.[uid] || p?.displayName || uid;
                return (
                  <option key={uid} value={uid}>
                    {uid === currentUser.uid ? `${label} (${t('cw.you')})` : label}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        {sharedTab === 'media' &&
          (sharedMedia.length === 0 ? (
            <p className="text-xs text-[#9A9A92]">{t('det.noMedia')}</p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {sharedMedia.slice(0, 9).map((item, idx) => (
                <button
                  key={`${item.storagePath}-${idx}`}
                  type="button"
                  onClick={() =>
                    onOpenLightbox(item.url, item.name, item.kind === 'video' ? 'video' : 'image')
                  }
                  className="relative aspect-square rounded-lg overflow-hidden bg-[#EFEFEC] dark:bg-[#232320] cursor-pointer group"
                >
                  {item.kind === 'image' ? (
                    <StoredImage
                      url={item.url}
                      alt={item.name}
                      compact
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <>
                      <StoredVideo
                        url={item.url}
                        controls={false}
                        compact
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute inset-0 bg-black/30 flex items-center justify-center text-white">
                        <Play className="w-5 h-5 fill-white" />
                      </span>
                    </>
                  )}
                </button>
              ))}
            </div>
          ))}

        {sharedTab === 'files' &&
          (sharedFiles.length === 0 ? (
            <p className="text-xs text-[#9A9A92]">{t('det.noFiles')}</p>
          ) : (
            <div className="space-y-2">
              {sharedFiles.slice(0, 8).map((file, idx) => (
                <StoredFileButton
                  key={`${file.storagePath}-${idx}`}
                  url={file.url}
                  name={file.name}
                  size={file.size}
                  mimeType={file.mimeType}
                  variant="panel"
                  onMissing={() =>
                    showToast(
                      t('chat.mediaUnavailable'),
                      'error',
                      t('cw.oldFileMissing')
                    )
                  }
                />
              ))}
            </div>
          ))}

        {sharedTab === 'links' &&
          (sharedLinks.length === 0 ? (
            <p className="text-xs text-[#9A9A92]">{t('det.noLinks')}</p>
          ) : (
            <div className="space-y-2">
              {sharedLinks.slice(0, 12).map((item) => {
                const senderName =
                  item.senderId === currentUser.uid
                    ? t('cw.you')
                    : conversation.nicknames?.[item.senderId] ||
                      profilesMap[item.senderId]?.displayName ||
                      '';
                return (
                  <a
                    key={item.url}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-2.5 p-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] hover:bg-[#F7F7F5] dark:hover:bg-[#232320] transition-colors"
                  >
                    <span className="w-7 h-7 rounded-lg bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0 mt-0.5">
                      <Link2 className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] truncate">
                        {item.url}
                      </p>
                      <p className="text-[10.5px] text-[#9A9A92] truncate mt-0.5">
                        {item.domain}
                        {senderName ? ` · ${senderName}` : ''}
                      </p>
                    </div>
                  </a>
                );
              })}
            </div>
          ))}
      </div>

      {/* Danger Zone */}
      <div className="p-4 space-y-1">
        {!isGroup && partner && (
          <>
            <button
              type="button"
              onClick={handleToggleBlock}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
            >
              <Ban className="w-4 h-4" />
              {isBlocked ? t('details.unblockUser') : t('details.blockUser')}
            </button>
            {partner.uid !== currentUser.uid && (
              <button
                type="button"
                onClick={() => setReportTarget(partner)}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
              >
                <Flag className="w-4 h-4" />
                {t('details.reportUser')}
              </button>
            )}
          </>
        )}

        {isGroupOwner && conversation.participants.length > 1 && (
          <button
            type="button"
            onClick={() => setOwnershipModalState({ open: true, mode: 'transfer' })}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
          >
            <Crown className="w-4 h-4" />
            {t('det.transferOwnership')}
          </button>
        )}

        {isGroup && (
          <button
            type="button"
            onClick={() => {
              if (isGroupOwner && conversation.participants.length > 1) {
                setOwnershipModalState({ open: true, mode: 'leave' });
              } else {
                setConfirmLeaveOpen(true);
              }
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            {t('details.leaveGroup')}
          </button>
        )}

        {(!isGroup || canDeleteGroup) && (
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            {isGroup ? t('details.deleteGroup') : t('details.deleteChat')}
          </button>
        )}
      </div>

      <ConfirmModal
        open={confirmDeleteOpen}
        title={isGroup ? t('details.deleteGroupTitle') : t('details.deleteTitle')}
        description={isGroup ? t('details.deleteGroupDesc') : t('det.deleteConfirmDesc')}
        confirmLabel={isGroup ? t('details.deleteGroup') : t('common.delete')}
        danger
        loading={busy}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmModal
        open={confirmLeaveOpen}
        title={t('details.leaveTitle')}
        description={t('det.leaveConfirmDesc')}
        confirmLabel={t('details.leaveGroup')}
        danger
        loading={busy}
        onConfirm={handleLeaveGroup}
        onCancel={() => setConfirmLeaveOpen(false)}
      />

      <ConfirmModal
        open={Boolean(kickBanTarget)}
        title={
          kickBanTarget?.action === 'ban'
            ? t('det.banMemberTitle', { name: kickBanTarget.name })
            : t('det.kickMemberTitle', { name: kickBanTarget?.name || '' })
        }
        description={
          kickBanTarget?.action === 'ban'
            ? t('det.banMemberDesc', { name: kickBanTarget.name })
            : t('det.kickMemberDesc', { name: kickBanTarget?.name || '' })
        }
        confirmLabel={
          kickBanTarget?.action === 'ban' ? t('det.banMember') : t('det.kickMember')
        }
        danger
        loading={busy}
        onConfirm={handleConfirmKickBan}
        onCancel={() => setKickBanTarget(null)}
      />

      <GroupOwnershipModal
        open={ownershipModalState.open}
        mode={ownershipModalState.mode}
        conversation={conversation}
        currentUid={currentUser.uid}
        currentDisplayName={currentUser.displayName}
        profilesMap={profilesMap}
        initialSelectedUid={ownershipModalState.initialUid}
        onSuccess={() => {
          const wasLeaving = ownershipModalState.mode === 'leave';
          setOwnershipModalState({ open: false, mode: 'transfer' });
          if (wasLeaving) {
            onDeleted();
          }
        }}
        onClose={() => setOwnershipModalState({ open: false, mode: 'transfer' })}
      />

      <AvatarCropModal
        file={pendingGroupAvatarFile}
        title={t('details.saveAvatarTitle')}
        onCancel={() => setPendingGroupAvatarFile(null)}
        onPickAnother={() => groupAvatarInputRef.current?.click()}
        onConfirm={handleConfirmGroupAvatar}
      />

      {!isGroup && partner && (
        <ConfirmModal
          open={confirmUnfriendOpen}
          title={t('friends.unfriendTitle')}
          description={t('friends.unfriendDesc', { name: partner.displayName })}
          confirmLabel={t('friends.unfriend')}
          danger
          loading={friendBusy}
          onConfirm={async () => {
            setFriendBusy(true);
            try {
              await removeFriend(currentUser.uid, partner.uid);
              setConfirmUnfriendOpen(false);
              showToast(t('friends.unfriendedToast', { name: partner.displayName }), 'info');
            } catch (err: unknown) {
              showToast(t('friends.actionFailed'), 'error', (err as Error).message);
            } finally {
              setFriendBusy(false);
            }
          }}
          onCancel={() => setConfirmUnfriendOpen(false)}
        />
      )}

      <ReportUserModal
        open={Boolean(reportTarget)}
        reporter={currentUser}
        target={reportTarget}
        conversationId={conversation.id}
        onClose={() => setReportTarget(null)}
      />

      {isGroup && conversation.inviteCode && (
        <QrShareModal
          open={inviteQrOpen}
          title={t('qr.groupTitle')}
          subtitle={t('qr.groupSubtitle', {
            name: conversation.groupName || t('chat.groupChat'),
          })}
          value={`${window.location.origin}/join/${conversation.inviteCode}`}
          downloadName={`chatly-group-${conversation.inviteCode}.png`}
          onClose={() => setInviteQrOpen(false)}
        />
      )}
    </aside>
  );
}
