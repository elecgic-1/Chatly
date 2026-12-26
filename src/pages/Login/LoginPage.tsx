import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, AlertCircle, Lock } from 'lucide-react';
import { AuthSplitShell } from '../../components/auth/AuthSplitShell';
import { GoogleButton } from '../../components/auth/GoogleButton';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import {
  isDesktopExternalAuthAvailable,
  loginWithUsernameAndPassword,
  signInWithGoogleAccount,
} from '../../services/auth/authService';

export default function LoginPage() {
  const navigate = useNavigate();
  const { appConfig } = useAuth();
  const { showToast } = useToast();
  const { t } = useLanguage();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError(t('auth.invalidCreds'));
      return;
    }

    setLoading(true);
    try {
      await loginWithUsernameAndPassword({
        username: username.trim(),
        password,
        rememberMe,
      });
      showToast(t('auth.welcomeToast'), 'success');
      navigate('/chat', { replace: true });
    } catch (err: unknown) {
      setError((err as Error).message || t('auth.invalidCreds'));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError('');
    setGoogleLoading(true);
    try {
      const { needsProfileCompletion } = await signInWithGoogleAccount();
      if (needsProfileCompletion) {
        navigate('/complete-profile');
      } else {
        showToast(t('auth.welcomeToast'), 'success');
        navigate('/chat', { replace: true });
      }
    } catch (err: unknown) {
      setError((err as Error).message || t('auth.googleFailed'));
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <AuthSplitShell
      kicker={t('auth.loginKicker')}
      headline={t('auth.loginHeadline')}
      caption={t('auth.loginCaption')}
    >
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#141413] dark:text-[#F5F4F0] mb-1.5">
            {t('auth.signIn')}
          </h1>
          <p className="text-sm text-[#575652] dark:text-[#B4B3AC]">
            {t('auth.loginDesc')}
          </p>
        </div>

        {appConfig?.maintenanceMode && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700 dark:text-rose-300">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold text-xs uppercase tracking-wider">
                {t('closed.loginBannerTitle')}
              </p>
              <p className="text-xs leading-relaxed opacity-90 whitespace-pre-wrap">
                {appConfig.maintenanceMessage?.trim() || t('closed.defaultMessage')}
              </p>
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/8 p-3.5 text-sm text-[#B91C1C] dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <GoogleButton
          onClick={handleGoogle}
          loading={googleLoading}
          loadingLabel={
            isDesktopExternalAuthAvailable()
              ? t('auth.connectingBrowser')
              : t('auth.connecting')
          }
        />

        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-[#E4E4E0] dark:border-[#282825]" />
          </div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-[#F7F7F5] dark:bg-[#111110] px-3 text-[#85847E] dark:text-[#7F7E77]">
              {t('auth.orUsername')}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="login-username"
              className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1.5"
            >
              {t('auth.username')} / Email
            </label>
            <div className="relative">
              {!username.includes('@') && (
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#85847E] text-sm">
                  @
                </span>
              )}
              <input
                id="login-username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                placeholder={t('auth.usernamePlaceholder')}
                className={`w-full rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] ${
                  username.includes('@') ? 'px-3.5' : 'pl-8 pr-3.5'
                } py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:ring-2 focus:ring-[#2563EB]`}
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1.5"
            >
              {t('auth.password')}
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.passwordPlaceholder')}
                className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] px-3.5 pr-10 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-sm pt-1">
            <label className="inline-flex items-center gap-2 text-[#575652] dark:text-[#B4B3AC] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="rounded border-[#D2D1CB] accent-[#2563EB]"
              />
              {t('auth.rememberMe')}
            </label>
            <Link
              to="/forgot-password"
              className="font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline"
            >
              {t('auth.forgotPassword')}
            </Link>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            {loading ? t('auth.signingIn') : t('auth.signIn')}
          </button>
        </form>

        <p className="text-center text-sm text-[#575652] dark:text-[#B4B3AC]">
          {t('auth.noAccount')}{' '}
          <Link to="/register" className="font-semibold text-[#141413] dark:text-[#F5F4F0] underline underline-offset-4 hover:text-[#2563EB]">
            {t('auth.signUpLink')}
          </Link>
        </p>
      </div>
    </AuthSplitShell>
  );
}
