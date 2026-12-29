import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, Loader2, X } from 'lucide-react';
import type { ReminderRepeat } from '../../utils/specialMessages';
import { useLanguage } from '../../contexts/LanguageContext';

interface CreateReminderModalProps {
  open: boolean;
  onCreate: (data: {
    title: string;
    dueAt: number;
    note?: string;
    repeat: ReminderRepeat;
  }) => Promise<void>;
  onClose: () => void;
}

function toLocalDateTimeInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CreateReminderModal({ open, onCreate, onClose }: CreateReminderModalProps) {
  const { t } = useLanguage();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [repeat, setRepeat] = useState<ReminderRepeat>('none');
  const [dateTimeVal, setDateTimeVal] = useState(() => toLocalDateTimeInput(Date.now() + 3600_000));
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle('');
      setNote('');
      setRepeat('none');
      setDateTimeVal(toLocalDateTimeInput(Date.now() + 3600_000));
      setError('');
      setSubmitting(false);
    }
  }, [open]);

  if (!open) return null;

  const applyPreset = (preset: '15m' | '1h' | 'tonight' | 'tomorrow') => {
    const now = new Date();
    let target: Date;
    if (preset === '15m') {
      target = new Date(now.getTime() + 15 * 60_000);
    } else if (preset === '1h') {
      target = new Date(now.getTime() + 60 * 60_000);
    } else if (preset === 'tonight') {
      target = new Date(now);
      target.setHours(20, 0, 0, 0);
      if (target.getTime() <= now.getTime() + 60_000) {
        target.setDate(target.getDate() + 1);
      }
    } else {
      target = new Date(now);
      target.setDate(target.getDate() + 1);
      target.setHours(9, 0, 0, 0);
    }
    setDateTimeVal(toLocalDateTimeInput(target.getTime()));
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError(t('reminder.titleRequired'));
      return;
    }
    const parsedMs = Date.parse(dateTimeVal);
    if (!Number.isFinite(parsedMs) || parsedMs <= Date.now() + 10_000) {
      setError(t('reminder.futureRequired'));
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await onCreate({
        title: cleanTitle,
        dueAt: parsedMs,
        note: note.trim() || undefined,
        repeat,
      });
      onClose();
    } catch (err: unknown) {
      setError((err as Error)?.message || t('common.error'));
    } finally {
      setSubmitting(false);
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
            <div className="w-8 h-8 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <BellRing className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('reminder.modalTitle')}
              </h2>
              <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                {t('reminder.modalDesc')}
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#575652] dark:text-[#B4B3AC]">
              {t('reminder.titleLabel')}
            </label>
            <input
              type="text"
              autoFocus
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('reminder.titlePlaceholder')}
              className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#575652] dark:text-[#B4B3AC]">
              {t('reminder.whenLabel')}
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  ['15m', t('reminder.preset15m')],
                  ['1h', t('reminder.preset1h')],
                  ['tonight', t('reminder.presetTonight')],
                  ['tomorrow', t('reminder.presetTomorrow')],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className="py-1.5 px-2 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB]/50 text-[11px] font-medium text-[#575652] dark:text-[#D5D4CE] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="datetime-local"
              value={dateTimeVal}
              onChange={(e) => setDateTimeVal(e.target.value)}
              className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm tabular-nums text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#575652] dark:text-[#B4B3AC]">
              {t('reminder.repeatLabel')}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['none', t('reminder.repeatNone')],
                  ['daily', t('reminder.repeatDaily')],
                  ['weekly', t('reminder.repeatWeekly')],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setRepeat(value)}
                  className={`py-1.5 px-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    repeat === value
                      ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:border-[#60A5FA] dark:bg-[#60A5FA]/15 dark:text-[#60A5FA]'
                      : 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#F7F7F5] dark:hover:bg-[#232320]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#575652] dark:text-[#B4B3AC]">
              {t('reminder.noteLabel')}
            </label>
            <textarea
              rows={2}
              maxLength={160}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('reminder.notePlaceholder')}
              className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm resize-none text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
            />
          </div>

          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-[#6E6E68] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t('reminder.createBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
