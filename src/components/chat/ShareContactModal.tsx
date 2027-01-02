import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Contact, Loader2, Search, Send, X } from 'lucide-react';
import { Avatar } from '../common/Avatar';
import { searchUsers } from '../../services/users/userService';
import type { FriendRecord, UserPublicProfile } from '../../types/chatly';
import { useLanguage } from '../../contexts/LanguageContext';

interface ShareContactModalProps {
  open: boolean;
  currentUser: UserPublicProfile;
  friends: FriendRecord[];
  excludedUids?: string[];
  onSendCard: (contact: {
    uid: string;
    displayName: string;
    username: string;
    avatar?: string;
  }) => Promise<void>;
  onClose: () => void;
}

export function ShareContactModal({
  open,
  currentUser,
  friends,
  excludedUids = [],
  onSendCard,
  onClose,
}: ShareContactModalProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserPublicProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const [sendingUid, setSendingUid] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      setSendingUid(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const list = await searchUsers(trimmed, currentUser.uid);
        if (!cancelled) setResults(list);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, currentUser.uid]);

  if (!open) return null;

  const excludedSet = new Set(excludedUids);
  const eligibleFriends = friends.filter((f) => !excludedSet.has(f.uid));
  const q = query.trim().toLowerCase();
  const filteredFriends = q
    ? eligibleFriends.filter(
        (f) =>
          f.displayName.toLowerCase().includes(q) ||
          f.username.toLowerCase().includes(q)
      )
    : eligibleFriends;

  const friendUidSet = new Set(filteredFriends.map((f) => f.uid));
  const extraUsers =
    q.length >= 2
      ? results.filter((u) => !excludedSet.has(u.uid) && !friendUidSet.has(u.uid))
      : [];

  const handlePick = async (contact: {
    uid: string;
    displayName: string;
    username: string;
    avatar?: string;
  }) => {
    if (sendingUid) return;
    setSendingUid(contact.uid);
    try {
      await onSendCard(contact);
      onClose();
    } finally {
      setSendingUid(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-2xl overflow-hidden animate-chatly-in"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E4E4E0] dark:border-[#282825]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center">
              <Contact className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('contactCard.modalTitle')}
              </h2>
              <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                {t('contactCard.modalDesc')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.cancel')}
            className="p-1.5 rounded-lg text-[#6E6E68] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#9A9A92] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('contactCard.searchPlaceholder')}
              className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] pl-9 pr-3 py-2 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
            />
          </div>

          <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5">
            {filteredFriends.length === 0 && extraUsers.length === 0 && !searching ? (
              <p className="py-8 text-center text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('contactCard.empty')}
              </p>
            ) : (
              <>
                {filteredFriends.length > 0 && (
                  <p className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-[#85847E] dark:text-[#9A9A92]">
                    {t('contactCard.friendsHeader')}
                  </p>
                )}
                {filteredFriends.map((f) => (
                  <button
                    key={f.uid}
                    type="button"
                    disabled={Boolean(sendingUid)}
                    onClick={() =>
                      void handlePick({
                        uid: f.uid,
                        displayName: f.displayName,
                        username: f.username,
                        avatar: f.avatar,
                      })
                    }
                    className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#232320] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={f.avatar} name={f.displayName} size="sm" />
                      <div className="min-w-0 text-left">
                        <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                          {f.displayName}
                        </p>
                        <p className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] truncate">
                          @{f.username}
                        </p>
                      </div>
                    </div>
                    {sendingUid === f.uid ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                    ) : (
                      <Send className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                    )}
                  </button>
                ))}

                {extraUsers.length > 0 && (
                  <>
                    <p className="px-2 pt-2 pb-0.5 text-[11px] font-medium text-[#85847E] dark:text-[#9A9A92]">
                      {t('contactCard.othersHeader')}
                    </p>
                    {extraUsers.map((u) => (
                      <button
                        key={u.uid}
                        type="button"
                        disabled={Boolean(sendingUid)}
                        onClick={() =>
                          void handlePick({
                            uid: u.uid,
                            displayName: u.displayName,
                            username: u.username,
                            avatar: u.avatar,
                          })
                        }
                        className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#232320] transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={u.avatar} name={u.displayName} size="sm" />
                          <div className="min-w-0 text-left">
                            <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0] truncate">
                              {u.displayName}
                            </p>
                            <p className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] truncate">
                              @{u.username}
                            </p>
                          </div>
                        </div>
                        {sendingUid === u.uid ? (
                          <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                        ) : (
                          <Send className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                        )}
                      </button>
                    ))}
                  </>
                )}

                {searching && (
                  <div className="py-3 flex justify-center">
                    <Loader2 className="w-4 h-4 animate-spin text-[#9A9A92]" />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
