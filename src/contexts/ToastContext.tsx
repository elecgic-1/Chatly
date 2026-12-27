import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { Avatar } from '../components/common/Avatar';
import { useLanguage } from './LanguageContext';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastAvatar {
  src?: string | null;
  name: string;
  isGroup?: boolean;
}

export interface ToastOptions {
  avatar?: ToastAvatar;
  onClick?: () => void;
  durationMs?: number;
}

interface ToastItem {
  id: string;
  title: string;
  description?: string;
  kind: ToastKind;
  avatar?: ToastAvatar;
  onClick?: () => void;
  durationMs: number;
}

interface ToastContextValue {
  showToast: (
    title: string,
    kind?: ToastKind,
    description?: string,
    options?: ToastOptions
  ) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

function ToastItemCard({
  toast,
  onDismiss,
  onPauseTimer,
  onResumeTimer,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
  onPauseTimer: (id: string) => void;
  onResumeTimer: (id: string, ms: number) => void;
}) {
  const { language } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const titleRef = useRef<HTMLParagraphElement | null>(null);
  const descRef = useRef<HTMLParagraphElement | null>(null);

  useLayoutEffect(() => {
    if (expanded) return;

    const measure = () => {
      const tEl = titleRef.current;
      const dEl = descRef.current;
      const titleOverflow = Boolean(tEl && tEl.scrollWidth > tEl.clientWidth + 1);
      const descOverflow = Boolean(dEl && dEl.scrollHeight > dEl.clientHeight + 1);
      setIsTruncated(titleOverflow || descOverflow);
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    if (titleRef.current) ro.observe(titleRef.current);
    if (descRef.current) ro.observe(descRef.current);
    return () => ro.disconnect();
  }, [toast.title, toast.description, expanded]);

  const handleToggleExpand = (e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded((prev) => {
      const next = !prev;
      if (next) {
        onPauseTimer(toast.id);
      } else {
        onResumeTimer(toast.id, toast.durationMs);
      }
      return next;
    });
  };

  return (
    <div
      role="status"
      onClick={() => {
        if (toast.onClick) {
          toast.onClick();
          onDismiss(toast.id);
        }
      }}
      className={`pointer-events-auto flex items-start gap-3 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] px-4 py-3 shadow-lg text-[#141413] dark:text-[#F5F4F0] animate-chatly-in ${
        toast.onClick ? 'cursor-pointer hover:border-[#2563EB]/45 transition-colors' : ''
      }`}
    >
      {toast.avatar ? (
        <Avatar
          src={toast.avatar.src}
          name={toast.avatar.name}
          size="sm"
          isGroup={toast.avatar.isGroup}
          className="shrink-0 mt-0.5"
        />
      ) : (
        <>
          {toast.kind === 'success' && (
            <CheckCircle2 className="w-4.5 h-4.5 text-[#16A34A] shrink-0 mt-0.5" />
          )}
          {toast.kind === 'error' && (
            <AlertCircle className="w-4.5 h-4.5 text-[#DC2626] shrink-0 mt-0.5" />
          )}
          {toast.kind === 'info' && (
            <Info className="w-4.5 h-4.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
          )}
        </>
      )}
      <div className="flex-1 min-w-0">
        <p
          ref={titleRef}
          className={`text-sm font-semibold leading-snug ${
            expanded ? 'break-words whitespace-pre-wrap' : 'truncate'
          }`}
        >
          {toast.title}
        </p>
        {toast.description && (
          <p
            ref={descRef}
            className={`text-xs text-[#575652] dark:text-[#B4B3AC] mt-0.5 leading-relaxed ${
              expanded ? 'break-words whitespace-pre-wrap' : 'line-clamp-2'
            }`}
          >
            {toast.description}
          </p>
        )}
        {(isTruncated || expanded) && (
          <button
            type="button"
            onClick={handleToggleExpand}
            className="mt-1 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
          >
            {expanded
              ? language === 'vi'
                ? 'Thu gọn'
                : 'Show less'
              : language === 'vi'
                ? 'Xem thêm'
                : 'Read more'}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss(toast.id);
        }}
        aria-label="Dismiss notification"
        className="p-1 rounded-lg text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    },
    [clearTimer]
  );

  const scheduleTimer = useCallback(
    (id: string, ms: number) => {
      clearTimer(id);
      const timer = window.setTimeout(() => {
        dismiss(id);
      }, ms);
      timersRef.current.set(id, timer);
    },
    [clearTimer, dismiss]
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  const showToast = useCallback(
    (title: string, kind: ToastKind = 'info', description?: string, options?: ToastOptions) => {
      const id = crypto.randomUUID();
      const durationMs = options?.durationMs ?? 4500;
      setToasts((prev) => [
        ...prev.slice(-3),
        {
          id,
          title,
          kind,
          description,
          avatar: options?.avatar,
          onClick: options?.onClick,
          durationMs,
        },
      ]);
      scheduleTimer(id, durationMs);
    },
    [scheduleTimer]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-4 z-50 flex flex-col gap-2 w-[calc(100vw-1.5rem)] max-w-sm pointer-events-none"
      >
        {toasts.map((toast) => (
          <ToastItemCard
            key={toast.id}
            toast={toast}
            onDismiss={dismiss}
            onPauseTimer={clearTimer}
            onResumeTimer={scheduleTimer}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
