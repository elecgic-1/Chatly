import { useEffect, useState } from 'react';
import { X, Forward } from 'lucide-react';
import { Avatar } from '../common/Avatar';
import { useLanguage } from '../../contexts/LanguageContext';
import type { ChatMessage, Conversation, UserPublicProfile } from '../../types/chatly';

interface ForwardModalProps {
  message?: ChatMessage | null;
  messages?: ChatMessage[];
  conversations: Conversation[];
  profilesMap: Record<string, UserPublicProfile>;
  currentUid: string;
  onForward: (targetConversation: Conversation) => Promise<void>;
  onClose: () => void;
}

export function ForwardModal({
  message,
  messages,
  conversations,
  profilesMap,
  currentUid,
  onForward,
  onClose,
}: ForwardModalProps) {
  const { t } = useLanguage();
  const [sendingId, setSendingId] = useState<string | null>(null);
  const count = messages?.length || (message ? 1 : 0);

  useEffect(() => {
    if (count === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count, onClose]);

  if (count === 0) return null;

  const getTitle = (conv: Conversation) => {
    if (conv.type === 'group') return conv.groupName || t('chat.groupChat');
    const otherUid = conv.participants.find((id) => id !== currentUid);
    return (otherUid && profilesMap[otherUid]?.displayName) || t('modal.conversationFallback');
  };

  const getAvatar = (conv: Conversation) => {
    if (conv.type === 'group') return conv.groupAvatar;
    const otherUid = conv.participants.find((id) => id !== currentUid);
    return otherUid ? profilesMap[otherUid]?.avatar : undefined;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0C0B]/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-2xl overflow-hidden animate-chatly-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E4E4E0] dark:border-[#282825]">
          <div className="flex items-center gap-2 min-w-0">
            <Forward className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
            <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
              {t('modal.forwardTitle')}
              {count > 1 ? ` (${count})` : ''}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-3 space-y-1">
          {conversations.map((conv) => {
            const title = getTitle(conv);
            return (
              <div
                key={conv.id}
                className="flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#232320]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={getAvatar(conv)}
                    name={title}
                    size="sm"
                    isGroup={conv.type === 'group'}
                  />
                  <span className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                    {title}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={sendingId === conv.id}
                  onClick={async () => {
                    setSendingId(conv.id);
                    try {
                      await onForward(conv);
                      onClose();
                    } finally {
                      setSendingId(null);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] dark:bg-[#3B82F6] hover:opacity-90 text-white text-xs font-medium shrink-0 disabled:opacity-60 cursor-pointer"
                >
                  {sendingId === conv.id ? t('modal.sending') : t('modal.send')}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
