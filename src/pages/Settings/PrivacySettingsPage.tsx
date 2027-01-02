import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Shield,
  Ban,
  Users,
  MessageSquare,
  Phone,
  ChevronRight,
  Lock,
  EyeOff,
} from 'lucide-react';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { HiddenChatPinModal } from '../../components/common/HiddenChatPinModal';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';
import {
  DEFAULT_USER_SETTINGS,
  unblockUser,
  updateUserProfile,
  updateUserSettings,
} from '../../services/users/userService';
import { unhideAllHiddenConversations } from '../../services/conversations/conversationService';
import type { CallPrivacyScope, PrivacyScope } from '../../types/chatly';
import {
  type AutoLockMinutes,
  getAppLockPreferences,
  hasAppLockPin,
  isAppLockSupported,
  isValidPinFormat,
  removeAppLockPin,
  setAppLocked,
  setAppLockPin,
  subscribeAppLockChange,
  updateAppLockPreferences,
} from '../../utils/appLock';
import { createHiddenChatPinFields, hasHiddenChatPin } from '../../utils/hiddenChat';

export default function PrivacySettingsPage() {
  const { profile, ownerUid, privateInfo, blockedUsers, friends, refreshPrivateInfo } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const appLockSupported = isAppLockSupported();
  const [pinEnabled, setPinEnabled] = useState(() => hasAppLockPin());
  const [lockPrefs, setLockPrefs] = useState(() => getAppLockPreferences());
  const [showPinForm, setShowPinForm] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [showHiddenPinModal, setShowHiddenPinModal] = useState(false);
  const [removingHiddenPin, setRemovingHiddenPin] = useState(false);

  useEffect(() => {
    if (!appLockSupported) return;
    return subscribeAppLockChange(() => {
      setPinEnabled(hasAppLockPin());
      setLockPrefs(getAppLockPreferences());
    });
  }, [appLockSupported]);

  if (!profile) return null;

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    if (!isValidPinFormat(newPin)) {
      setPinError(t('appLock.invalidPin'));
      return;
    }
    if (newPin !== confirmPin) {
      setPinError(t('appLock.pinMismatch'));
      return;
    }
    setSavingPin(true);
    try {
      await setAppLockPin(newPin);
      setNewPin('');
      setConfirmPin('');
      setShowPinForm(false);
      showToast(t('appLock.savedToast'), 'success');
    } catch (err: unknown) {
      setPinError((err as Error).message || t('appLock.invalidPin'));
    } finally {
      setSavingPin(false);
    }
  };

  const handleDisablePin = () => {
    removeAppLockPin();
    setShowPinForm(false);
    setNewPin('');
    setConfirmPin('');
    setPinError('');
    showToast(t('appLock.disabledToast'), 'info');
  };

  const normalizeScope = (val?: PrivacyScope): Exclude<PrivacyScope, 'nobody'> =>
    val === 'contacts' || val === 'nobody' ? 'contacts' : 'everyone';
  const normalizeCallScope = (val?: CallPrivacyScope): Exclude<CallPrivacyScope, 'nobody'> =>
    val === 'messaged' ? 'messaged' : val === 'contacts' || val === 'nobody' ? 'contacts' : 'everyone';

  const onlineScope = normalizeScope(profile.privacyOnlineStatus);
  const lastSeenScope = normalizeScope(profile.privacyLastSeen);
  const readReceipts = profile.privacyReadReceipts !== false;
  const allowMessagesScope = normalizeScope(profile.privacyAllowMessages);
  const allowCallsScope = normalizeCallScope(profile.privacyAllowCalls);

  const updatePrivacy = async (patch: {
    privacyOnlineStatus?: PrivacyScope;
    privacyLastSeen?: PrivacyScope;
    privacyReadReceipts?: boolean;
    privacyAllowMessages?: PrivacyScope;
    privacyAllowCalls?: CallPrivacyScope;
  }) => {
    try {
      await updateUserProfile({
        uid: profile.uid,
        currentUsername: profile.username,
        ...patch,
      });
      showToast(t('privacy.saved'), 'success');
    } catch (err: unknown) {
      showToast(t('privacy.saveFailed'), 'error', (err as Error).message);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#111110] text-[#141413] dark:text-[#F5F4F0]">
      <header className="sticky top-0 z-20 border-b border-[#E4E4E0] dark:border-[#282825] bg-white/95 dark:bg-[#181816]/95 backdrop-blur-sm">
        <div className="max-w-3xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <Link
            to="/settings"
            className="inline-flex items-center gap-2 text-sm font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('settings.backToSettings')}
          </Link>
          <ChatlyLogo size="sm" />
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-8 space-y-6">
        <div className="flex items-center justify-between gap-4 pb-2 border-b border-[#E4E4E0] dark:border-[#282825]">
          <div className="flex items-center gap-2.5">
            <Shield className="w-6 h-6 text-[#2563EB] dark:text-[#60A5FA]" />
            <h1 className="font-display text-3xl font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
              {t('privacy.title')}
            </h1>
          </div>
          <Link
            to="/friends"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-white dark:bg-[#181816] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
            <span>
              {t('privacy.manageFriendsLink')} ({friends.length})
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-[#9A9A92]" />
          </Link>
        </div>

        {/* Local App Lock (PIN) - Desktop App only */}
        {appLockSupported && (
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Lock className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('appLock.settingsTitle')}
                </h2>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                  {t('appLock.settingsDesc')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {pinEnabled && (
                <button
                  type="button"
                  onClick={() => setAppLocked(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/18 text-xs font-semibold cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{t('appLock.lockNowBtn')}</span>
                  <kbd className="font-mono text-[10px] px-1.5 py-0.2 rounded-md border border-[#2563EB]/25 bg-white/70 dark:bg-[#0C0C0B]/70">
                    Ctrl+L
                  </kbd>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPinError('');
                  setNewPin('');
                  setConfirmPin('');
                  setShowPinForm((prev) => !prev);
                }}
                className="px-3 py-1.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] cursor-pointer"
              >
                {pinEnabled ? t('appLock.changeBtn') : t('appLock.enableBtn')}
              </button>
              {pinEnabled && (
                <button
                  type="button"
                  onClick={handleDisablePin}
                  className="px-3 py-1.5 rounded-xl border border-rose-300/70 dark:border-rose-900/70 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  {t('appLock.disableBtn')}
                </button>
              )}
            </div>
          </div>

          {showPinForm && (
            <form
              onSubmit={handleSavePin}
              className="pt-3 border-t border-[#E4E4E0] dark:border-[#282825] grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('appLock.newPinLabel')}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                    setPinError('');
                  }}
                  placeholder={t('appLock.pinPlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm font-mono tracking-[0.25em] text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('appLock.confirmPinLabel')}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => {
                    setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                    setPinError('');
                  }}
                  placeholder={t('appLock.pinPlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm font-mono tracking-[0.25em] text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              {pinError && (
                <p className="sm:col-span-2 text-xs text-rose-600 dark:text-rose-400">
                  {pinError}
                </p>
              )}
              <div className="sm:col-span-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPinForm(false)}
                  className="px-3.5 py-1.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingPin}
                  className="px-3.5 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {t('common.save')}
                </button>
              </div>
            </form>
          )}

          {pinEnabled && (
            <div className="pt-3 border-t border-[#E4E4E0] dark:border-[#282825] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0]">
                  {t('appLock.autoLockLabel')}
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {([0, 1, 5, 15, 30] as AutoLockMinutes[]).map((min) => {
                    const active = lockPrefs.autoLockMinutes === min;
                    return (
                      <button
                        key={min}
                        type="button"
                        onClick={() => updateAppLockPreferences({ autoLockMinutes: min })}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2563EB] text-white'
                            : 'border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                        }`}
                      >
                        {min === 0
                          ? t('appLock.autoManual')
                          : t('appLock.autoMinutes').replace('{min}', String(min))}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0]">
                    {t('appLock.lockOnSystemLockLabel')}
                  </div>
                  <div className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('appLock.lockOnSystemLockDesc')}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lockPrefs.lockOnSystemLock}
                  onChange={(e) =>
                    updateAppLockPreferences({ lockOnSystemLock: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded accent-[#2563EB] cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0]">
                    {t('appLock.hideNotifLabel')}
                  </div>
                  <div className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('appLock.hideNotifDesc')}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lockPrefs.hideNotificationsWhenLocked}
                  onChange={(e) =>
                    updateAppLockPreferences({ hideNotificationsWhenLocked: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded accent-[#2563EB] cursor-pointer shrink-0"
                />
              </label>
            </div>
          )}
        </section>
        )}

        {/* Hidden Chat PIN */}
        {(() => {
          const hiddenPinSet = hasHiddenChatPin(privateInfo?.settings);
          const handleSaveHiddenPin = async (pin: string) => {
            const fields = await createHiddenChatPinFields(pin);
            await updateUserSettings(profile.uid, {
              ...(privateInfo?.settings || DEFAULT_USER_SETTINGS),
              ...fields,
            });
            await refreshPrivateInfo();
            showToast(t('hidden.pinSavedToast'), 'success');
          };
          const handleRemoveHiddenPin = async () => {
            if (removingHiddenPin) return;
            setRemovingHiddenPin(true);
            try {
              const nextSettings = { ...(privateInfo?.settings || DEFAULT_USER_SETTINGS) };
              delete nextSettings.hiddenChatPinSalt;
              delete nextSettings.hiddenChatPinHash;
              await updateUserSettings(profile.uid, nextSettings);
              const restored = await unhideAllHiddenConversations(profile.uid, ownerUid || undefined);
              await refreshPrivateInfo();
              showToast(
                restored > 0
                  ? t('hidden.pinDisabledRestoredToast', { count: restored })
                  : t('hidden.pinRemovedToast'),
                'info'
              );
            } catch (err: unknown) {
              showToast(t('common.error'), 'error', (err as Error).message);
            } finally {
              setRemovingHiddenPin(false);
            }
          };

          return (
            <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <EyeOff className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                      {t('hidden.settingsTitle')}
                    </h2>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                      {t('hidden.settingsDesc')}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowHiddenPinModal(true)}
                    className="px-3 py-1.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] cursor-pointer"
                  >
                    {hiddenPinSet ? t('hidden.changeBtn') : t('hidden.enableBtn')}
                  </button>
                  {hiddenPinSet && (
                    <button
                      type="button"
                      disabled={removingHiddenPin}
                      onClick={handleRemoveHiddenPin}
                      className="px-3 py-1.5 rounded-xl border border-rose-300/70 dark:border-rose-900/70 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-50"
                    >
                      {t('hidden.disableBtn')}
                    </button>
                  )}
                </div>
              </div>

              <HiddenChatPinModal
                open={showHiddenPinModal}
                mode="setup"
                title={hiddenPinSet ? t('hidden.changeTitle') : undefined}
                onSetupPin={handleSaveHiddenPin}
                onClose={() => setShowHiddenPinModal(false)}
              />
            </section>
          );
        })()}

        {/* Friends & Communication Security */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('privacy.friendsSecurityTitle')}
              </h2>
            </div>
            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
              {t('privacy.friendsSecurityDesc')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
            <div className="flex items-start gap-2.5">
              <MessageSquare className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('privacy.allowMessages')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('privacy.allowMessagesDesc')}
                </p>
              </div>
            </div>
            <select
              value={allowMessagesScope}
              onChange={(e) =>
                updatePrivacy({ privacyAllowMessages: e.target.value as PrivacyScope })
              }
              className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-2 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            >
              <option value="everyone">{t('privacy.everyone')}</option>
              <option value="contacts">{t('privacy.contacts')}</option>
            </select>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
            <div className="flex items-start gap-2.5">
              <Phone className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('privacy.allowCalls')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('privacy.allowCallsDesc')}
                </p>
              </div>
            </div>
            <select
              value={allowCallsScope}
              onChange={(e) =>
                updatePrivacy({ privacyAllowCalls: e.target.value as CallPrivacyScope })
              }
              className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-2 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            >
              <option value="everyone">{t('privacy.everyone')}</option>
              <option value="messaged">{t('privacy.callContacts')}</option>
              <option value="contacts">{t('privacy.contacts')}</option>
            </select>
          </div>

          <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] pt-2 border-t border-[#EFEFEC] dark:border-[#232320]">
            {t('privacy.enforcedNote')}
          </p>
        </section>

        {/* Activity & Visibility */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-5">
          <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
            {t('privacy.activityTitle')}
          </h2>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('privacy.onlineStatus')}
              </p>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('privacy.onlineStatusDesc')}
              </p>
            </div>
            <select
              value={onlineScope}
              onChange={(e) =>
                updatePrivacy({ privacyOnlineStatus: e.target.value as PrivacyScope })
              }
              className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-2 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            >
              <option value="everyone">{t('privacy.everyone')}</option>
              <option value="contacts">{t('privacy.contacts')}</option>
            </select>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
            <div>
              <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('privacy.lastSeen')}
              </p>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('privacy.lastSeenDesc')}
              </p>
            </div>
            <select
              value={lastSeenScope}
              onChange={(e) =>
                updatePrivacy({ privacyLastSeen: e.target.value as PrivacyScope })
              }
              className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-2 text-sm text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            >
              <option value="everyone">{t('privacy.everyone')}</option>
              <option value="contacts">{t('privacy.contacts')}</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
            <div>
              <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('privacy.readReceipts')}
              </p>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('privacy.readReceiptsDesc')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={readReceipts}
              onClick={() => updatePrivacy({ privacyReadReceipts: !readReceipts })}
              className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                readReceipts ? 'bg-[#2563EB]' : 'bg-[#D5D5CE] dark:bg-[#32322D]'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  readReceipts ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </section>

        {/* Blocked Users */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6">
          <div className="flex items-center gap-2 mb-4">
            <Ban className="w-4 h-4 text-rose-500" />
            <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {t('privacy.blockedUsers')} ({blockedUsers.length})
            </h2>
          </div>

          {blockedUsers.length === 0 ? (
            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
              {t('privacy.noBlocked')}
            </p>
          ) : (
            <div className="divide-y divide-[#E4E4E0] dark:divide-[#282825]">
              {blockedUsers.map((b) => (
                <div key={b.targetUid} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                      {b.displayName || t('privacy.userFallback')}
                    </p>
                    <p className="font-mono text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      @{b.username || b.targetUid}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await unblockUser(profile.uid, b.targetUid);
                      showToast(t('chat.userUnblocked'), 'info');
                    }}
                    className="px-3.5 py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    {t('chat.unblock')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
