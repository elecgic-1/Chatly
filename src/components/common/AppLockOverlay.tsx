import { useEffect, useRef, useState } from 'react';
import { Lock, LogOut } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { logoutCurrentUser } from '../../services/auth/authService';
import {
  hasAppLockPin,
  isAppLocked,
  isAppLockSupported,
  removeAppLockPin,
  setAppLocked,
  subscribeAppLockChange,
  verifyAppLockPin,
} from '../../utils/appLock';
import { ChatlyLogo } from './ChatlyLogo';

export function AppLockOverlay() {
  const { firebaseUser } = useAuth();
  const { t } = useLanguage();
  const supported = isAppLockSupported();
  const [locked, setLocked] = useState(() => isAppLocked());
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!supported) return;
    return subscribeAppLockChange(() => {
      setLocked(isAppLocked());
    });
  }, [supported]);

  // Quick lock shortcut: Ctrl+L / Cmd+L (desktop app only) + Electron IPC trigger (close window / Lock button / Ctrl+L)
  useEffect(() => {
    if (!supported || !firebaseUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'l'
      ) {
        if (hasAppLockPin()) {
          e.preventDefault();
          setAppLocked(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const unsubDesktop = window.chatlyDesktop?.onQuickLock?.(() => {
      if (hasAppLockPin()) {
        setAppLocked(true);
      }
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubDesktop?.();
    };
  }, [supported, firebaseUser]);

  useEffect(() => {
    if (locked) {
      setPin('');
      setError('');
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [locked]);

  if (!supported || !firebaseUser || !locked || !hasAppLockPin()) {
    return null;
  }

  const handleUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (pin.length < 4 || checking) return;
    setChecking(true);
    setError('');
    try {
      const ok = await verifyAppLockPin(pin);
      if (ok) {
        setPin('');
        setAppLocked(false);
      } else {
        setError(t('appLock.wrongPin'));
        setPin('');
        inputRef.current?.focus();
      }
    } finally {
      setChecking(false);
    }
  };

  const handleForgotLogout = async () => {
    removeAppLockPin();
    await logoutCurrentUser().catch(() => {});
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-[#F7F7F5]/96 dark:bg-[#0C0C0B]/96 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xs rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] shadow-2xl p-6 text-center space-y-5 animate-chatly-in">
        <div className="flex flex-col items-center gap-3">
          <ChatlyLogo size="sm" />
          <div className="w-11 h-11 rounded-2xl bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {t('appLock.lockedTitle')}
            </h2>
            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
              {t('appLock.lockedDesc')}
            </p>
          </div>
        </div>

        <form onSubmit={handleUnlock} className="space-y-3">
          <input
            ref={inputRef}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
              setError('');
            }}
            placeholder={t('appLock.pinPlaceholder')}
            className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-4 py-3 text-center font-mono text-lg tracking-[0.4em] text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
          />

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={pin.length < 4 || checking}
            className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            {t('appLock.unlockBtn')}
          </button>
        </form>

        <button
          type="button"
          onClick={handleForgotLogout}
          className="inline-flex items-center gap-1.5 text-xs text-[#6E6E68] dark:text-[#9A9A92] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t('appLock.forgotLogout')}</span>
        </button>
      </div>
    </div>
  );
}
