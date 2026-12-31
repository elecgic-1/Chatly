import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, X, Zap } from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';
import {
  loadQuickReplies,
  normalizeShortcut,
  saveQuickReplies,
  type QuickReplyItem,
} from '../../utils/quickReplies';

interface QuickRepliesModalProps {
  open: boolean;
  uid: string;
  onClose: () => void;
}

export function QuickRepliesModal({ open, uid, onClose }: QuickRepliesModalProps) {
  const { t, language } = useLanguage();
  const [items, setItems] = useState<QuickReplyItem[]>([]);
  const [shortcut, setShortcut] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setItems(loadQuickReplies(uid, language));
    setShortcut('');
    setText('');
    setError('');
  }, [open, uid, language]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleAdd = () => {
    const cleanKey = normalizeShortcut(shortcut);
    const cleanText = text.trim().slice(0, 1000);
    if (!cleanKey) {
      setError(t('qr.shortcutRequired'));
      return;
    }
    if (!cleanText) {
      setError(t('qr.textRequired'));
      return;
    }
    if (items.some((i) => i.shortcut === cleanKey)) {
      setError(t('qr.duplicateShortcut'));
      return;
    }
    const next = [
      ...items,
      { id: `qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, shortcut: cleanKey, text: cleanText },
    ];
    setItems(next);
    saveQuickReplies(uid, next);
    setShortcut('');
    setText('');
    setError('');
  };

  const handleDelete = (id: string) => {
    const next = items.filter((i) => i.id !== id);
    setItems(next);
    saveQuickReplies(uid, next);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-[#0C0C0B]/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] shadow-2xl overflow-hidden animate-chatly-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#EFEFEC] dark:border-[#232320]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('qr.title')}
              </h2>
              <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                {t('qr.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-[#6E6E68] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <div className="relative w-32 shrink-0">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-[#85847E]">
                  /
                </span>
                <input
                  type="text"
                  value={shortcut}
                  onChange={(e) => setShortcut(e.target.value)}
                  placeholder={t('qr.shortcutPlaceholder')}
                  maxLength={24}
                  className="w-full rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] pl-6 pr-2.5 py-2 text-xs font-mono text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/35"
                />
              </div>
              <input
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAdd();
                  }
                }}
                placeholder={t('qr.textPlaceholder')}
                maxLength={1000}
                className="flex-1 min-w-0 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] px-3 py-2 text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/35"
              />
              <button
                type="button"
                onClick={handleAdd}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {t('qr.addBtn')}
              </button>
            </div>
            {error && <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}
          </div>

          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
            {items.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#85847E]">{t('qr.empty')}</p>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FAFAF8] dark:bg-[#181816] px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="inline-block font-mono text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                      /{item.shortcut}
                    </span>
                    <p className="text-xs text-[#141413] dark:text-[#F5F4F0] break-words">
                      {item.text}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    aria-label={t('common.delete')}
                    className="p-1.5 rounded-lg text-[#85847E] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
