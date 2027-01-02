import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Lock, LogOut } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';
import {
  logoutCurrentUser,
  reauthenticateCurrentUserForPinReset,
} from '../../services/auth/authService';
import {
  getAppLockPreferences,
  hasAppLockPin,
  isAppLocked,
  isAppLockSupported,
  removeAppLockPin,
  setAppLocked,
  subscribeAppLockChange,
  syncAppLockStateToDesktop,
  verifyAppLockPin,
} from '../../utils/appLock';
import { ChatlyLogo } from './ChatlyLogo';

export function AppLockOverlay() {
  const { firebaseUser } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();
  const supported = isAppLockSupported();
  const [locked, setLocked] = useState(() => isAppLocked());
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [showResetView, setShowResetView] = useState(false);
  const [accountPassword, setAccountPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [verifyingReset, setVerifyingReset] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!supported) return;
    syncAppLockStateToDesktop();
    return subscribeAppLockChange(() => {
      setLocked(isAppLocked());
    });
  }, [supported]);

  // Quick lock shortcut: Ctrl+L / Cmd+L + Electron IPC triggers (tray Lock, Jump List Lock, Windows lock/sleep)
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
    const unsubPower = window.chatlyDesktop?.onPowerStateChange?.((state) => {
      if (!hasAppLockPin()) return;
      const prefs = getAppLockPreferences();
      if ((state === 'locked' || state === 'suspended') && prefs.lockOnSystemLock) {
        setAppLocked(true);
        return;
      }
      if (
        (state === 'unlocked' || state === 'resumed') &&
        prefs.autoLockMinutes > 0 &&
        Date.now() - lastActivityRef.current >= prefs.autoLockMinutes * 60 * 1000
      ) {
        setAppLocked(true);
      }
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubDesktop?.();
      unsubPower?.();
    };
  }, [supported, firebaseUser]);

  // Inactivity auto-lock timer
  useEffect(() => {
    if (!supported || !firebaseUser) return;
    let lastTouchWrite = Date.now();
    const markActive = () => {
      const now = Date.now();
      if (now - lastTouchWrite < 2000) return;
      lastTouchWrite = now;
      lastActivityRef.current = now;
    };
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'wheel',
      'mousemove',
      'touchstart',
    ];
    events.forEach((evt) => window.addEventListener(evt, markActive, { passive: true }));

    const timer = window.setInterval(() => {
      if (!hasAppLockPin() || isAppLocked()) return;
      const { autoLockMinutes } = getAppLockPreferences();
      if (autoLockMinutes <= 0) return;
      if (Date.now() - lastActivityRef.current >= autoLockMinutes * 60 * 1000) {
        setAppLocked(true);
      }
    }, 15_000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, markActive));
      window.clearInterval(timer);
    };
  }, [supported, firebaseUser]);

  useEffect(() => {
    if (locked) {
      setPin('');
      setError('');
      setShowResetView(false);
      setAccountPassword('');
      setResetError('');
      window.setTimeout(() => inputRef.current?.focus(), 60);
    } else {
      lastActivityRef.current = Date.now();
    }
  }, [locked]);

  useEffect(() => {
    if (locked && showResetView) {
      window.setTimeout(() => passwordInputRef.current?.focus(), 60);
    }
  }, [locked, showResetView]);

  if (!supported || !firebaseUser || !locked || !hasAppLockPin()) {
    return null;
  }

  const hasPasswordProvider = firebaseUser.providerData.some((p) => p.providerId === 'password');
  const hasGoogleProvider = firebaseUser.providerData.some((p) => p.providerId === 'google.com');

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

  const handleResetWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountPassword || verifyingReset) return;
    setVerifyingReset(true);
    setResetError('');
    try {
      await reauthenticateCurrentUserForPinReset(accountPassword);
      removeAppLockPin();
      setAccountPassword('');
      setShowResetView(false);
      showToast(t('appLock.forgotResetSuccess'), 'success');
    } catch {
      setResetError(t('appLock.forgotVerifyFailed'));
    } finally {
      setVerifyingReset(false);
    }
  };

  const handleResetWithGoogle = async () => {
    if (verifyingReset) return;
    setVerifyingReset(true);
    setResetError('');
    try {
      await reauthenticateCurrentUserForPinReset();
      removeAppLockPin();
      setShowResetView(false);
      showToast(t('appLock.forgotResetSuccess'), 'success');
    } catch {
      setResetError(t('appLock.forgotVerifyFailed'));
    } finally {
      setVerifyingReset(false);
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
            {showResetView ? <KeyRound className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {showResetView ? t('appLock.forgotTitle') : t('appLock.lockedTitle')}
            </h2>
            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
              {showResetView ? t('appLock.forgotDesc') : t('appLock.lockedDesc')}
            </p>
          </div>
        </div>

        {!showResetView ? (
          <>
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

            <div className="flex flex-col items-center gap-2 pt-1">
              {(hasPasswordProvider || hasGoogleProvider) && (
                <button
                  type="button"
                  onClick={() => {
                    setResetError('');
                    setAccountPassword('');
                    setShowResetView(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{t('appLock.forgotBtn')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleForgotLogout}
                className="inline-flex items-center gap-1.5 text-xs text-[#6E6E68] dark:text-[#9A9A92] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('appLock.forgotLogout')}</span>
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-3 text-left">
            {hasPasswordProvider && (
              <form onSubmit={handleResetWithPassword} className="space-y-2.5">
                <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('appLock.forgotPasswordLabel')}
                </label>
                <input
                  ref={passwordInputRef}
                  type="password"
                  autoComplete="current-password"
                  value={accountPassword}
                  onChange={(e) => {
                    setAccountPassword(e.target.value);
                    setResetError('');
                  }}
                  placeholder={t('appLock.forgotPasswordPlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="submit"
                  disabled={!accountPassword || verifyingReset}
                  className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {t('appLock.forgotVerifyBtn')}
                </button>
              </form>
            )}

            {hasGoogleProvider && (
              <button
                type="button"
                disabled={verifyingReset}
                onClick={handleResetWithGoogle}
                className="w-full py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-sm font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50"
              >
                {t('appLock.forgotGoogleBtn')}
              </button>
            )}

            {resetError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 text-center">{resetError}</p>
            )}

            <div className="flex flex-col items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowResetView(false);
                  setResetError('');
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t('appLock.forgotBackToPin')}</span>
              </button>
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
        )}
      </div>
    </div>
  );
}
