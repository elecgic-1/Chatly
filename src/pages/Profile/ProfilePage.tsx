import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Calendar,
  Mail,
  Sparkles,
  QrCode,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { Avatar } from '../../components/common/Avatar';
import { AvatarCropModal, type AvatarOutputSize } from '../../components/common/AvatarCropModal';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { QrShareModal } from '../../components/common/QrShareModal';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { uploadUserAvatar } from '../../services/storage/storageService';
import {
  formatCooldownRemaining,
  getNameChangeCooldownInfo,
  isStatusNoteActive,
  isUsernameAvailable,
  updateStatusNote,
  updateUserProfile,
} from '../../services/users/userService';
import {
  changeCurrentPassword,
  changePasswordWithOtp,
  sendChangePasswordOtp,
} from '../../services/auth/authService';
import {
  ALLOWED_IMAGE_TYPES,
  evaluatePasswordStrength,
  formatLastSeen,
  LIMITS,
  validateDisplayName,
  validateUsername,
} from '../../utils/validation';

export default function ProfilePage() {
  const {
    firebaseUser,
    profile,
    privateInfo,
    refreshAccountProfiles,
  } = useAuth();
  const { showToast } = useToast();
  const { language, t } = useLanguage();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [username, setUsername] = useState(profile?.username || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [statusNote, setStatusNote] = useState(
    isStatusNoteActive(profile) ? profile?.statusNote || '' : ''
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);

  const [pwMethod, setPwMethod] = useState<'current' | 'otp'>('current');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmNewPw, setShowConfirmNewPw] = useState(false);
  const [otpStep, setOtpStep] = useState<'idle' | 'sent'>('idle');
  const [otpCode, setOtpCode] = useState('');
  const [otpMaskedEmail, setOtpMaskedEmail] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwError, setPwError] = useState('');
  const [error, setError] = useState('');
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName || '');
    setUsername(profile.username || '');
    setBio(profile.bio || '');
    setStatusNote(isStatusNoteActive(profile) ? profile.statusNote || '' : '');
  }, [profile]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setTimeout(() => setOtpCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [otpCooldown]);

  if (!profile) return null;

  const isPasswordProvider =
    privateInfo?.provider === 'password' ||
    Boolean(firebaseUser?.providerData.some((p) => p.providerId === 'password'));
  const activePwMethod: 'current' | 'otp' = isPasswordProvider ? pwMethod : 'otp';
  const strength = evaluatePasswordStrength(newPassword);
  const activeNote = isStatusNoteActive(profile);
  const isVi = language === 'vi';
  const hasNameBypass = Boolean(profile.allowUnlimitedNameChange);
  const displayNameCooldown = getNameChangeCooldownInfo(profile.displayNameChangedAt, hasNameBypass);
  const usernameCooldown = getNameChangeCooldownInfo(profile.usernameChangedAt, hasNameBypass);

  const handleAvatarFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && !ALLOWED_IMAGE_TYPES.includes(file.type)) {
      showToast(t('profile.invalidImage'), 'error', t('profile.invalidImageDesc'));
      return;
    }
    if (file.size > LIMITS.MAX_IMAGE_BYTES) {
      showToast(t('profile.fileTooLarge'), 'error', t('profile.fileTooLargeDesc'));
      return;
    }
    setPendingAvatarFile(file);
  };

  const handleConfirmCroppedAvatar = async (croppedFile: File, outputSize: AvatarOutputSize) => {
    setUploadingAvatar(true);
    try {
      const url = await uploadUserAvatar(profile.uid, croppedFile, outputSize);
      await updateUserProfile({
        uid: profile.uid,
        currentUsername: profile.username,
        avatar: url,
      });
      await refreshAccountProfiles().catch(() => {});
      setPendingAvatarFile(null);
      showToast(
        t('profile.avatarUpdated'),
        'success',
        t('det.savedAtSize', { size: outputSize })
      );
    } catch (err: unknown) {
      showToast(t('chat.uploadFailed'), 'error', (err as Error).message);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmedName = displayName.trim();
    const trimmedUser = username.trim();
    const changingName = trimmedName !== (profile.displayName || '').trim();
    const changingUsername = trimmedUser.toLowerCase() !== profile.usernameLowercase;

    if (changingName) {
      if (displayNameCooldown.locked) {
        setError(
          t('profile.nameCooldownErr', {
            time: formatCooldownRemaining(displayNameCooldown.remainingMs, isVi),
          })
        );
        return;
      }
      const nameErr = validateDisplayName(trimmedName);
      if (nameErr) {
        setError(nameErr);
        return;
      }
    }

    if (changingUsername) {
      if (usernameCooldown.locked) {
        setError(
          t('profile.usernameCooldownErr', {
            time: formatCooldownRemaining(usernameCooldown.remainingMs, isVi),
          })
        );
        return;
      }
      const userErr = validateUsername(trimmedUser);
      if (userErr) {
        setError(userErr);
        return;
      }
    }

    setSavingProfile(true);
    try {
      if (changingUsername) {
        const available = await isUsernameAvailable(trimmedUser);
        if (!available) {
          setError(t('auth.usernameTaken'));
          setSavingProfile(false);
          return;
        }
      }

      await updateUserProfile({
        uid: profile.uid,
        currentUsername: profile.username,
        currentDisplayName: profile.displayName,
        ...(changingName ? { displayName: trimmedName } : {}),
        ...(changingUsername ? { username: trimmedUser } : {}),
        bio: bio.trim(),
      });
      await refreshAccountProfiles().catch(() => {});
      showToast(t('profile.saved'), 'success');
    } catch (err: unknown) {
      setError((err as Error).message || t('profile.updateFailed'));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleNoteSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNote(true);
    try {
      await updateStatusNote(profile.uid, statusNote.trim());
      showToast(
        statusNote.trim() ? t('profile.noteUpdated') : t('profile.noteCleared'),
        'success'
      );
    } catch (err: unknown) {
      showToast(t('profile.noteSaveFailed'), 'error', (err as Error).message);
    } finally {
      setSavingNote(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    if (!strength.valid) {
      setPwError(t('auth.pwRules'));
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError(t('auth.pwsDontMatch'));
      return;
    }

    setSavingPassword(true);
    try {
      await changeCurrentPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      showToast(t('profile.pwChanged'), 'success');
    } catch (err: unknown) {
      setPwError((err as Error).message || t('profile.pwChangeFailed'));
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSendPasswordOtp = async () => {
    if (otpCooldown > 0 || sendingOtp) return;
    setPwError('');
    setSendingOtp(true);
    try {
      const res = await sendChangePasswordOtp();
      setOtpMaskedEmail(res.maskedEmail || privateInfo?.email || firebaseUser?.email || '');
      setOtpCooldown(res.cooldownSeconds || 120);
      setOtpStep('sent');
      showToast(t('auth.codeSentTitle'), 'success', t('auth.codeSentDesc', { email: res.maskedEmail }));
    } catch (err: unknown) {
      const customErr = err as Error & { errorCode?: string; retryAfterSeconds?: number };
      if (customErr.retryAfterSeconds) {
        setOtpCooldown(customErr.retryAfterSeconds);
      }
      if (customErr.errorCode === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        setPwError(t('auth.emailProviderDesc'));
      } else {
        setPwError(customErr.message || t('profile.pwChangeFailed'));
      }
    } finally {
      setSendingOtp(false);
    }
  };

  const handleOtpPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    const cleanOtp = otpCode.replace(/\D+/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setPwError(t('auth.fpCodeRequired'));
      return;
    }
    if (!strength.valid) {
      setPwError(t('auth.pwRules'));
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError(t('auth.pwsDontMatch'));
      return;
    }

    setSavingPassword(true);
    try {
      await changePasswordWithOtp({ otp: cleanOtp, newPassword });
      setOtpCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setOtpStep('idle');
      showToast(t('profile.pwChanged'), 'success');
    } catch (err: unknown) {
      setPwError((err as Error).message || t('profile.pwChangeFailed'));
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#111110] text-[#141413] dark:text-[#F5F4F0]">
      <header className="sticky top-0 z-20 border-b border-[#E4E4E0] dark:border-[#282825] bg-white/95 dark:bg-[#181816]/95 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <Link
            to="/chat"
            className="inline-flex items-center gap-2 text-sm font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('common.backToMessages')}
          </Link>
          <ChatlyLogo size="sm" />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        {/* Profile Header Card */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 sm:p-8 flex flex-col sm:flex-row items-center sm:items-start gap-6">
          <div className="relative">
            <Avatar
              src={profile.avatar}
              name={profile.displayName}
              size="xl"
              isOnline={profile.isOnline}
              showPresence
              hasNote={activeNote}
            />
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={handleAvatarFileSelected}
            />
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={() => avatarInputRef.current?.click()}
              title={t('profile.changePhoto')}
              className="absolute bottom-0 right-0 p-2 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-md transition-colors cursor-pointer"
            >
              {uploadingAvatar ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Camera className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="flex-1 text-center sm:text-left min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
              {profile.displayName}
            </h1>
            <p className="font-mono text-sm text-[#6E6E68] dark:text-[#9A9A92]">
              @{profile.username}
            </p>
            {activeNote && profile.statusNote && (
              <p className="mt-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] border-l-2 border-[#2563EB] pl-3 inline-block text-left">
                {profile.statusNote}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-center sm:justify-start gap-x-5 gap-y-2 text-xs text-[#6E6E68] dark:text-[#9A9A92]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                {profile.isOnline ? t('common.online') : formatLastSeen(profile.lastSeen)}
              </span>
              {privateInfo?.email && (
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#9A9A92]" />
                  {privateInfo.email} ({t('profile.privateLabel')})
                </span>
              )}
              {profile.createdAt?.toDate && (
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <Calendar className="w-3.5 h-3.5 text-[#9A9A92]" />
                  {t('profile.joined', {
                    date: profile.createdAt.toDate().toLocaleDateString(language === 'vi' ? 'vi-VN' : 'en-US'),
                  })}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setQrOpen(true)}
            title={t('qr.profileTitle')}
            aria-label={t('qr.profileTitle')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <QrCode className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
            <span>{t('qr.showQr')}</span>
          </button>
        </section>

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-sm text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* 24h Status Note */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 sm:p-8">
          <div className="flex items-center justify-between gap-4 mb-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <h2 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('profile.noteTitle')}
              </h2>
            </div>
            <span className="font-mono text-xs text-[#9A9A92] tabular-nums">
              {statusNote.length}/60
            </span>
          </div>
          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mb-4">
            {t('profile.noteDesc')}
          </p>
          <form onSubmit={handleNoteSave} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              maxLength={60}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder={t('profile.notePlaceholder')}
              className="flex-1 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            />
            <div className="flex items-center gap-2">
              {statusNote && (
                <button
                  type="button"
                  disabled={savingNote}
                  onClick={async () => {
                    setStatusNote('');
                    setSavingNote(true);
                    try {
                      await updateStatusNote(profile.uid, '');
                      showToast(t('profile.noteCleared'), 'info');
                    } finally {
                      setSavingNote(false);
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] text-sm font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  {t('profile.clear')}
                </button>
              )}
              <button
                type="submit"
                disabled={savingNote}
                className="px-5 py-2.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-[#F5F4F0] dark:text-[#141413] text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                {savingNote ? t('common.saving') : t('profile.shareNote')}
              </button>
            </div>
          </form>
        </section>

        {/* Edit Profile Form */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 sm:p-8">
          <h2 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0] mb-5">
            {t('profile.infoTitle')}
          </h2>
          <form onSubmit={handleProfileSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.displayName')}
                </label>
                <input
                  type="text"
                  required
                  disabled={displayNameCooldown.locked}
                  maxLength={LIMITS.DISPLAY_NAME_MAX}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 disabled:opacity-60 disabled:cursor-not-allowed"
                />
                <p className="mt-1.5 text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                  {displayNameCooldown.locked
                    ? t('profile.nameCooldownHint', {
                        time: formatCooldownRemaining(displayNameCooldown.remainingMs, isVi),
                      })
                    : hasNameBypass
                      ? t('profile.unlimitedNameBypassHint')
                      : t('profile.nameCooldownRule')}
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.username')}
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9A9A92] font-mono text-sm">
                    @
                  </span>
                  <input
                    type="text"
                    required
                    disabled={usernameCooldown.locked}
                    maxLength={LIMITS.USERNAME_MAX}
                    value={username}
                    onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                    className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] pl-8 pr-3.5 py-2.5 font-mono text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                  {usernameCooldown.locked
                    ? t('profile.nameCooldownHint', {
                        time: formatCooldownRemaining(usernameCooldown.remainingMs, isVi),
                      })
                    : hasNameBypass
                      ? t('profile.unlimitedNameBypassHint')
                      : t('profile.nameCooldownRule')}
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">{t('profile.bio')}</label>
                <span className="font-mono text-xs text-[#9A9A92] tabular-nums">
                  {bio.length}/{LIMITS.BIO_MAX}
                </span>
              </div>
              <textarea
                rows={3}
                maxLength={LIMITS.BIO_MAX}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder={t('profile.bioPlaceholder')}
                className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                {savingProfile ? t('common.saving') : t('profile.saveChanges')}
              </button>
            </div>
          </form>
        </section>

        {/* Change / Set Password (Current Password or 6-Digit Email Code) */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 sm:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0] flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                {isPasswordProvider ? t('profile.changePassword') : t('profile.setPassword')}
              </h2>
              {!isPasswordProvider && (
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1">
                  {t('profile.googleNoPwDesc')}
                </p>
              )}
            </div>

            {isPasswordProvider && (
              <div className="inline-flex rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-1 self-start">
                <button
                  type="button"
                  onClick={() => {
                    setPwMethod('current');
                    setPwError('');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activePwMethod === 'current'
                      ? 'bg-white dark:bg-[#181816] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  {t('profile.pwMethodCurrent')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPwMethod('otp');
                    setPwError('');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activePwMethod === 'otp'
                      ? 'bg-white dark:bg-[#181816] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  {t('profile.pwMethodOtp')}
                </button>
              </div>
            )}
          </div>

          {pwError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3.5 text-sm text-rose-700 dark:text-rose-300 max-w-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{pwError}</span>
            </div>
          )}

          {activePwMethod === 'current' ? (
            <form onSubmit={handlePasswordChange} className="space-y-4 max-w-md">
              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.currentPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPw ? 'text' : 'password'}
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 pr-10 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPw((prev) => !prev)}
                    aria-label={showCurrentPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] cursor-pointer"
                  >
                    {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.newPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showNewPw ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('auth.pwMinPlaceholder')}
                    className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 pr-10 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((prev) => !prev)}
                    aria-label={showNewPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] cursor-pointer"
                  >
                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {newPassword && (
                  <p className="mt-1 text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('auth.strengthLabel', { label: strength.label })} · {t('auth.pwHint')}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.confirmNewPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showConfirmNewPw ? 'text' : 'password'}
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 pr-10 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmNewPw((prev) => !prev)}
                    aria-label={showConfirmNewPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] cursor-pointer"
                  >
                    {showConfirmNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={savingPassword}
                className="px-5 py-2.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-[#F5F4F0] dark:text-[#141413] text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                {savingPassword ? t('profile.updating') : t('profile.updatePassword')}
              </button>
            </form>
          ) : otpStep === 'idle' ? (
            <div className="max-w-md space-y-3">
              <button
                type="button"
                disabled={sendingOtp || otpCooldown > 0}
                onClick={handleSendPasswordOtp}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                <Mail className="w-4 h-4" />
                {sendingOtp
                  ? t('profile.pwOtpSending')
                  : otpCooldown > 0
                    ? t('profile.pwOtpResendCooldown', { seconds: otpCooldown })
                    : privateInfo?.email || firebaseUser?.email
                      ? t('profile.pwOtpSendBtn', {
                          email: privateInfo?.email || firebaseUser?.email || '',
                        })
                      : t('profile.pwOtpSendNoEmail')}
              </button>
            </div>
          ) : (
            <form onSubmit={handleOtpPasswordSubmit} className="space-y-4 max-w-md">
              <div className="rounded-xl border border-[#16A34A]/30 bg-[#16A34A]/8 p-3.5 text-xs text-[#15803D] dark:text-emerald-300 space-y-2">
                <p>
                  {t('profile.pwOtpSentBanner', {
                    email: otpMaskedEmail || privateInfo?.email || firebaseUser?.email || '',
                  })}
                </p>
                <button
                  type="button"
                  disabled={otpCooldown > 0 || sendingOtp}
                  onClick={handleSendPasswordOtp}
                  className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 disabled:opacity-60 disabled:no-underline cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sendingOtp ? 'animate-spin' : ''}`} />
                  {otpCooldown > 0
                    ? t('profile.pwOtpResendCooldown', { seconds: otpCooldown })
                    : t('profile.pwOtpResend')}
                </button>
              </div>

              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.pwOtpCodeLabel')}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  placeholder={t('profile.pwOtpCodePlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-base font-mono tracking-[0.28em] text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.newPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showNewPw ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('auth.pwMinPlaceholder')}
                    className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 pr-10 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((prev) => !prev)}
                    aria-label={showNewPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] cursor-pointer"
                  >
                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {newPassword && (
                  <p className="mt-1 text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('auth.strengthLabel', { label: strength.label })} · {t('auth.pwHint')}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-[#141413] dark:text-[#F5F4F0] mb-1.5">
                  {t('profile.confirmNewPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showConfirmNewPw ? 'text' : 'password'}
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 pr-10 py-2.5 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmNewPw((prev) => !prev)}
                    aria-label={showConfirmNewPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85847E] cursor-pointer"
                  >
                    {showConfirmNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="px-5 py-2.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-[#F5F4F0] dark:text-[#141413] text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                {savingPassword ? t('profile.updating') : t('profile.updatePassword')}
              </button>
            </form>
          )}
        </section>
      </main>

      <AvatarCropModal
        file={pendingAvatarFile}
        title={t('details.cropAvatar')}
        onCancel={() => setPendingAvatarFile(null)}
        onPickAnother={() => avatarInputRef.current?.click()}
        onConfirm={handleConfirmCroppedAvatar}
      />

      <QrShareModal
        open={qrOpen}
        title={t('qr.profileTitle')}
        subtitle={t('qr.profileSubtitle', { username: profile.username })}
        value={`${window.location.origin}/search?add=${encodeURIComponent(profile.username)}`}
        downloadName={`chatly-${profile.username}-qr.png`}
        onClose={() => setQrOpen(false)}
      />
    </div>
  );
}
