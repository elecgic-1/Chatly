import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  SquarePen,
  Users,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Flag,
  Tag,
  EyeOff,
  Eye,
  Lock,
  FolderLock,
} from 'lucide-react';
import { ChatlyLogo } from '../common/ChatlyLogo';
import { Avatar } from '../common/Avatar';
import { formatConversationTime } from '../../utils/validation';
import { getCallLogPreview } from '../../utils/callLog';
import { getSpecialMessagePreview } from '../../utils/specialMessages';
import { isStatusNoteActive } from '../../services/users/userService';
import { canSeePresence } from '../../services/friends/friendService';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import type { Conversation, ConversationLabel, UserPublicProfile } from '../../types/chatly';

export type SidebarTab = 'all' | 'unread' | 'direct' | 'groups' | 'archived';

export const CONVERSATION_LABELS: Array<{
  id: Exclude<ConversationLabel, ''>;
  dotClass: string;
  chipClass: string;
  labelKey: string;
}> = [
  {
    id: 'work',
    dotClass: 'bg-blue-500',
    chipClass: 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30',
    labelKey: 'label.work',
  },
  {
    id: 'family',
    dotClass: 'bg-emerald-500',
    chipClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    labelKey: 'label.family',
  },
  {
    id: 'friends',
    dotClass: 'bg-violet-500',
    chipClass: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30',
    labelKey: 'label.friends',
  },
  {
    id: 'study',
    dotClass: 'bg-amber-500',
    chipClass: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
    labelKey: 'label.study',
  },
  {
    id: 'important',
    dotClass: 'bg-rose-500',
    chipClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30',
    labelKey: 'label.important',
  },
];

interface ChatSidebarProps {
  currentUser: UserPublicProfile;
  conversations: Conversation[];
  profilesMap: Record<string, UserPublicProfile>;
  unreadMap: Record<string, number>;
  pinnedMap: Record<string, boolean>;
  pinnedAtMap: Record<string, number>;
  archivedMap: Record<string, boolean>;
  hiddenMap: Record<string, boolean>;
  draftsMap: Record<string, string>;
  hiddenPinConfigured: boolean;
  labelMap: Record<string, ConversationLabel>;
  activeConversationId: string | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectConversation: (conversationId: string, skipHiddenPin?: boolean) => void;
  onTogglePin: (conversationId: string, pinned: boolean) => void;
  onToggleArchive: (conversationId: string, archived: boolean) => void;
  onToggleHide: (conversationId: string, hidden: boolean) => void;
  onVerifyHiddenPin: (pin: string) => Promise<boolean>;
  onDropFilesOnConversation: (conversationId: string, files: File[]) => void;
  onChangeLabel: (conversationId: string, label: ConversationLabel) => void;
  onOpenNewMessage: (initialQuery?: string) => void;
  onOpenCreateGroup: () => void;
  onOpenStatusNote: () => void;
  onStartDirectWithUser: (user: UserPublicProfile) => void;
  onReportUser?: (user: UserPublicProfile, conversationId: string) => void;
}

export function ChatSidebar({
  currentUser,
  conversations,
  profilesMap,
  unreadMap,
  pinnedMap,
  pinnedAtMap,
  archivedMap,
  hiddenMap,
  draftsMap,
  hiddenPinConfigured,
  labelMap,
  activeConversationId,
  collapsed,
  onToggleCollapse,
  onSelectConversation,
  onTogglePin,
  onToggleArchive,
  onToggleHide,
  onVerifyHiddenPin,
  onDropFilesOnConversation,
  onChangeLabel,
  onOpenNewMessage,
  onOpenCreateGroup,
  onOpenStatusNote,
  onStartDirectWithUser,
  onReportUser,
}: ChatSidebarProps) {
  const { t, language } = useLanguage();
  const { friendIds } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [tab, setTab] = useState<SidebarTab>('all');
  const [activeLabelFilter, setActiveLabelFilter] = useState<ConversationLabel>('');
  const [menuConvId, setMenuConvId] = useState<string | null>(null);
  const [showHiddenList, setShowHiddenList] = useState(false);
  const [matchedPinQuery, setMatchedPinQuery] = useState<string | null>(null);
  const [dragTargetConvId, setDragTargetConvId] = useState<string | null>(null);

  useEffect(() => {
    if (!menuConvId) return;
    const close = () => setMenuConvId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuConvId]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (matchedPinQuery && q !== matchedPinQuery) {
      setShowHiddenList(false);
      setMatchedPinQuery(null);
    }
    if (!hiddenPinConfigured || !/^\d{4,6}$/.test(q)) return;
    if (matchedPinQuery === q) return;
    let cancelled = false;
    onVerifyHiddenPin(q)
      .then((ok) => {
        if (!cancelled && ok) {
          setShowHiddenList(true);
          setMatchedPinQuery(q);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [searchQuery, hiddenPinConfigured, matchedPinQuery, onVerifyHiddenPin]);

  const getConversationMeta = (conv: Conversation) => {
    if (conv.type === 'group') {
      return {
        title: conv.groupName || t('chat.groupChat'),
        avatar: conv.groupAvatar,
        isOnline: false,
        showPresence: false,
      };
    }
    const partnerUid = conv.participants.find((id) => id !== currentUser.uid);
    const partner = partnerUid ? profilesMap[partnerUid] : undefined;
    const nickname = partnerUid ? conv.nicknames?.[partnerUid] : undefined;
    const isOnline = Boolean(partner && canSeePresence(partner, friendIds.has(partner.uid)));
    return {
      title: nickname || partner?.displayName || t('chat.chatlyUser'),
      avatar: partner?.avatar,
      isOnline,
      showPresence: true,
    };
  };

  const activeOrNotedContacts = useMemo(() => {
    const list = Object.values(profilesMap).filter((u) => {
      if (u.uid === currentUser.uid) return false;
      const showOnline = canSeePresence(u, friendIds.has(u.uid));
      const hasNote = isStatusNoteActive(u);
      return showOnline || hasNote;
    });
    return list
      .sort((a, b) => {
        const aNote = isStatusNoteActive(a) ? 1 : 0;
        const bNote = isStatusNoteActive(b) ? 1 : 0;
        if (bNote !== aNote) return bNote - aNote;
        return (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0);
      })
      .slice(0, 12);
  }, [profilesMap, currentUser.uid, friendIds]);

  const archivedCount = useMemo(
    () => conversations.filter((c) => Boolean(archivedMap[c.id]) && !hiddenMap[c.id]).length,
    [conversations, archivedMap, hiddenMap]
  );

  const visibleInboxCount = useMemo(
    () => conversations.filter((c) => !archivedMap[c.id] && !hiddenMap[c.id]).length,
    [conversations, archivedMap, hiddenMap]
  );

  const totalUnreadThreads = useMemo(
    () =>
      conversations.reduce(
        (sum, c) =>
          sum + (!archivedMap[c.id] && !hiddenMap[c.id] && (unreadMap[c.id] || 0) > 0 ? 1 : 0),
        0
      ),
    [conversations, unreadMap, archivedMap, hiddenMap]
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = conversations.filter((conv) => {
      const isArchived = Boolean(archivedMap[conv.id]);
      const isHidden = Boolean(hiddenMap[conv.id]);
      const unread = unreadMap[conv.id] || 0;

      if (showHiddenList) {
        if (!isHidden) return false;
        if (!q || (matchedPinQuery && q === matchedPinQuery)) return true;
        const meta = getConversationMeta(conv);
        const callPrev = getCallLogPreview(conv.lastMessageText, conv.lastMessageType, currentUser.uid, language);
        const specialPrev = callPrev ? null : getSpecialMessagePreview(conv.lastMessageText, language);
        const preview = (callPrev ? callPrev.text : specialPrev || conv.lastMessageText || '').toLowerCase();
        return meta.title.toLowerCase().includes(q) || preview.includes(q);
      }

      if (isHidden) {
        if (!q) return false;
        const meta = getConversationMeta(conv);
        return meta.title.toLowerCase().includes(q);
      }

      if (tab === 'archived') {
        if (!isArchived) return false;
      } else {
        if (!q && isArchived) return false;
        if (tab === 'unread' && unread === 0) return false;
        if (tab === 'direct' && conv.type !== 'direct') return false;
        if (tab === 'groups' && conv.type !== 'group') return false;
      }

      if (activeLabelFilter && (labelMap[conv.id] || '') !== activeLabelFilter) {
        return false;
      }

      if (!q) return true;
      const meta = getConversationMeta(conv);
      const callPrev = getCallLogPreview(conv.lastMessageText, conv.lastMessageType, currentUser.uid, language);
      const specialPrev = callPrev ? null : getSpecialMessagePreview(conv.lastMessageText, language);
      const preview = (callPrev ? callPrev.text : specialPrev || conv.lastMessageText || '').toLowerCase();
      return meta.title.toLowerCase().includes(q) || preview.includes(q);
    });

    return list.sort((a, b) => {
      const aPinned = pinnedMap[a.id] ? 1 : 0;
      const bPinned = pinnedMap[b.id] ? 1 : 0;
      if (bPinned !== aPinned) return bPinned - aPinned;
      if (aPinned && bPinned) {
        const pDiff = (pinnedAtMap[b.id] || 0) - (pinnedAtMap[a.id] || 0);
        if (pDiff !== 0) return pDiff;
      }
      const bMs = b.lastMessageAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
      const aMs = a.lastMessageAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
  }, [
    conversations,
    searchQuery,
    tab,
    activeLabelFilter,
    unreadMap,
    pinnedMap,
    pinnedAtMap,
    archivedMap,
    hiddenMap,
    showHiddenList,
    matchedPinQuery,
    labelMap,
    profilesMap,
    currentUser.uid,
  ]);

  const myHasActiveNote = isStatusNoteActive(currentUser);

  if (collapsed) {
    const visibleCollapsed = conversations
      .filter((c) => !archivedMap[c.id] && !hiddenMap[c.id])
      .sort((a, b) => (pinnedMap[b.id] ? 1 : 0) - (pinnedMap[a.id] ? 1 : 0))
      .slice(0, 14);

    return (
      <aside className="hidden lg:flex flex-col items-center justify-between w-[68px] shrink-0 h-full rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] shadow-[0_1px_2px_rgba(20,20,19,0.03)] py-3">
        <div className="flex flex-col items-center gap-2.5 w-full">
          <button
            type="button"
            onClick={onToggleCollapse}
            title={t('sidebar.expand')}
            aria-label={t('sidebar.expand')}
            className="p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onOpenNewMessage()}
            title={t('modal.newMessage')}
            aria-label={t('modal.newMessage')}
            className="p-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white transition-colors cursor-pointer"
          >
            <SquarePen className="w-4 h-4" />
          </button>
          <Link
            to="/documents"
            title={t('myDoc.title')}
            aria-label={t('myDoc.title')}
            className="p-2 rounded-xl text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors"
          >
            <FolderLock className="w-4 h-4" />
          </Link>
          <div className="w-7 h-px bg-[#E4E4E0] dark:bg-[#282825] my-0.5" />
          <div className="flex flex-col items-center gap-2 overflow-y-auto max-h-[68vh] w-full px-2">
            {visibleCollapsed.map((conv) => {
              const meta = getConversationMeta(conv);
              const unread = unreadMap[conv.id] || 0;
              const isActive = activeConversationId === conv.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  title={meta.title}
                  className={`relative p-0.5 rounded-full transition-all cursor-pointer ${
                    isActive
                      ? 'ring-2 ring-[#2563EB] dark:ring-[#60A5FA]'
                      : 'opacity-85 hover:opacity-100'
                  }`}
                >
                  <Avatar
                    src={meta.avatar}
                    name={meta.title}
                    size="sm"
                    isOnline={meta.isOnline}
                    showPresence={meta.showPresence}
                    isGroup={conv.type === 'group'}
                  />
                  {unread > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-[#2563EB] text-white text-[9px] font-mono font-semibold flex items-center justify-center tabular-nums ring-2 ring-white dark:ring-[#141413]">
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex flex-col w-full lg:w-[304px] xl:w-[324px] shrink-0 h-full lg:rounded-2xl lg:border lg:border-[#DFDFDA] dark:lg:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] lg:shadow-[0_1px_2px_rgba(20,20,19,0.03)] overflow-hidden">
      {/* Top Inbox Header */}
      <div className="px-3 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))] lg:pt-3.5 pb-3 shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link to="/chat" className="lg:hidden shrink-0">
              <ChatlyLogo size="sm" />
            </Link>
            <h1 className="hidden lg:flex items-baseline gap-2 font-display text-lg font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
              {t('nav.inbox')}
              <span className="font-mono text-[11px] font-normal text-[#9A9A92] tabular-nums">
                {visibleInboxCount}
              </span>
            </h1>
          </div>
          <Link
            to="/profile"
            title={currentUser.displayName}
            aria-label={t('sidebar.openProfile')}
            className="lg:hidden shrink-0 rounded-full"
          >
            <Avatar
              src={currentUser.avatar}
              name={currentUser.displayName}
              size="xs"
              isOnline={currentUser.isOnline}
              showPresence
            />
          </Link>
          <button
            type="button"
            onClick={onToggleCollapse}
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9A9A92] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('sidebar.filterPlaceholder')}
            className="w-full rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] pl-8.5 pr-3 py-2 text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/35 transition-shadow"
          />
        </div>

        {/* Segmented Control Switcher */}
        <div className="grid grid-cols-5 gap-0.5 p-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B]">
          {(['all', 'unread', 'direct', 'groups', 'archived'] as SidebarTab[]).map((item) => {
            const active = tab === item;
            const label =
              item === 'all'
                ? t('sidebar.tabAll')
                : item === 'unread'
                  ? t('sidebar.tabUnread')
                  : item === 'direct'
                    ? t('sidebar.tabDirect')
                    : item === 'groups'
                      ? t('sidebar.tabGroups')
                      : t('sidebar.tabArchived');
            return (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={`py-1.5 px-1 rounded-lg text-[10.5px] font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-0.5 ${
                  active
                    ? 'bg-[#FFFFFF] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] shadow-[0_1px_2px_rgba(20,20,19,0.06)]'
                    : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                }`}
              >
                <span className="truncate">{label}</span>
                {item === 'unread' && totalUnreadThreads > 0 && (
                  <span className="font-mono text-[9.5px] text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
                    {totalUnreadThreads}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Zalo-style Label Filter Chips */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {CONVERSATION_LABELS.map((lbl) => {
            const selected = activeLabelFilter === lbl.id;
            return (
              <button
                key={lbl.id}
                type="button"
                onClick={() => setActiveLabelFilter(selected ? '' : lbl.id)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selected
                    ? lbl.chipClass
                    : 'border-[#E4E4E0] dark:border-[#282825] text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${lbl.dotClass}`} />
                <span>{t(lbl.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Horizontal 24h Notes Story Strip */}
      <div className="px-2 pb-3 pt-0.5 border-b border-[#EFEFEC] dark:border-[#232320] shrink-0">
        <div className="flex items-start gap-2.5 overflow-x-auto pt-1.5 pb-1 px-1.5">
          <button
            type="button"
            onClick={onOpenStatusNote}
            className="flex flex-col items-center w-[58px] shrink-0 group cursor-pointer"
          >
            <div className="relative">
              <Avatar
                src={currentUser.avatar}
                name={currentUser.displayName}
                size="md"
                hasNote={myHasActiveNote}
              />
              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-md bg-[#2563EB] text-white flex items-center justify-center ring-2 ring-[#FFFFFF] dark:ring-[#141413]">
                <Plus className="w-2.5 h-2.5" />
              </span>
            </div>
            <span className="mt-1.5 text-[10px] font-medium text-[#6E6E68] dark:text-[#9A9A92] truncate w-full text-center">
              {myHasActiveNote ? currentUser.statusNote : t('sidebar.note')}
            </span>
          </button>

          {activeOrNotedContacts.map((person) => {
            const hasNote = isStatusNoteActive(person);
            const showOnline = canSeePresence(person, friendIds.has(person.uid));
            return (
              <button
                key={person.uid}
                type="button"
                onClick={() => onStartDirectWithUser(person)}
                title={
                  hasNote
                    ? `${person.displayName}: "${person.statusNote}"`
                    : t('sidebar.chatWith', { name: person.displayName })
                }
                className="flex flex-col items-center w-[58px] shrink-0 group cursor-pointer"
              >
                <Avatar
                  src={person.avatar}
                  name={person.displayName}
                  size="md"
                  isOnline={showOnline}
                  showPresence
                  hasNote={hasNote}
                />
                <span className="mt-1.5 text-[10px] font-medium text-[#141413] dark:text-[#D5D4CE] truncate w-full text-center group-hover:text-[#2563EB] dark:group-hover:text-[#60A5FA] transition-colors">
                  {hasNote ? person.statusNote : person.displayName.split(' ')[0]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {/* Pinned My Document / Tài liệu của tôi shortcut */}
        {!showHiddenList && !searchQuery.trim() && tab !== 'archived' && tab !== 'unread' && tab !== 'groups' && (
          <Link
            to="/documents"
            className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-[#F4F4F1] dark:hover:bg-[#1B1B19] border border-transparent hover:border-[#E4E4E0] dark:hover:border-[#282825] transition-all mb-1"
          >
            <div className="w-9 h-9 rounded-full bg-[#2563EB]/12 dark:bg-[#60A5FA]/15 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <FolderLock className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                  {t('myDoc.title')}
                </span>
                <span className="font-mono text-[10px] text-[#85847E] shrink-0">
                  100 MB
                </span>
              </div>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate">
                {t('myDoc.sidebarHint')}
              </p>
            </div>
          </Link>
        )}
        {showHiddenList && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 mb-1 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 text-xs text-[#2563EB] dark:text-[#60A5FA]">
            <span className="inline-flex items-center gap-1.5 font-semibold truncate">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>{t('hidden.listHeader')}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setShowHiddenList(false);
                if (matchedPinQuery && searchQuery.trim() === matchedPinQuery) {
                  setSearchQuery('');
                }
                setMatchedPinQuery(null);
              }}
              className="px-2 py-0.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[10.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {t('hidden.hideListBtn')}
            </button>
          </div>
        )}
        {filteredConversations.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <p className="text-sm font-semibold font-display text-[#141413] dark:text-[#F5F4F0] mb-1">
              {showHiddenList && matchedPinQuery && searchQuery.trim() === matchedPinQuery
                ? t('hidden.emptyList')
                : searchQuery
                  ? t('sidebar.noMatching')
                  : tab === 'archived'
                    ? t('sidebar.noArchived')
                    : t('sidebar.inboxQuiet')}
            </p>
            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mb-4 max-w-[210px] mx-auto leading-relaxed">
              {showHiddenList && matchedPinQuery && searchQuery.trim() === matchedPinQuery
                ? t('hidden.emptyListDesc')
                : tab === 'archived'
                  ? t('sidebar.noArchivedDesc')
                  : t('sidebar.quietDesc')}
            </p>
            {searchQuery.trim() && !(showHiddenList && matchedPinQuery && searchQuery.trim() === matchedPinQuery) && (
              <button
                type="button"
                onClick={() => onOpenNewMessage(searchQuery.trim())}
                className="px-4 py-2 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-[#F7F7F5] dark:text-[#111110] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {t('sidebar.findQuery', { query: searchQuery.trim() })}
              </button>
            )}
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const meta = getConversationMeta(conv);
            const isHidden = Boolean(hiddenMap[conv.id]);
            const isLockedHidden = isHidden && !showHiddenList;
            const unread = isLockedHidden ? 0 : unreadMap[conv.id] || 0;
            const isPinned = Boolean(pinnedMap[conv.id]);
            const isArchived = Boolean(archivedMap[conv.id]);
            const isActive = activeConversationId === conv.id;
            const menuOpen = menuConvId === conv.id;
            const isDropTarget = dragTargetConvId === conv.id;
            const draftText = !isLockedHidden ? draftsMap[conv.id] || '' : '';
            const timeLabel = isLockedHidden
              ? ''
              : formatConversationTime(conv.lastMessageAt || conv.updatedAt);

            return (
              <div
                key={conv.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectConversation(conv.id, showHiddenList && isHidden)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectConversation(conv.id, showHiddenList && isHidden);
                  }
                }}
                onDragOver={(e) => {
                  if (isLockedHidden) return;
                  if (!e.dataTransfer.types.includes('Files')) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  if (dragTargetConvId !== conv.id) setDragTargetConvId(conv.id);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  if (dragTargetConvId === conv.id) setDragTargetConvId(null);
                }}
                onDrop={(e) => {
                  if (isLockedHidden) return;
                  e.preventDefault();
                  setDragTargetConvId(null);
                  const files = Array.from(e.dataTransfer.files || []);
                  if (files.length > 0) {
                    onDropFilesOnConversation(conv.id, files);
                  }
                }}
                className={`group relative w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-left transition-all cursor-pointer ${
                  isDropTarget
                    ? 'bg-[#2563EB]/12 ring-2 ring-[#2563EB] dark:ring-[#60A5FA]'
                    : isActive
                      ? 'bg-[#F4F4F1] dark:bg-[#232320] ring-1 ring-[#E4E4E0] dark:ring-[#32322D]'
                      : 'hover:bg-[#F7F7F5] dark:hover:bg-[#1B1B19]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="w-1 h-6 rounded-full bg-[#2563EB] dark:bg-[#3B82F6] absolute left-1 top-1/2 -translate-y-1/2"
                  />
                )}
                <div className={isActive ? 'pl-1.5' : ''}>
                  <Avatar
                    src={meta.avatar}
                    name={meta.title}
                    size="sm"
                    isOnline={isLockedHidden ? false : meta.isOnline}
                    showPresence={isLockedHidden ? false : meta.showPresence}
                    isGroup={conv.type === 'group'}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {!isLockedHidden && labelMap[conv.id] && (() => {
                        const lbl = CONVERSATION_LABELS.find((l) => l.id === labelMap[conv.id]);
                        return lbl ? (
                          <span
                            title={t(lbl.labelKey)}
                            className={`w-2 h-2 rounded-full shrink-0 ${lbl.dotClass}`}
                          />
                        ) : null;
                      })()}
                      {isHidden && (
                        <Lock className="w-3 h-3 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                      )}
                      <span
                        className={`text-[13.5px] truncate ${
                          unread > 0 || isActive
                            ? 'font-semibold text-[#141413] dark:text-[#F5F4F0]'
                            : 'font-medium text-[#141413] dark:text-[#F5F4F0]'
                        }`}
                      >
                        {meta.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {!isLockedHidden && isPinned && (
                        <Pin
                          className="w-3 h-3 text-[#2563EB] dark:text-[#60A5FA]"
                          aria-label={t('sidebar.pinned')}
                        />
                      )}
                      <span
                        className={`text-[10.5px] font-mono tabular-nums ${
                          unread > 0
                            ? 'text-[#2563EB] dark:text-[#60A5FA] font-medium'
                            : 'text-[#9A9A92]'
                        }`}
                      >
                        {timeLabel}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {isDropTarget ? (
                      <p className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] truncate">
                        {t('sidebar.dropToSend')}
                      </p>
                    ) : isLockedHidden ? (
                      <p className="text-xs italic text-[#6E6E68] dark:text-[#9A9A92] truncate">
                        {t('hidden.lockedPreview')}
                      </p>
                    ) : draftText ? (
                      <p className="text-xs truncate text-[#6E6E68] dark:text-[#9A9A92]">
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          {t('sidebar.draftPrefix')}
                        </span>
                        {draftText}
                      </p>
                    ) : (() => {
                      const callPrev = getCallLogPreview(
                        conv.lastMessageText,
                        conv.lastMessageType,
                        currentUser.uid,
                        language
                      );
                      if (callPrev) {
                        return (
                          <p
                            className={`text-xs truncate ${
                              callPrev.isMissed
                                ? 'font-semibold text-rose-600 dark:text-rose-400'
                                : unread > 0
                                  ? 'font-medium text-[#141413] dark:text-[#E5E4DE]'
                                  : 'text-[#6E6E68] dark:text-[#9A9A92]'
                            }`}
                          >
                            {callPrev.text}
                          </p>
                        );
                      }
                      const specialPrev = getSpecialMessagePreview(conv.lastMessageText, language);
                      return (
                        <p
                          className={`text-xs truncate ${
                            unread > 0
                              ? 'font-medium text-[#141413] dark:text-[#E5E4DE]'
                              : 'text-[#6E6E68] dark:text-[#9A9A92]'
                          }`}
                        >
                          {conv.lastMessageSenderId === currentUser.uid ? t('sidebar.youPrefix') : ''}
                          {specialPrev || conv.lastMessageText || t('sidebar.startConversation')}
                        </p>
                      );
                    })()}
                    <div className="flex items-center gap-1 shrink-0">
                      {unread > 0 && (
                        <span className="min-w-4.5 h-4.5 px-1.5 rounded-full bg-[#2563EB] dark:bg-[#3B82F6] text-white text-[10px] font-mono font-semibold flex items-center justify-center tabular-nums">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                      {showHiddenList && isHidden && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleHide(conv.id, false);
                          }}
                          title={t('hidden.unhideChat')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#2563EB]/12 hover:bg-[#2563EB]/20 text-[#2563EB] dark:text-[#60A5FA] text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Eye className="w-3 h-3" />
                          <span>{t('hidden.unhideShort')}</span>
                        </button>
                      )}
                      {!isLockedHidden && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuConvId(menuOpen ? null : conv.id);
                          }}
                          aria-label={t('sidebar.convActions')}
                          className={`p-1 rounded-lg text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#E4E4E0]/70 dark:hover:bg-[#2C2C28] transition-opacity cursor-pointer ${
                            menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {menuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-2 top-10 z-40 w-44 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-xl p-1 animate-chatly-in"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuConvId(null);
                        onTogglePin(conv.id, !isPinned);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                    >
                      {isPinned ? (
                        <>
                          <PinOff className="w-3.5 h-3.5 text-[#6E6E68]" />
                          <span>{t('sidebar.unpinChat')}</span>
                        </>
                      ) : (
                        <>
                          <Pin className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                          <span>{t('sidebar.pinChat')}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuConvId(null);
                        onToggleArchive(conv.id, !isArchived);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                    >
                      {isArchived ? (
                        <>
                          <ArchiveRestore className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>{t('sidebar.unarchiveChat')}</span>
                        </>
                      ) : (
                        <>
                          <Archive className="w-3.5 h-3.5 text-[#6E6E68]" />
                          <span>{t('sidebar.archiveChat')}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuConvId(null);
                        onToggleHide(conv.id, !hiddenMap[conv.id]);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                    >
                      {hiddenMap[conv.id] ? (
                        <>
                          <Eye className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                          <span>{t('hidden.unhideChat')}</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5 text-[#6E6E68]" />
                          <span>{t('hidden.hideChat')}</span>
                        </>
                      )}
                    </button>
                    <div className="px-2.5 pt-2 pb-1.5 border-t border-[#EFEFEC] dark:border-[#242421] mt-1">
                      <p className="text-[10px] font-medium text-[#85847E] dark:text-[#9A9A92] flex items-center gap-1 mb-1.5">
                        <Tag className="w-3 h-3" />
                        <span>{t('label.menuTitle')}</span>
                      </p>
                      <div className="flex items-center gap-1.5">
                        {CONVERSATION_LABELS.map((lbl) => {
                          const selected = labelMap[conv.id] === lbl.id;
                          return (
                            <button
                              key={lbl.id}
                              type="button"
                              title={t(lbl.labelKey)}
                              onClick={() => {
                                setMenuConvId(null);
                                onChangeLabel(conv.id, selected ? '' : lbl.id);
                              }}
                              className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform cursor-pointer ${lbl.dotClass} ${
                                selected
                                  ? 'ring-2 ring-offset-1 ring-[#141413] dark:ring-[#F5F4F0] scale-110'
                                  : 'opacity-75 hover:opacity-100'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                    {conv.type === 'direct' && onReportUser && (() => {
                      const partnerUid = conv.participants.find((id) => id !== currentUser.uid);
                      const partner = partnerUid ? profilesMap[partnerUid] : undefined;
                      if (!partner || partner.uid === currentUser.uid) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuConvId(null);
                            onReportUser(partner, conv.id);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>{t('details.reportUser')}</span>
                        </button>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Quick-Compose Footer */}
      <div className="p-2.5 border-t border-[#EFEFEC] dark:border-[#232320] grid grid-cols-2 gap-2 shrink-0 bg-[#FAFAF8] dark:bg-[#111110]">
        <button
          type="button"
          onClick={() => onOpenNewMessage()}
          className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] hover:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white dark:text-[#141413] dark:hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <SquarePen className="w-3.5 h-3.5" />
          {t('sidebar.newChat')}
        </button>
        <button
          type="button"
          onClick={onOpenCreateGroup}
          className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <Users className="w-3.5 h-3.5" />
          {t('sidebar.newGroup')}
        </button>
      </div>
    </aside>
  );
}
