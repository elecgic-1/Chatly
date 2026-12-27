import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Lock, Minus, Pin, PinOff, Square, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';
import { hasAppLockPin, setAppLocked, subscribeAppLockChange } from '../../utils/appLock';
import { ChatlyLogo } from './ChatlyLogo';

export function hasDesktopWindowControls(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.chatlyDesktop?.windowMinimize) &&
    !window.location.pathname.startsWith('/call')
  );
}

export function DesktopTitleBar() {
  const { firebaseUser } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [isMaximized, setIsMaximized] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pinConfigured, setPinConfigured] = useState(() => hasAppLockPin());
  const enabled = hasDesktopWindowControls();

  useEffect(() => {
    if (!enabled) return;
    document.documentElement.classList.add('has-desktop-titlebar');
    return () => {
      document.documentElement.classList.remove('has-desktop-titlebar');
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    window.chatlyDesktop
      ?.isWindowMaximized?.()
      .then((val) => {
        if (active) setIsMaximized(Boolean(val));
      })
      .catch(() => {});
    const unsubMax = window.chatlyDesktop?.onWindowMaximizedChange?.((max) => {
      if (active) setIsMaximized(Boolean(max));
    });
    window.chatlyDesktop
      ?.getAlwaysOnTop?.()
      .then((val) => {
        if (active) setAlwaysOnTop(Boolean(val));
      })
      .catch(() => {});
    const unsubPin = window.chatlyDesktop?.onAlwaysOnTopChange?.((val) => {
      if (active) setAlwaysOnTop(Boolean(val));
    });
    const unsubLock = subscribeAppLockChange(() => {
      setPinConfigured(hasAppLockPin());
    });
    return () => {
      active = false;
      unsubMax?.();
      unsubPin?.();
      unsubLock();
    };
  }, [enabled]);

  if (!enabled) return null;

  const handleLockClick = () => {
    if (!firebaseUser) return;
    if (hasAppLockPin()) {
      setAppLocked(true);
    } else {
      showToast(t('appLock.setupPinToast'), 'info');
      navigate('/settings/privacy');
    }
  };

  return (
    <div
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      className="relative z-[250] h-8 shrink-0 flex items-center justify-between pl-3 bg-[#E5E5E0] dark:bg-[#141413] border-b border-[#D8D8D2] dark:border-[#242421] text-[#141413] dark:text-[#F5F4F0] select-none"
    >
      <div className="flex items-center gap-2 min-w-0 pointer-events-none">
        <ChatlyLogo size="sm" showText={false} className="[&_svg]:w-4.5 [&_svg]:h-4.5" />
        <span className="font-display text-xs font-semibold tracking-tight truncate">
          EChatly
        </span>
      </div>

      <div
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        className="flex items-stretch h-full shrink-0"
      >
        {firebaseUser && (
          <button
            type="button"
            onClick={handleLockClick}
            title={
              pinConfigured
                ? t('appLock.lockShortcutTooltip')
                : t('appLock.setupPinTooltip')
            }
            aria-label={
              pinConfigured
                ? t('appLock.lockShortcutTooltip')
                : t('appLock.setupPinTooltip')
            }
            className={`w-10 h-full inline-flex items-center justify-center transition-colors cursor-pointer ${
              pinConfigured
                ? 'text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#D8D8D2] dark:hover:bg-[#232320]'
                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#D8D8D2] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
          </button>
        )}

        {window.chatlyDesktop?.setAlwaysOnTop && (
          <button
            type="button"
            onClick={() => {
              const next = !alwaysOnTop;
              setAlwaysOnTop(next);
              window.chatlyDesktop
                ?.setAlwaysOnTop?.(next)
                .then((saved) => setAlwaysOnTop(Boolean(saved)))
                .catch(() => setAlwaysOnTop(!next));
            }}
            title={alwaysOnTop ? t('window.unpinOnTop') : t('window.pinOnTop')}
            aria-label={alwaysOnTop ? t('window.unpinOnTop') : t('window.pinOnTop')}
            aria-pressed={alwaysOnTop}
            className={`w-10 h-full inline-flex items-center justify-center transition-colors cursor-pointer ${
              alwaysOnTop
                ? 'bg-[#2563EB]/12 dark:bg-[#3B82F6]/18 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/20'
                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#D8D8D2] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
            }`}
          >
            {alwaysOnTop ? (
              <PinOff className="w-3.5 h-3.5" />
            ) : (
              <Pin className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => window.chatlyDesktop?.windowMinimize?.()}
          title={t('window.minimize')}
          aria-label={t('window.minimize')}
          className="w-11 h-full inline-flex items-center justify-center text-[#575652] dark:text-[#B4B3AC] hover:bg-[#D8D8D2] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => window.chatlyDesktop?.windowMaximizeToggle?.()}
          title={isMaximized ? t('window.restore') : t('window.maximize')}
          aria-label={isMaximized ? t('window.restore') : t('window.maximize')}
          className="w-11 h-full inline-flex items-center justify-center text-[#575652] dark:text-[#B4B3AC] hover:bg-[#D8D8D2] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
        >
          {isMaximized ? (
            <Copy className="w-3 h-3 rotate-90" />
          ) : (
            <Square className="w-3 h-3" />
          )}
        </button>

        <button
          type="button"
          onClick={() => window.chatlyDesktop?.windowClose?.()}
          title={t('window.close')}
          aria-label={t('window.close')}
          className="w-11 h-full inline-flex items-center justify-center text-[#575652] dark:text-[#B4B3AC] hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
