import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react';
import { AuthSplitShell } from '../../components/auth/AuthSplitShell';
import { Avatar } from '../../components/common/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { isUsernameAvailable } from '../../services/users/userService';
import {
  evaluatePasswordStrength,
  validateDisplayName,
  validateUsername,
} from '../../utils/validation';
import { completeGoogleUserSetup, logoutCurrentUser } from '../../services/auth/authService';
import { firebaseConfig } from '../../services/firebase/config';

export default function CompleteProfilePage() {
  const navigate = useNavigate();
  const { firebaseUser, profile, needsProfileCompletion } = useAuth();
  const { showToast } = useToast();
  const { t } = useLanguage();

  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [usernameMsg, setUsernameMsg] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const strength = evaluatePasswordStrength(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  useEffect(() => {
    if (!firebaseUser) {
      navigate('/login', { replace: true });
    } else if (profile && !needsProfileCompletion) {
      navigate('/chat', { replace: true });
    }
  }, [firebaseUser, profile, needsProfileCompletion, navigate]);

  useEffect(() => {
    if (firebaseUser?.displayName && !displayName) {
      setDisplayName(firebaseUser.displayName);
    }
  }, [firebaseUser?.displayName, displayName]);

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

  if (!firebaseUser) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const nameErr = validateDisplayName(displayName);
    if (nameErr) {
      setError(nameErr);
      return;
    }

    const userErr = validateUsername(username);
    if (userErr) {
      setError(userErr);
      return;
    }

    if (!strength.valid) {
      setError(t('auth.pwRules'));
      return;
    }

    if (password !== confirmPassword) {
      setError(t('auth.pwMismatch'));
      return;
    }

    setSaving(true);
    try {
      const available = await isUsernameAvailable(username);
      if (!available) {
        setUsernameStatus('taken');
        setUsernameMsg(t('auth.usernameTaken'));
        setError(t('auth.chooseDiffUser'));
        setSaving(false);
        return;
      }

      await completeGoogleUserSetup({
        displayName: displayName.trim(),
        username: username.trim(),
        password,
      });

      showToast(t('auth.welcomeNewToast'), 'success', t('auth.cpDoneDesc'));
      navigate('/chat', { replace: true });
    } catch (err: unknown) {
      setError((err as Error).message || t('auth.cpFailed'));
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:ring-2 focus:ring-[#2563EB]';

  return (
    <AuthSplitShell
      kicker={t('auth.cpKicker')}
      headline={t('auth.cpHeadline')}
      caption={t('auth.cpCaption')}
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <Avatar
              src={firebaseUser.photoURL}
              name={displayName || firebaseUser.email || 'U'}
              size="lg"
            />
            <div className="min-w-0">
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
                {t('auth.cpTitle')}
              </h1>
              <p className="text-xs text-[#85847E] truncate">{firebaseUser.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => logoutCurrentUser()}
            className="text-xs font-medium text-[#575652] dark:text-[#B4B3AC] hover:text-[#2563EB] shrink-0 cursor-pointer"
          >
            {t('auth.cpSwitchAccount')}
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/8 p-3.5 text-sm text-[#B91C1C] dark:text-rose-300 overflow-hidden">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">
              {(() => {
                if (error.includes('client is offline')) {
                  const targetDb = firebaseConfig.firestoreDatabaseId || '(default)';
                  return `Không kết nối được Firestore database "${targetDb}" của ${firebaseConfig.projectId} (client is offline). Kiểm tra đã tạo database "${targetDb}" trong Firebase Console chưa, hoặc gửi đúng tên Database ID.`;
                }
                try {
                  const parsed = JSON.parse(error) as { error?: string; path?: string };
                  if (parsed?.error) {
                    return parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
                  }
                } catch {
                  // plain error message
                }
                return error;
              })()}
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="cp-displayName" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.displayName')}
            </label>
            <input
              id="cp-displayName"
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
            <label htmlFor="cp-username" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.username')}
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#85847E] text-sm">@</span>
              <input
                id="cp-username"
                type="text"
                required
                maxLength={24}
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                placeholder={t('auth.usernamePlaceholder')}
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
            <label htmlFor="cp-password" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.password')}
            </label>
            <div className="relative">
              <input
                id="cp-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="new-password"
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
            <label htmlFor="cp-confirm" className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC] mb-1">
              {t('auth.confirmPassword')}
            </label>
            <div className="relative">
              <input
                id="cp-confirm"
                type={showConfirm ? 'text' : 'password'}
                required
                autoComplete="new-password"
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
            disabled={saving || usernameStatus === 'taken' || usernameStatus === 'invalid'}
            className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? t('auth.cpSaving') : t('auth.cpFinishBtn')}
          </button>
        </form>
      </div>
    </AuthSplitShell>
  );
}
