import { useMemo, useState } from 'react';
import { Search, Smile, Sparkles } from 'lucide-react';
import {
  STICKER_CATALOG,
  STICKER_PACKS,
  type StickerPackId,
} from '../../utils/specialMessages';
import { useLanguage } from '../../contexts/LanguageContext';

interface EmojiEntry {
  char: string;
  keywords: string;
  group: 'Popular' | 'Smileys' | 'Gestures' | 'Celebration' | 'Objects';
}

const EMOJI_CATALOG: EmojiEntry[] = [
  { char: '👍', keywords: 'thumbs up like yes ok good approve', group: 'Popular' },
  { char: '❤️', keywords: 'heart love red like care', group: 'Popular' },
  { char: '😂', keywords: 'laugh haha funny tears joy lol', group: 'Popular' },
  { char: '😮', keywords: 'wow surprised shocked omg', group: 'Popular' },
  { char: '😢', keywords: 'sad cry tear upset', group: 'Popular' },
  { char: '🙏', keywords: 'please pray thanks thank you namaste', group: 'Popular' },
  { char: '🔥', keywords: 'fire hot lit flame awesome', group: 'Popular' },
  { char: '🎉', keywords: 'party celebrate congrats tada', group: 'Popular' },
  { char: '👏', keywords: 'clap applause bravo congrats', group: 'Popular' },
  { char: '💯', keywords: '100 hundred perfect agree', group: 'Popular' },
  { char: '✨', keywords: 'sparkle magic shine star', group: 'Popular' },
  { char: '🚀', keywords: 'rocket launch fast ship go', group: 'Popular' },

  { char: '😀', keywords: 'smile happy grin', group: 'Smileys' },
  { char: '😁', keywords: 'grin teeth happy smile', group: 'Smileys' },
  { char: '😅', keywords: 'sweat nervous laugh phew', group: 'Smileys' },
  { char: '🤣', keywords: 'rofl laugh floor hilarious', group: 'Smileys' },
  { char: '😊', keywords: 'blush smile warm happy', group: 'Smileys' },
  { char: '😇', keywords: 'angel innocent halo', group: 'Smileys' },
  { char: '😉', keywords: 'wink flirt playful', group: 'Smileys' },
  { char: '😍', keywords: 'heart eyes love crush', group: 'Smileys' },
  { char: '🥰', keywords: 'hearts love adore cute', group: 'Smileys' },
  { char: '😘', keywords: 'kiss blow love', group: 'Smileys' },
  { char: '😎', keywords: 'cool sunglasses chill', group: 'Smileys' },
  { char: '🤓', keywords: 'nerd glasses smart geek', group: 'Smileys' },
  { char: '🥳', keywords: 'party birthday hat celebrate', group: 'Smileys' },
  { char: '🤔', keywords: 'think hmm wonder question', group: 'Smileys' },
  { char: '🤗', keywords: 'hug warm embrace', group: 'Smileys' },
  { char: '😴', keywords: 'sleep tired zzz nap', group: 'Smileys' },
  { char: '🤯', keywords: 'mind blown shocked explode', group: 'Smileys' },
  { char: '😭', keywords: 'sob crying sad loud', group: 'Smileys' },

  { char: '👋', keywords: 'wave hello hi bye', group: 'Gestures' },
  { char: '👌', keywords: 'ok perfect nice', group: 'Gestures' },
  { char: '✌️', keywords: 'peace victory two', group: 'Gestures' },
  { char: '🤞', keywords: 'fingers crossed luck hope', group: 'Gestures' },
  { char: '🤙', keywords: 'call me shaka hang loose', group: 'Gestures' },
  { char: '👎', keywords: 'thumbs down no dislike', group: 'Gestures' },
  { char: '🙌', keywords: 'hands up hooray praise', group: 'Gestures' },
  { char: '🤝', keywords: 'handshake deal agree', group: 'Gestures' },
  { char: '💪', keywords: 'muscle strong power flex', group: 'Gestures' },
  { char: '🫶', keywords: 'heart hands love care', group: 'Gestures' },
  { char: '🫡', keywords: 'salute respect yes sir', group: 'Gestures' },
  { char: '👀', keywords: 'eyes look watch see', group: 'Gestures' },

  { char: '💜', keywords: 'purple heart love', group: 'Celebration' },
  { char: '💙', keywords: 'blue heart love', group: 'Celebration' },
  { char: '💚', keywords: 'green heart love', group: 'Celebration' },
  { char: '🌟', keywords: 'star glow bright', group: 'Celebration' },
  { char: '🏆', keywords: 'trophy win champion award', group: 'Celebration' },
  { char: '🎂', keywords: 'cake birthday party', group: 'Celebration' },
  { char: '🎶', keywords: 'music notes song', group: 'Celebration' },
  { char: '☀️', keywords: 'sun morning bright weather', group: 'Celebration' },
  { char: '🌙', keywords: 'moon night sleep', group: 'Celebration' },
  { char: '⚡', keywords: 'lightning bolt fast energy', group: 'Celebration' },

  { char: '💬', keywords: 'chat bubble message talk', group: 'Objects' },
  { char: '📷', keywords: 'camera photo picture', group: 'Objects' },
  { char: '🎥', keywords: 'video camera movie call', group: 'Objects' },
  { char: '🎙️', keywords: 'mic microphone voice audio', group: 'Objects' },
  { char: '🎧', keywords: 'headphones music listen', group: 'Objects' },
  { char: '💻', keywords: 'laptop computer work code', group: 'Objects' },
  { char: '📅', keywords: 'calendar date schedule', group: 'Objects' },
  { char: '📌', keywords: 'pin pushpin bookmark', group: 'Objects' },
  { char: '✅', keywords: 'check done yes complete', group: 'Objects' },
  { char: '☕', keywords: 'coffee tea cafe break', group: 'Objects' },
  { char: '🍕', keywords: 'pizza food lunch dinner', group: 'Objects' },
  { char: '🎯', keywords: 'target goal bullseye focus', group: 'Objects' },
];

const GROUPS: Array<EmojiEntry['group']> = [
  'Popular',
  'Smileys',
  'Gestures',
  'Celebration',
  'Objects',
];

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];

interface EmojiPickerPopoverProps {
  onSelect: (emoji: string) => void;
  onSelectSticker?: (stickerId: string) => void;
  onClose?: () => void;
}

export function EmojiPickerPopover({
  onSelect,
  onSelectSticker,
  onClose,
}: EmojiPickerPopoverProps) {
  const { language, t } = useLanguage();
  const isVi = language === 'vi';
  const [mode, setMode] = useState<'emoji' | 'sticker'>('emoji');
  const [activeTab, setActiveTab] = useState<EmojiEntry['group']>('Popular');
  const [activePack, setActivePack] = useState<StickerPackId>('greetings');
  const [filter, setFilter] = useState('');

  const visibleEmojis = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (q) {
      return EMOJI_CATALOG.filter(
        (entry) => entry.keywords.includes(q) || entry.char === q
      );
    }
    return EMOJI_CATALOG.filter((entry) => entry.group === activeTab);
  }, [activeTab, filter]);

  const visibleStickers = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (q) {
      return STICKER_CATALOG.filter(
        (s) =>
          s.labelEn.toLowerCase().includes(q) ||
          s.labelVi.toLowerCase().includes(q) ||
          s.emoji === q
      );
    }
    return STICKER_CATALOG.filter((s) => s.pack === activePack);
  }, [activePack, filter]);

  return (
    <div className="w-[min(19.5rem,calc(100vw-2.5rem))] rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] shadow-xl p-3 z-40 animate-chatly-in">
      {onSelectSticker && (
        <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#F4F4F0] dark:bg-[#0F0F0E] mb-2.5">
          <button
            type="button"
            onClick={() => {
              setMode('emoji');
              setFilter('');
            }}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'emoji'
                ? 'bg-[#FFFFFF] dark:bg-[#1E1E1B] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
            }`}
          >
            <Smile className="w-3.5 h-3.5" />
            <span>Emoji</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('sticker');
              setFilter('');
            }}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'sticker'
                ? 'bg-[#FFFFFF] dark:bg-[#1E1E1B] text-[#2563EB] dark:text-[#60A5FA] shadow-xs'
                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t('sticker.tab')}</span>
          </button>
        </div>
      )}

      <div className="relative mb-2.5">
        <Search className="w-3.5 h-3.5 text-[#9A9A92] absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={
            mode === 'sticker' ? t('sticker.searchPlaceholder') : t('sticker.emojiSearchPlaceholder')
          }
          className="w-full rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] pl-8 pr-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
        />
      </div>

      {mode === 'sticker' && onSelectSticker ? (
        <>
          {!filter.trim() && (
            <div className="flex items-center gap-1 mb-2 border-b border-[#E4E4E0] dark:border-[#282825] pb-1.5 overflow-x-auto">
              {STICKER_PACKS.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => setActivePack(pack.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activePack === pack.id
                      ? 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  <span>{pack.icon}</span>
                  <span>{isVi ? pack.labelVi : pack.labelEn}</span>
                </button>
              ))}
            </div>
          )}

          {visibleStickers.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#9A9A92]">{t('sticker.empty')}</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-0.5">
              {visibleStickers.map((sticker) => (
                <button
                  key={sticker.id}
                  type="button"
                  onClick={() => {
                    onSelectSticker(sticker.id);
                    onClose?.();
                  }}
                  className={`group/stk rounded-2xl border bg-gradient-to-br ${sticker.bgClass} ${sticker.borderClass} px-2.5 py-2.5 flex flex-col items-center justify-center gap-1 transition-transform hover:scale-[1.03] active:scale-95 cursor-pointer shadow-xs`}
                >
                  <span className="text-3xl leading-none drop-shadow-xs transition-transform group-hover/stk:scale-110">
                    {sticker.emoji}
                  </span>
                  <span
                    className={`text-[11px] font-bold tracking-tight text-center leading-tight ${sticker.textClass}`}
                  >
                    {isVi ? sticker.labelVi : sticker.labelEn}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          {!filter.trim() && (
            <div className="flex items-center gap-1 mb-2 border-b border-[#E4E4E0] dark:border-[#282825] pb-1.5 overflow-x-auto">
              {GROUPS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === tab
                      ? 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          )}

          {visibleEmojis.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#9A9A92]">No matching emojis.</p>
          ) : (
            <div className="grid grid-cols-6 gap-1 max-h-44 overflow-y-auto">
              {visibleEmojis.map((entry, idx) => (
                <button
                  key={`${entry.char}-${idx}`}
                  type="button"
                  title={entry.keywords.split(' ')[0]}
                  onClick={() => {
                    onSelect(entry.char);
                    onClose?.();
                  }}
                  className="h-9 rounded-lg hover:bg-[#EFEFEC] dark:hover:bg-[#232320] flex items-center justify-center text-lg transition-transform active:scale-95 cursor-pointer"
                >
                  {entry.char}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
