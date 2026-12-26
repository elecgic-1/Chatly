import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { AuthSplitShell } from '../../components/auth/AuthSplitShell';
import { GoogleButton } from '../../components/auth/GoogleButton';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import {
  EMAIL_REGEX,
  evaluatePasswordStrength,
  validateDisplayName,
  validateUsername,
} from '../../utils/validation';
import { isUsernameAvailable } from '../../services/users/userService';
import {
  isDesktopExternalAuthAvailable,
  requestRegistrationOtp,
  signInWithGoogleAccount,
} from '../../services/auth/authService';

export default function RegisterPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setPendingRegistration } = useAuth();
  const { showToast } = useToast();
  const { t, language } = useLanguage();
  const isVi = language === 'vi';

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [usernameMsg, setUsernameMsg] = useState('');
  const [formError, setFormError] = useState('');
  const [providerNotice, setProviderNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const strength = evaluatePasswordStrength(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  useEffect(() => {
    const trimmed = username.trim();
    if (!trimmed) {
      setUsernameStatus('idle');
      setUsernameMsg('');
      return;
    }
    const err = validateUsername(trimmed);
    if (err) {
      setUsernameStatus('invalid');
      setUsernameMsg(err);
      return;
    }

    setUsernameStatus('checking');
    const timer = window.setTimeout(async () => {
      try {
        const available = await isUsernameAvailable(trimmed);
        setUsernameStatus(available ? 'available' : 'taken');
        setUsernameMsg(
          available
            ? t('auth.usernameAvail', { username: trimmed })
            : t('auth.usernameTaken')
        );
      } catch {
        setUsernameStatus('idle');
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [username, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setProviderNotice('');

    const nameErr = validateDisplayName(displayName);
    if (nameErr) {
      setFormError(nameErr);
      return;
    }

    if (!EMAIL_REGEX.test(email.trim())) {
      setFormError(t('auth.invalidEmail'));
      return;
    }

    const userErr = validateUsername(username);
    if (userErr) {
      setFormError(userErr);
      return;
    }

    if (!strength.valid) {
      setFormError(t('auth.pwRules'));
      return;
    }

    if (password !== confirmPassword) {
      setFormError(t('auth.pwMismatch'));
      return;
    }

    setSubmitting(true);
    try {
      const available = await isUsernameAvailable(username);
      if (!available) {
        setUsernameStatus('taken');
        setUsernameMsg(t('auth.usernameTaken'));
        setFormError(t('auth.chooseDiffUser'));
        setSubmitting(false);
        return;
      }

      const availResp = await fetch('/api/auth/check-availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          username: username.trim().toLowerCase(),
        }),
      }).catch(() => null);
      if (availResp && availResp.ok) {
        const availData = (await availResp.json().catch(() => ({}))) as {
          emailTaken?: boolean;
          usernameTaken?: boolean;
        };
        if (availData.emailTaken) {
          setFormError(
            isVi
              ? 'Email này đã được đăng ký tài khoản khác. Vui lòng đăng nhập.'
              : 'An account with this email already exists. Please sign in instead.'
          );
          setSubmitting(false);
          return;
        }
        if (availData.usernameTaken) {
          setUsernameStatus('taken');
          setUsernameMsg(t('auth.usernameTaken'));
          setFormError(t('auth.chooseDiffUser'));
          setSubmitting(false);
          return;
        }
      }

      const res = await requestRegistrationOtp({
        email: email.trim(),
        username: username.trim(),
        displayName: displayName.trim(),
        purpose: 'register',
      });

      setPendingRegistration({
        displayName: displayName.trim(),
        email: email.trim(),
        username: username.trim(),
        password,
        maskedEmail: res.maskedEmail,
      });

      showToast(
        t('auth.codeSentTitle'),
        'success',
        t('auth.codeSentDesc', { email: res.maskedEmail })
      );
      navigate('/verify-email');
    } catch (err: unknown) {
      const customErr = err as Error & { errorCode?: string };
      if (customErr.errorCode === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        setProviderNotice(t('auth.emailProviderDesc'));
      } else {
        setFormError(customErr.message || t('auth.unableRegister'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setFormError('');
    setGoogleLoading(true);
    try {
      const { needsProfileCompletion } = await signInWithGoogleAccount();
      if (needsProfileCompletion) {
        navigate('/complete-profile');
      } else {
        showToast(t('auth.welcomeToast'), 'success');
        navigate('/chat');
      }
    } catch (err: unknown) {
      setFormError((err as Error).message || t('auth.googleFailed'));
    } finally {
      setGoogleLoading(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:ring-2 focus:ring-[#2563EB]';

  return (
    <AuthSplitShell
      kicker={t('auth.regKicker')}
      headline={t('auth.regHeadline')}
      caption={t('auth.regCaption')}
    >
      <div className="space-y-5">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#141413] dark:text-[#F5F4F0] mb-1.5">
            {t('auth.createAccount')}
          </h1>
          <p className="text-sm text-[#575652] dark:text-[#B4B3AC]">
            {t('auth.regDesc')}
          </p>
        </div>

        {formError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/8 p-3.5 text-sm text-[#B91C1C] dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{formError}</span>
          </div>
        )}

        {providerNotice && (
          <div className="rounded-xl border border-[#D97706]/35 bg-[#D97706]/10 p-3.5 text-xs text-[#92400E] dark:text-amber-200 leading-relaxed">
            <p className="font-semibold mb-1">{t('auth.emailProviderTitle')}</p>
            <p>{providerNotice}</p>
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
              {t('auth.orEmail')}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div>
            <label htmlFor="reg-displayName" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.displayName')}
            </label>
            <input
              id="reg-displayName"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex Rivera"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="reg-email" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.email')}
            </label>
            <input
              id="reg-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@example.com"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="reg-username" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.username')}
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#85847E] text-sm">@</span>
              <input
                id="reg-username"
                type="text"
                required
                maxLength={24}
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                placeholder="alex_rivera"
                className={`${inputClass} pl-8 pr-9`}
              />
              {usernameStatus === 'checking' && (
                <Loader2 className="w-4 h-4 animate-spin text-[#85847E] absolute right-3 top-1/2 -translate-y-1/2" />
              )}
              {usernameStatus === 'available' && (
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] absolute right-3 top-1/2 -translate-y-1/2" />
              )}
              {(usernameStatus === 'taken' || usernameStatus === 'invalid') && (
                <AlertCircle className="w-4 h-4 text-[#DC2626] absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>
            {usernameMsg && (
              <p className={`mt-1 text-xs ${usernameStatus === 'available' ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                {usernameMsg}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="reg-password" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.password')}
            </label>
            <div className="relative">
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.pwMinPlaceholder')}
                className={`${inputClass} pr-10`}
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
            {password.length > 0 && (
              <div className="mt-2 space-y-1">
                <div className="flex items-center gap-1">
                  {[0, 1, 2, 3].map((step) => (
                    <div
                      key={step}
                      className={`h-1 flex-1 rounded-full transition-colors ${
                        step <= strength.score
                          ? strength.score <= 1
                            ? 'bg-[#DC2626]'
                            : strength.score === 2
                              ? 'bg-[#D97706]'
                              : 'bg-[#16A34A]'
                          : 'bg-[#E4E4E0] dark:bg-[#282825]'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#85847E]">
                  <span>{t('auth.strengthLabel', { label: strength.label })}</span>
                  <span>{t('auth.pwHint')}</span>
                </div>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="reg-confirm" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.confirmPassword')}
            </label>
            <div className="relative">
              <input
                id="reg-confirm"
                type={showConfirm ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t('auth.reenterPwPlaceholder')}
                className={`${inputClass} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? t('auth.hidePassword') : t('auth.showPassword')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {confirmPassword.length > 0 && !passwordsMatch && (
              <p className="mt-1 text-xs text-[#DC2626]">{t('auth.pwsDontMatch')}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            {submitting ? t('auth.sendingCode') : t('auth.continue')}
          </button>
        </form>

        <p className="text-center text-sm text-[#575652] dark:text-[#B4B3AC]">
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="font-semibold text-[#141413] dark:text-[#F5F4F0] underline underline-offset-4 hover:text-[#2563EB]">
            {t('auth.signInLink')}
          </Link>
        </p>
      </div>
    </AuthSplitShell>
  );
}
