import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { Loader2, MessageSquareText, Search, X } from 'lucide-react';
import { db } from '../../services/firebase/config';
import { useLanguage } from '../../contexts/LanguageContext';
import { Avatar } from '../common/Avatar';
import { formatConversationTime } from '../../utils/validation';
import type { ChatMessage, Conversation, UserPublicProfile } from '../../types/chatly';

interface GlobalSearchResult {
  conversationId: string;
  conversationTitle: string;
  conversationAvatar?: string;
  isGroup: boolean;
  messageId: string;
  senderName: string;
  content: string;
  createdAt?: ChatMessage['createdAt'];
}

interface GlobalSearchModalProps {
  open: boolean;
  currentUid: string;
  conversations: Conversation[];
  profilesMap: Record<string, UserPublicProfile>;
  hiddenMap: Record<string, boolean>;
  onSelectResult: (conversationId: string) => void;
  onClose: () => void;
}

export function GlobalSearchModal({
  open,
  currentUid,
  conversations,
  profilesMap,
  hiddenMap,
  onSelectResult,
  onClose,
}: GlobalSearchModalProps) {
  const { t } = useLanguage();
  const [queryText, setQueryText] = useState('');
  const [searching, setSearching] = useState(false);
  const [cachedMessages, setCachedMessages] = useState<GlobalSearchResult[] | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const searchableConversations = useMemo(
    () =>
      conversations
        .filter((c) => !hiddenMap[c.id] && !c.id.startsWith('mydoc_'))
        .slice(0, 12),
    [conversations, hiddenMap]
  );

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setCachedMessages(null);
      setQueryText('');
      return;
    }
    let cancelled = false;
    setSearching(true);

    const loadAll = async () => {
      const results: GlobalSearchResult[] = [];
      await Promise.allSettled(
        searchableConversations.map(async (conv) => {
          const snap = await getDocs(
            query(
              collection(db, 'conversations', conv.id, 'messages'),
              orderBy('createdAt', 'desc'),
              limit(80)
            )
          );
          const isGroup = conv.type === 'group';
          const partnerUid = isGroup
            ? undefined
            : conv.participants.find((id) => id !== currentUid);
          const partner = partnerUid ? profilesMap[partnerUid] : undefined;
          const title = isGroup
            ? conv.groupName || t('chat.groupChat')
            : (partnerUid && conv.nicknames?.[partnerUid]) ||
              partner?.displayName ||
              t('chat.chatlyUser');
          const avatar = isGroup ? conv.groupAvatar : partner?.avatar;

          for (const d of snap.docs) {
            const data = d.data() as Omit<ChatMessage, 'id'>;
            if (data.unsent) continue;
            const text = (data.content || '').trim();
            const fileName = data.attachments?.[0]?.name || '';
            const searchable = text || fileName;
            if (!searchable) continue;
            if (
              text.startsWith('STICKER_EVENT::') ||
              text.startsWith('CONTACT_CARD::') ||
              text.startsWith('REMINDER_EVENT::')
            ) {
              continue;
            }
            results.push({
              conversationId: conv.id,
              conversationTitle: title,
              conversationAvatar: avatar,
              isGroup,
              messageId: d.id,
              senderName: data.senderName || '',
              content: text ? (fileName ? `${text} · ${fileName}` : text) : fileName,
              createdAt: data.createdAt,
            });
          }
        })
      );

      results.sort(
        (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
      );
      if (!cancelled) {
        setCachedMessages(results);
        setSearching(false);
      }
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [open, searchableConversations.map((c) => c.id).join(',')]);

  const matches = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q || !cachedMessages) return [];
    return cachedMessages
      .filter(
        (r) =>
          r.content.toLowerCase().includes(q) ||
          r.conversationTitle.toLowerCase().includes(q) ||
          r.senderName.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [queryText, cachedMessages]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-start justify-center pt-[10vh] bg-[#0C0C0B]/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] shadow-2xl overflow-hidden animate-chatly-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#EFEFEC] dark:border-[#232320]">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={t('globalSearch.placeholder')}
            className="flex-1 min-w-0 bg-transparent text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none"
          />
          {searching && <Loader2 className="w-4 h-4 animate-spin text-[#85847E] shrink-0" />}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-[#6E6E68] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2 space-y-1">
          {!queryText.trim() ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <MessageSquareText className="w-7 h-7 text-[#9A9A92] mx-auto" />
              <p className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                {t('globalSearch.hint', { count: searchableConversations.length })}
              </p>
            </div>
          ) : searching && !cachedMessages ? (
            <div className="py-10 text-center text-xs text-[#85847E]">
              {t('globalSearch.loading')}
            </div>
          ) : matches.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#85847E]">
              {t('globalSearch.empty')}
            </div>
          ) : (
            matches.map((item) => (
              <button
                key={`${item.conversationId}_${item.messageId}`}
                type="button"
                onClick={() => {
                  onSelectResult(item.conversationId);
                  onClose();
                }}
                className="w-full flex items-start gap-3 p-2.5 rounded-xl hover:bg-[#F4F4F1] dark:hover:bg-[#1E1E1B] text-left transition-colors cursor-pointer"
              >
                <Avatar
                  src={item.conversationAvatar}
                  name={item.conversationTitle}
                  size="sm"
                  isGroup={item.isGroup}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                      {item.conversationTitle}
                    </span>
                    <span className="font-mono text-[10px] text-[#85847E] tabular-nums shrink-0">
                      {formatConversationTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] line-clamp-2 mt-0.5 break-words">
                    {item.senderName ? (
                      <span className="font-medium text-[#3E3E39] dark:text-[#D5D4CE]">
                        {item.senderName}:{' '}
                      </span>
                    ) : null}
                    {item.content}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
