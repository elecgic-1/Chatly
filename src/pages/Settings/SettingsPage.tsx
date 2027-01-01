import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Sun,
  Moon,
  Monitor,
  Bell,
  Shield,
  LogOut,
  Laptop,
  User,
  ChevronRight,
  Download,
  Globe,
  Trash2,
  AlertTriangle,
  MailCheck,
  Loader2,
  X,
  ArrowUpCircle,
  CheckCircle2,
  RefreshCw,
  BellOff,
  FolderOpen,
  SpellCheck,
  Keyboard,
  HardDrive,
  Zap,
  MonitorOff,
  Database,
  Upload,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { QuickRepliesModal } from '../../components/chat/QuickRepliesModal';
import { LogoutConfirmModal } from '../../components/common/LogoutConfirmModal';
import {
  getAutoDndOnScreenShare,
  setAutoDndOnScreenShare,
} from '../../utils/quickReplies';
import {
  clearLocalMediaVault,
  getAutoSaveLocalMedia,
  getLocalMediaStats,
  hasDesktopLocalMediaVault,
  openLocalMediaFolder,
  setAutoSaveLocalMedia,
  type LocalMediaStats,
} from '../../services/storage/localMediaCache';
import { clearResolvedMediaMemoryCache } from '../../services/storage/firestoreFileStore';
import {
  clearLocalMessageVault,
  exportLocalHistoryBackup,
  getAutoRelayCleanupEnabled,
  getLocalMessageVaultStats,
  getStoredDeviceSyncState,
  hasDesktopLocalMsgVault,
  importLocalHistoryBackup,
  openLocalMessageVaultFolder,
  RELAY_RETENTION_DAYS,
  resolveDeviceSyncState,
  runFullServerRelayCleanup,
  setAutoRelayCleanupEnabled,
  type DeviceSyncState,
  type LocalMessageVaultStats,
} from '../../services/sync/deviceSyncService';
import { DeviceSyncController } from '../../components/sync/DeviceSyncController';
import { subscribeUserConversations } from '../../services/conversations/conversationService';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import {
  evaluateDesktopUpdateStatus,
  readDesktopBuildInfo,
  UpdatePromptModal,
} from '../../components/common/UpdateNotifier';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { TRANSLATIONS } from '../../i18n/translations';
import {
  DEFAULT_USER_SETTINGS,
  formatShortSessionCode,
  getCurrentSessionId,
  revokeAllOtherSessions,
  revokeDeviceSession,
  subscribeDeviceSessions,
  updateUserSettings,
} from '../../services/users/userService';
import { requestPushNotificationsPermission } from '../../services/notifications/notificationService';
import { logoutCurrentUser, requestRegistrationOtp } from '../../services/auth/authService';
import {
  fetchAdminConfig,
  fetchPublicDesktopDownloadUrl,
  subscribePublicAppConfig,
} from '../../services/admin/adminService';
import {
  cancelSelfAccountDeletion,
  formatDeletionRemaining,
  isDeletionExpired,
  scheduleSelfAccountDeletion,
  verifyOwnEmailForDeletion,
} from '../../services/users/accountDeletionService';
import type {
  AdminAppConfig,
  AppLanguage,
  Conversation,
  DeviceSessionRecord,
  ThemeMode,
  UserSettings,
} from '../../types/chatly';
import { formatConversationTime, formatFileSize } from '../../utils/validation';

export default function SettingsPage() {
  const navigate = useNavigate();
  const { firebaseUser, profile, privateInfo, isAdmin, deletionRecord, refreshPrivateInfo } = useAuth();
  const { theme, setTheme } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const { showToast } = useToast();
  const isVi = language === 'vi';

  const [settings, setSettings] = useState<UserSettings>(
    privateInfo?.settings || DEFAULT_USER_SETTINGS
  );
  const [sessions, setSessions] = useState<DeviceSessionRecord[]>([]);
  const [revoking, setRevoking] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState('');

  // Desktop version & update check state
  const [currentVersion, setCurrentVersion] = useState('');
  const [currentBuildCode, setCurrentBuildCode] = useState('');
  const [releaseConfig, setReleaseConfig] = useState<AdminAppConfig | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckError, setUpdateCheckError] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [autoStartEnabled, setAutoStartEnabled] = useState(false);
  const [autoStartBusy, setAutoStartBusy] = useState(false);
  const [dndState, setDndState] = useState<{
    active: boolean;
    until: number;
    mode: 'off' | 'timed' | 'forever';
  }>({ active: false, until: 0, mode: 'off' });
  const [spellcheckMode, setSpellcheckMode] = useState<'both' | 'vi' | 'en' | 'off'>('both');
  const [downloadDirInfo, setDownloadDirInfo] = useState<{
    dir: string;
    defaultDir: string;
    isCustom: boolean;
  } | null>(null);
  const [startMinimized, setStartMinimized] = useState(false);
  const [shortcutState, setShortcutState] = useState<{
    ok: boolean;
    toggleRegistered: boolean;
    captureRegistered: boolean;
    config: {
      toggleEnabled: boolean;
      toggleAccel: string;
      captureEnabled: boolean;
      captureAccel: string;
    };
  }>({
    ok: true,
    toggleRegistered: true,
    captureRegistered: true,
    config: {
      toggleEnabled: false,
      toggleAccel: 'CommandOrControl+Shift+C',
      captureEnabled: true,
      captureAccel: 'CommandOrControl+Alt+A',
    },
  });
  const [cacheSizeBytes, setCacheSizeBytes] = useState<number | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [autoDndScreenShare, setAutoDndScreenShare] = useState<boolean>(() =>
    getAutoDndOnScreenShare()
  );
  const [webStorageBytes, setWebStorageBytes] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    let total = 0;
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i) || '';
        const v = window.localStorage.getItem(k) || '';
        total += (k.length + v.length) * 2;
      }
    } catch {
      // ignore
    }
    return total;
  });
  const [clearingWebCache, setClearingWebCache] = useState(false);
  const [autoSaveLocalMedia, setAutoSaveLocalMediaState] = useState<boolean>(() =>
    getAutoSaveLocalMedia()
  );
  const [localMediaStats, setLocalMediaStats] = useState<LocalMediaStats | null>(null);
  const [clearingLocalMedia, setClearingLocalMedia] = useState(false);
  const [syncState, setSyncState] = useState<DeviceSyncState | null>(() =>
    profile?.uid ? getStoredDeviceSyncState(profile.uid) : null
  );
  const [syncConversations, setSyncConversations] = useState<Conversation[]>([]);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [msgVaultStats, setMsgVaultStats] = useState<LocalMessageVaultStats | null>(null);
  const [autoRelayCleanup, setAutoRelayCleanupState] = useState<boolean>(() =>
    getAutoRelayCleanupEnabled()
  );
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [cleaningRelay, setCleaningRelay] = useState(false);
  const [clearVaultModalOpen, setClearVaultModalOpen] = useState(false);
  const [clearingVault, setClearingVault] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  // Permanent account deletion modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpError, setOtpError] = useState('');
  const [cancellingDeletion, setCancellingDeletion] = useState(false);

  const isDesktopApp =
    typeof window !== 'undefined' && Boolean(window.chatlyDesktop?.isDesktop);
  const supportsDnd =
    isDesktopApp && typeof window.chatlyDesktop?.setDndMode === 'function';
  const supportsSpellcheck =
    isDesktopApp && typeof window.chatlyDesktop?.setSpellcheckMode === 'function';
  const supportsDownloadDir =
    isDesktopApp && typeof window.chatlyDesktop?.chooseDownloadDir === 'function';
  const supportsStartMinimized =
    isDesktopApp && typeof window.chatlyDesktop?.setStartMinimized === 'function';
  const supportsGlobalShortcuts =
    isDesktopApp && typeof window.chatlyDesktop?.setGlobalShortcuts === 'function';
  const supportsCacheControl =
    isDesktopApp && typeof window.chatlyDesktop?.clearCache === 'function';
  const hasMissingDesktopFeatures =
    isDesktopApp && (!supportsDnd || !supportsSpellcheck || !supportsDownloadDir);
  const hasMissingMoreDesktopFeatures =
    isDesktopApp &&
    supportsDnd &&
    supportsSpellcheck &&
    supportsDownloadDir &&
    (!supportsStartMinimized || !supportsGlobalShortcuts || !supportsCacheControl);

  useEffect(() => {
    if (isDesktopApp) {
      let cancelled = false;
      readDesktopBuildInfo().then((info) => {
        if (cancelled) return;
        setCurrentVersion(info.version);
        setCurrentBuildCode(info.buildCode);
      });
      const unsubConfig = subscribePublicAppConfig((cfg) => {
        if (!cancelled && cfg) setReleaseConfig(cfg);
      });
      window.chatlyDesktop
        ?.getAutoStart?.()
        .then((enabled) => {
          if (!cancelled) setAutoStartEnabled(Boolean(enabled));
        })
        .catch(() => {});
      window.chatlyDesktop
        ?.getDndState?.()
        .then((state) => {
          if (!cancelled && state) setDndState(state);
        })
        .catch(() => {});
      window.chatlyDesktop
        ?.getSpellcheckMode?.()
        .then((mode) => {
          if (!cancelled && mode) setSpellcheckMode(mode);
        })
        .catch(() => {});
      window.chatlyDesktop
        ?.getDownloadDir?.()
        .then((info) => {
          if (!cancelled && info) setDownloadDirInfo(info);
        })
        .catch(() => {});
      window.chatlyDesktop
        ?.getStartMinimized?.()
        .then((enabled) => {
          if (!cancelled) setStartMinimized(Boolean(enabled));
        })
        .catch(() => {});
      window.chatlyDesktop
        ?.getGlobalShortcuts?.()
        .then((res) => {
          if (!cancelled && res?.config) setShortcutState(res);
        })
        .catch(() => {});
      window.chatlyDesktop
        ?.getCacheSize?.()
        .then((bytes) => {
          if (!cancelled && typeof bytes === 'number') setCacheSizeBytes(bytes);
        })
        .catch(() => {});
      const unsubDnd = window.chatlyDesktop?.onDndChange?.((state) => {
        if (!cancelled && state) setDndState(state);
      });
      return () => {
        cancelled = true;
        unsubConfig();
        unsubDnd?.();
      };
    }
    let cancelled = false;
    fetchPublicDesktopDownloadUrl().then((url) => {
      if (!cancelled && url) setDownloadUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [isDesktopApp]);

  useEffect(() => {
    let cancelled = false;
    getLocalMediaStats()
      .then((stats) => {
        if (!cancelled) setLocalMediaStats(stats);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!profile?.uid) return;
    let cancelled = false;
    const refreshStats = () => {
      getLocalMessageVaultStats(profile.uid)
        .then((stats) => {
          if (!cancelled) setMsgVaultStats(stats);
        })
        .catch(() => {});
    };
    refreshStats();
    const onVaultUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid?: string }>).detail;
      if (!detail?.uid || detail.uid === profile.uid) {
        refreshStats();
      }
    };
    window.addEventListener('chatly:local-vault-updated', onVaultUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('chatly:local-vault-updated', onVaultUpdated);
    };
  }, [profile?.uid]);

  useEffect(() => {
    if (!profile?.uid) return;
    let cancelled = false;
    resolveDeviceSyncState(profile.uid).then((st) => {
      if (!cancelled) setSyncState(st);
    });
    const unsubConvs = subscribeUserConversations(profile.uid, (list) => {
      if (!cancelled) setSyncConversations(list);
    });
    const onSyncEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid?: string; state?: DeviceSyncState }>).detail;
      if (detail?.uid === profile.uid && detail.state) {
        setSyncState(detail.state);
      }
    };
    window.addEventListener('chatly:device-sync-state-change', onSyncEvent);
    return () => {
      cancelled = true;
      unsubConvs();
      window.removeEventListener('chatly:device-sync-state-change', onSyncEvent);
    };
  }, [profile?.uid]);

  const currentSessionId = getCurrentSessionId();

  useEffect(() => {
    if (privateInfo?.settings) {
      setSettings(privateInfo.settings);
    }
  }, [privateInfo]);

  useEffect(() => {
    if (!profile) return;
    return subscribeDeviceSessions(profile.uid, setSessions);
  }, [profile?.uid]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setOtpCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpCooldown]);

  if (!profile) return null;

  const accountEmail = (privateInfo?.email || firebaseUser?.email || '').trim();
  const hasPendingDeletion = Boolean(
    deletionRecord && !deletionRecord.purged && !isDeletionExpired(deletionRecord)
  );

  const openDeleteModal = () => {
    setOtpError('');
    setOtpCode('');
    setOtpSent(false);
    setDeleteModalOpen(true);
  };

  const handleSendDeleteOtp = async () => {
    if (!accountEmail || otpSending || otpCooldown > 0) return;
    setOtpError('');
    setOtpSending(true);
    try {
      const res = await requestRegistrationOtp({
        email: accountEmail,
        username: profile.username,
        displayName: profile.displayName,
        purpose: 'verify',
      });
      setOtpSent(true);
      setOtpCooldown(res.cooldownSeconds || 120);
      showToast(t('del.otpSentTitle'), 'success', t('del.otpSentDesc', { email: res.maskedEmail }));
    } catch (err: unknown) {
      const e = err as Error & { retryAfterSeconds?: number };
      if (typeof e.retryAfterSeconds === 'number' && e.retryAfterSeconds > 0) {
        setOtpCooldown(e.retryAfterSeconds);
      }
      setOtpError(e.message || t('del.otpSendFailed'));
    } finally {
      setOtpSending(false);
    }
  };

  const handleConfirmSelfDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOtp = otpCode.replace(/\D/g, '').slice(0, 6);
    if (!accountEmail || cleanOtp.length !== 6 || otpVerifying) return;
    setOtpError('');
    setOtpVerifying(true);
    try {
      await verifyOwnEmailForDeletion({
        email: accountEmail,
        otp: cleanOtp,
      });
      await scheduleSelfAccountDeletion(profile.uid, profile);
      setDeleteModalOpen(false);
      showToast(t('del.scheduledSelfToast'), 'info', t('del.scheduledSelfDesc'));
    } catch (err: unknown) {
      setOtpError((err as Error).message || t('del.otpVerifyFailed'));
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleCancelSelfDelete = async () => {
    if (cancellingDeletion) return;
    setCancellingDeletion(true);
    try {
      await cancelSelfAccountDeletion(profile.uid);
      showToast(t('del.cancelledToast'), 'success');
    } catch (err: unknown) {
      showToast(t('common.error'), 'error', (err as Error).message);
    } finally {
      setCancellingDeletion(false);
    }
  };

  const persistSettings = async (next: UserSettings) => {
    setSettings(next);
    try {
      await updateUserSettings(profile.uid, next);
      await refreshPrivateInfo();
    } catch (err: unknown) {
      showToast(t('settings.saveFailed'), 'error', (err as Error).message);
    }
  };

  const handleThemeSelect = (mode: ThemeMode) => {
    setTheme(mode);
    persistSettings({ ...settings, theme: mode });
  };

  const handleLanguageSelect = (lang: AppLanguage) => {
    if (lang === language && settings.language === lang) return;
    setLanguage(lang);
    persistSettings({ ...settings, language: lang });
    showToast(TRANSLATIONS[lang]['settings.languageUpdated'], 'success');
  };

  const handlePushToggle = async () => {
    if (!settings.pushNotifications) {
      const granted = await requestPushNotificationsPermission(profile.uid);
      if (!granted) {
        showToast(t('settings.pushDenied'), 'error', t('settings.pushDeniedDesc'));
        return;
      }
      persistSettings({ ...settings, pushNotifications: true });
      showToast(t('settings.pushEnabled'), 'success');
    } else {
      persistSettings({ ...settings, pushNotifications: false });
    }
  };

  const handleAutoStartToggle = async () => {
    const setter = window.chatlyDesktop?.setAutoStart;
    if (!setter || autoStartBusy) return;
    const next = !autoStartEnabled;
    setAutoStartBusy(true);
    try {
      const saved = Boolean(await setter(next));
      setAutoStartEnabled(saved);
      showToast(
        saved ? t('settings.autoStartEnabledToast') : t('settings.autoStartDisabledToast'),
        'success'
      );
    } catch {
      showToast(t('settings.autoStartFailedToast'), 'error');
    } finally {
      setAutoStartBusy(false);
    }
  };

  const handleDndSelect = async (mode: 'off' | '1h' | '8h' | 'forever') => {
    const setter = window.chatlyDesktop?.setDndMode;
    if (!setter) return;
    try {
      const next = await setter(mode);
      if (next) setDndState(next);
    } catch {
      // Ignore bridge error
    }
  };

  const handleSpellcheckSelect = async (mode: 'both' | 'vi' | 'en' | 'off') => {
    const setter = window.chatlyDesktop?.setSpellcheckMode;
    if (!setter) return;
    try {
      const saved = await setter(mode);
      if (saved) setSpellcheckMode(saved);
    } catch {
      // Ignore bridge error
    }
  };

  const handleChooseDownloadDir = async () => {
    const chooser = window.chatlyDesktop?.chooseDownloadDir;
    if (!chooser) return;
    try {
      const next = await chooser();
      if (next) setDownloadDirInfo(next);
    } catch {
      // Ignore bridge error
    }
  };

  const handleResetDownloadDir = async () => {
    const resetter = window.chatlyDesktop?.resetDownloadDir;
    if (!resetter) return;
    try {
      const next = await resetter();
      if (next) setDownloadDirInfo(next);
    } catch {
      // Ignore bridge error
    }
  };

  const handleStartMinimizedToggle = async () => {
    const setter = window.chatlyDesktop?.setStartMinimized;
    if (!setter) return;
    try {
      const saved = Boolean(await setter(!startMinimized));
      setStartMinimized(saved);
    } catch {
      // Ignore bridge error
    }
  };

  const handleUpdateGlobalShortcuts = async (
    nextConfig: typeof shortcutState.config
  ) => {
    const setter = window.chatlyDesktop?.setGlobalShortcuts;
    if (!setter) return;
    try {
      const res = await setter(nextConfig);
      if (res?.config) setShortcutState(res);
    } catch {
      // Ignore bridge error
    }
  };

  const handleClearCache = async () => {
    const clearer = window.chatlyDesktop?.clearCache;
    if (!clearer || clearingCache) return;
    setClearingCache(true);
    try {
      const nextSize = await clearer();
      if (typeof nextSize === 'number') setCacheSizeBytes(nextSize);
      showToast(t('settings.cacheClearedToast'), 'success');
    } catch {
      // Ignore bridge error
    } finally {
      setClearingCache(false);
    }
  };

  const updateEval = evaluateDesktopUpdateStatus({
    currentVersion,
    currentBuildCode,
    config: releaseConfig,
  });

  const handleCheckForUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateCheckError(false);
    try {
      const [info, cfg] = await Promise.all([readDesktopBuildInfo(), fetchAdminConfig()]);
      setCurrentVersion(info.version);
      setCurrentBuildCode(info.buildCode);
      setReleaseConfig(cfg);
      const nextEval = evaluateDesktopUpdateStatus({
        currentVersion: info.version,
        currentBuildCode: info.buildCode,
        config: cfg,
      });
      if (nextEval.status === 'update-available') {
        showToast(
          t('settings.updateAvailableToast', { version: `v${nextEval.latestVersion}` }),
          'info'
        );
      } else if (nextEval.status === 'up-to-date') {
        showToast(
          t('settings.upToDateToast', {
            version: info.version ? `v${info.version}` : `v${nextEval.latestVersion}`,
          }),
          'success'
        );
      } else {
        showToast(t('settings.noUpdateInfo'), 'info');
      }
    } catch {
      setUpdateCheckError(true);
      showToast(t('settings.checkUpdateFailed'), 'error');
    } finally {
      setCheckingUpdate(false);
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
        <div className="pb-2 border-b border-[#E4E4E0] dark:border-[#282825]">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0]">
            {t('settings.title')}
          </h1>
          <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92] mt-1">
            {t('settings.subtitle')}
          </p>
        </div>

        {/* Account & Profile Shortcuts */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] divide-y divide-[#E4E4E0] dark:divide-[#282825] overflow-hidden">
          <Link
            to="/profile"
            className="flex items-center justify-between p-5 hover:bg-[#EFEFEC]/60 dark:hover:bg-[#232320]/60 transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                <User className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('settings.accountTitle')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate">
                  {profile.displayName} · @{profile.username}
                  {privateInfo?.email ? ` · ${privateInfo.email}` : ''}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#9A9A92] shrink-0" />
          </Link>

          <Link
            to="/settings/privacy"
            className="flex items-center justify-between p-5 hover:bg-[#EFEFEC]/60 dark:hover:bg-[#232320]/60 transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#EFEFEC] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('settings.privacyTitle')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.privacyDesc')}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#9A9A92] shrink-0" />
          </Link>

          {!isDesktopApp && downloadUrl && (
            <a
              href={downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between p-5 hover:bg-[#EFEFEC]/60 dark:hover:bg-[#232320]/60 transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                  <Download className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    {t('settings.downloadTitle')}
                  </p>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('settings.downloadDesc')}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#9A9A92] shrink-0" />
            </a>
          )}

          {isAdmin && (
            <Link
              to="/admin"
              className="flex items-center justify-between p-5 hover:bg-[#EFEFEC]/60 dark:hover:bg-[#232320]/60 transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    {t('settings.adminTitle')}
                  </p>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('settings.adminDesc')}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#9A9A92] shrink-0" />
            </Link>
          )}
        </section>

        {/* Language */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6">
          <div className="flex items-center gap-2.5 mb-1">
            <Globe className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
            <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {t('lang.label')}
            </h2>
          </div>
          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mb-4">
            {t('lang.desc')}
          </p>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                { id: 'en', label: 'English', code: 'EN' },
                { id: 'vi', label: 'Tiếng Việt', code: 'VI' },
              ] as const
            ).map((opt) => {
              const active = language === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleLanguageSelect(opt.id)}
                  className={`flex items-center justify-center gap-2.5 p-3.5 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-[#2563EB] dark:border-[#60A5FA] bg-[#2563EB]/[0.08] text-[#2563EB] dark:text-[#60A5FA]'
                      : 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-md bg-black/5 dark:bg-white/10">
                    {opt.code}
                  </span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Appearance */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6">
          <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0] mb-4">
            {t('settings.appearance')}
          </h2>
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                { id: 'light', label: t('settings.themeLight'), icon: Sun },
                { id: 'dark', label: t('settings.themeDark'), icon: Moon },
                { id: 'system', label: t('settings.themeSystem'), icon: Monitor },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleThemeSelect(opt.id)}
                  className={`flex flex-col items-center justify-center gap-2 p-4 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-[#2563EB] dark:border-[#60A5FA] bg-[#2563EB]/[0.08] text-[#2563EB] dark:text-[#60A5FA]'
                      : 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Notifications */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-5">
          <div className="flex items-center gap-2.5 pb-1">
            <Bell className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
            <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
              {t('settings.notifications')}
            </h2>
          </div>

          {[
            {
              key: 'messageNotifications' as const,
              label: t('settings.msgNotif'),
              desc: t('settings.msgNotifDesc'),
            },
            {
              key: 'groupNotifications' as const,
              label: t('settings.groupNotif'),
              desc: t('settings.groupNotifDesc'),
            },
            {
              key: 'soundEnabled' as const,
              label: t('settings.sound'),
              desc: t('settings.soundDesc'),
            },
          ].map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">{row.label}</p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">{row.desc}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings[row.key]}
                onClick={() => persistSettings({ ...settings, [row.key]: !settings[row.key] })}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                  settings[row.key] ? 'bg-[#2563EB]' : 'bg-[#D5D5CE] dark:bg-[#32322D]'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    settings[row.key] ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          ))}

          <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
            <div>
              <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                {t('settings.browserPush')}
              </p>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('settings.browserPushDesc')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.pushNotifications}
              onClick={handlePushToggle}
              className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                settings.pushNotifications ? 'bg-[#2563EB]' : 'bg-[#D5D5CE] dark:bg-[#32322D]'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  settings.pushNotifications ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </section>

        {/* Security & Sessions */}
        {(() => {
          const activeSessions = sessions
            .filter((sess) => !sess.revoked)
            .sort((a, b) => {
              if (a.sessionId === currentSessionId) return -1;
              if (b.sessionId === currentSessionId) return 1;
              return (b.lastActiveAt?.toMillis?.() || 0) - (a.lastActiveAt?.toMillis?.() || 0);
            });
          const hasOtherActiveSessions = activeSessions.some(
            (sess) => sess.sessionId !== currentSessionId
          );

          return (
            <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    {t('settings.activeDevices')}
                  </h2>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('settings.activeDevicesDesc')}
                  </p>
                </div>
                {hasOtherActiveSessions && (
                  <button
                    type="button"
                    disabled={revoking}
                    onClick={async () => {
                      setRevoking(true);
                      try {
                        await revokeAllOtherSessions(profile.uid);
                        showToast(t('settings.sessionsRevoked'), 'success');
                      } finally {
                        setRevoking(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl border border-rose-300/70 dark:border-rose-900/70 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-60"
                  >
                    {revoking ? t('settings.revoking') : t('settings.signOutOthers')}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {activeSessions.length === 0 ? (
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] py-2">
                    {t('settings.noSessions')}
                  </p>
                ) : (
                  activeSessions.map((sess) => {
                    const isCurrent = sess.sessionId === currentSessionId;
                    const isDesktopSess =
                      sess.deviceLabel.startsWith('EChatly Desktop') ||
                      sess.deviceLabel.startsWith('Chatly Desktop');
                    const shortCode = formatShortSessionCode(sess.sessionId);
                    return (
                      <div
                        key={sess.sessionId}
                        className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B]"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {isDesktopSess ? (
                            <Monitor className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                          ) : (
                            <Laptop className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                              {sess.deviceLabel}
                              {isCurrent ? ` (${t('settings.thisDevice')})` : ''}
                            </p>
                            <p className="font-mono text-[11px] text-[#6E6E68] dark:text-[#9A9A92] tabular-nums">
                              {t('settings.activeTime', {
                                time: formatConversationTime(sess.lastActiveAt),
                              })}
                              {shortCode ? ` · ${shortCode}` : ''}
                            </p>
                          </div>
                        </div>
                        {!isCurrent && (
                          <button
                            type="button"
                            disabled={revokingSessionId === sess.sessionId || revoking}
                            onClick={async () => {
                              setRevokingSessionId(sess.sessionId);
                              try {
                                await revokeDeviceSession(profile.uid, sess.sessionId);
                                showToast(t('settings.sessionRevoked'), 'success');
                              } finally {
                                setRevokingSessionId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-300/60 dark:border-rose-900/60 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                          >
                            {revokingSessionId === sess.sessionId ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <LogOut className="w-3 h-3" />
                            )}
                            {t('settings.signOutDevice')}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          );
        })()}

        {/* Desktop App Settings */}
        {isDesktopApp && (
          <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-5">
            <div className="flex items-start gap-2.5">
              <Laptop className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {t('settings.desktopTitle')}
                </h2>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.desktopDesc')}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
              <div>
                <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                  {t('settings.autoStartTitle')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.autoStartDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoStartEnabled}
                disabled={autoStartBusy}
                onClick={handleAutoStartToggle}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-50 ${
                  autoStartEnabled ? 'bg-[#2563EB]' : 'bg-[#D5D5CE] dark:bg-[#32322D]'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    autoStartEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {hasMissingDesktopFeatures && (
              <div className="pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                  {t('settings.desktopUpgradeNotice')}
                </p>
              </div>
            )}

            {/* Do Not Disturb */}
            {supportsDnd && (
              <div className="pt-4 border-t border-[#E4E4E0] dark:border-[#282825] space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <BellOff className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                        {t('settings.dndTitle')}
                      </p>
                      <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                        {t('settings.dndDesc')}
                      </p>
                    </div>
                  </div>
                  {dndState.active && dndState.mode === 'timed' && dndState.until > Date.now() && (
                    <span className="text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] whitespace-nowrap shrink-0">
                      {t('settings.dndActiveUntil', {
                        time: new Date(dndState.until).toLocaleTimeString(
                          isVi ? 'vi-VN' : 'en-US',
                          { hour: '2-digit', minute: '2-digit' }
                        ),
                      })}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'off', label: t('settings.dndOff') },
                      { id: '1h', label: t('settings.dnd1h') },
                      { id: '8h', label: t('settings.dnd8h') },
                      { id: 'forever', label: t('settings.dndForever') },
                    ] as const
                  ).map((opt) => {
                    const isActive =
                      (opt.id === 'off' && dndState.mode === 'off') ||
                      (opt.id === 'forever' && dndState.mode === 'forever') ||
                      (dndState.mode === 'timed' &&
                        opt.id === '1h' &&
                        dndState.until - Date.now() <= 2 * 60 * 60 * 1000) ||
                      (dndState.mode === 'timed' &&
                        opt.id === '8h' &&
                        dndState.until - Date.now() > 2 * 60 * 60 * 1000);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleDndSelect(opt.id)}
                        className={`px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer truncate ${
                          isActive
                            ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                            : 'border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Spellcheck Language */}
            {supportsSpellcheck && (
              <div className="pt-4 border-t border-[#E4E4E0] dark:border-[#282825] space-y-3">
                <div className="flex items-start gap-2.5">
                  <SpellCheck className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                      {t('settings.spellcheckTitle')}
                    </p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      {t('settings.spellcheckDesc')}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'both', label: t('settings.spellcheckBoth') },
                      { id: 'vi', label: t('settings.spellcheckVi') },
                      { id: 'en', label: t('settings.spellcheckEn') },
                      { id: 'off', label: t('settings.spellcheckOff') },
                    ] as const
                  ).map((opt) => {
                    const isActive = spellcheckMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSpellcheckSelect(opt.id)}
                        className={`px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer truncate ${
                          isActive
                            ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                            : 'border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Download Folder */}
            {supportsDownloadDir && (
              <div className="pt-4 border-t border-[#E4E4E0] dark:border-[#282825] space-y-3">
                <div className="flex items-start gap-2.5">
                  <FolderOpen className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                      {t('settings.downloadDirTitle')}
                    </p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      {t('settings.downloadDirDesc')}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div
                    title={downloadDirInfo?.dir || ''}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] font-mono text-xs text-[#141413] dark:text-[#F5F4F0] truncate"
                  >
                    {downloadDirInfo?.dir || t('settings.downloadDirDefault')}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleChooseDownloadDir}
                      className="px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {t('settings.downloadDirChange')}
                    </button>
                    {downloadDirInfo?.isCustom && (
                      <button
                        type="button"
                        onClick={handleResetDownloadDir}
                        className="px-3 py-2 rounded-xl text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {t('settings.downloadDirReset')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {hasMissingMoreDesktopFeatures && (
              <div className="pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                  {t('settings.desktopUpgradeMoreNotice')}
                </p>
              </div>
            )}

            {/* Start Minimized to Tray */}
            {supportsStartMinimized && (
              <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
                <div>
                  <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                    {t('settings.startMinimizedTitle')}
                  </p>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('settings.startMinimizedDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={startMinimized}
                  onClick={handleStartMinimizedToggle}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                    startMinimized ? 'bg-[#2563EB]' : 'bg-[#D5D5CE] dark:bg-[#32322D]'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      startMinimized ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            )}

            {/* Global Shortcuts */}
            {supportsGlobalShortcuts && (
              <div className="pt-4 border-t border-[#E4E4E0] dark:border-[#282825] space-y-3">
                <div className="flex items-start gap-2.5">
                  <Keyboard className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                      {t('settings.shortcutsTitle')}
                    </p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      {t('settings.shortcutsDesc')}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={shortcutState.config.toggleEnabled}
                        onClick={() =>
                          handleUpdateGlobalShortcuts({
                            ...shortcutState.config,
                            toggleEnabled: !shortcutState.config.toggleEnabled,
                          })
                        }
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                          shortcutState.config.toggleEnabled
                            ? 'bg-[#2563EB]'
                            : 'bg-[#D5D5CE] dark:bg-[#32322D]'
                        }`}
                      >
                        <span
                          className={`block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
                            shortcutState.config.toggleEnabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                      <div>
                        <p className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0]">
                          {t('settings.shortcutToggleWin')}
                        </p>
                        {shortcutState.config.toggleEnabled && !shortcutState.toggleRegistered && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400">
                            {t('settings.shortcutConflict')}
                          </p>
                        )}
                      </div>
                    </div>
                    <select
                      value={shortcutState.config.toggleAccel}
                      onChange={(e) =>
                        handleUpdateGlobalShortcuts({
                          ...shortcutState.config,
                          toggleAccel: e.target.value,
                        })
                      }
                      className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-1.5 font-mono text-xs text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="CommandOrControl+Shift+C">Ctrl + Shift + C</option>
                      <option value="CommandOrControl+Shift+Space">Ctrl + Shift + Space</option>
                      <option value="CommandOrControl+Alt+C">Ctrl + Alt + C</option>
                      <option value="Alt+Shift+C">Alt + Shift + C</option>
                    </select>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={shortcutState.config.captureEnabled}
                        onClick={() =>
                          handleUpdateGlobalShortcuts({
                            ...shortcutState.config,
                            captureEnabled: !shortcutState.config.captureEnabled,
                          })
                        }
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                          shortcutState.config.captureEnabled
                            ? 'bg-[#2563EB]'
                            : 'bg-[#D5D5CE] dark:bg-[#32322D]'
                        }`}
                      >
                        <span
                          className={`block w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${
                            shortcutState.config.captureEnabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                      <div>
                        <p className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0]">
                          {t('settings.shortcutCapture')}
                        </p>
                        {shortcutState.config.captureEnabled && !shortcutState.captureRegistered && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400">
                            {t('settings.shortcutConflict')}
                          </p>
                        )}
                      </div>
                    </div>
                    <select
                      value={shortcutState.config.captureAccel}
                      onChange={(e) =>
                        handleUpdateGlobalShortcuts({
                          ...shortcutState.config,
                          captureAccel: e.target.value,
                        })
                      }
                      className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-1.5 font-mono text-xs text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="CommandOrControl+Alt+A">Ctrl + Alt + A</option>
                      <option value="CommandOrControl+Shift+X">Ctrl + Shift + X</option>
                      <option value="CommandOrControl+Shift+S">Ctrl + Shift + S</option>
                      <option value="Alt+Shift+A">Alt + Shift + A</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Cache Size & Clear Cache */}
            {supportsCacheControl && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#E4E4E0] dark:border-[#282825]">
                <div className="flex items-start gap-2.5 min-w-0">
                  <HardDrive className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                      {t('settings.cacheTitle')}
                    </p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      {t('settings.cacheDesc')}
                    </p>
                    {cacheSizeBytes !== null && (
                      <p className="text-[11px] font-mono text-[#2563EB] dark:text-[#60A5FA] mt-1 tabular-nums">
                        {t('settings.cacheSizeLabel', {
                          size: formatFileSize(cacheSizeBytes),
                        })}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={handleClearCache}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {clearingCache && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {clearingCache ? t('settings.clearingCache') : t('settings.clearCacheBtn')}
                  </span>
                </button>
              </div>
            )}
          </section>
        )}

        {/* Version & Updates (Desktop App) */}
        {isDesktopApp && (
          <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <ArrowUpCircle className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    {t('settings.versionTitle')}
                  </h2>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('settings.versionDesc')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={checkingUpdate}
                onClick={handleCheckForUpdate}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                {checkingUpdate ? t('settings.checkingUpdate') : t('settings.checkForUpdate')}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-4 space-y-1">
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.currentVersion')}
                </p>
                <p className="font-mono text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {currentVersion ? `v${currentVersion}` : '—'}
                </p>
                <p className="font-mono text-[11px] text-[#85847E] truncate">
                  {currentBuildCode || t('settings.noFormatCode')}
                </p>
              </div>

              <div className="rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-4 space-y-1">
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.newestVersion')}
                </p>
                <p className="font-mono text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                  {updateEval.latestVersion ? `v${updateEval.latestVersion}` : '—'}
                </p>
                <p className="font-mono text-[11px] text-[#85847E] truncate">
                  {updateEval.targetFormatCode || t('settings.noFormatCode')}
                </p>
              </div>
            </div>

            {updateCheckError ? (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                {t('settings.checkUpdateFailed')}
              </p>
            ) : updateEval.status === 'update-available' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/6 px-4 py-3">
                <p className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA]">
                  {t('settings.updateAvailable', { version: `v${updateEval.latestVersion}` })}
                </p>
                <button
                  type="button"
                  onClick={() => setUpdateModalOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('settings.viewUpdate')}
                </button>
              </div>
            ) : updateEval.status === 'up-to-date' ? (
              <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t('settings.upToDate')}</span>
              </div>
            ) : releaseConfig ? (
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('settings.noUpdateInfo')}
              </p>
            ) : null}
          </section>
        )}

        {/* Productivity & Local Data (Web + Desktop) */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 space-y-4">
          <div className="flex items-start gap-2.5">
            <Zap className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('settings.productivityTitle')}
              </h2>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('settings.productivityDesc')}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#EFEFEC] dark:border-[#242421]">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                {t('qr.title')}
              </p>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                {t('qr.subtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setQuickRepliesOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer shrink-0"
            >
              <Zap className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              {t('qr.manage')}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#EFEFEC] dark:border-[#242421]">
            <div className="flex items-start gap-2.5 min-w-0">
              <MonitorOff className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                  {t('settings.autoDndShareTitle')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.autoDndShareDesc')}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoDndScreenShare}
              onClick={() => {
                const next = !autoDndScreenShare;
                setAutoDndScreenShare(next);
                setAutoDndOnScreenShare(next);
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                autoDndScreenShare ? 'bg-[#2563EB]' : 'bg-[#D6D6D0] dark:bg-[#32322E]'
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                  autoDndScreenShare ? 'translate-x-5.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Multi-device History Sync (Zalo-style) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[#EFEFEC] dark:border-[#242421]">
            <div className="flex items-start gap-2.5 min-w-0">
              <RefreshCw className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                  {isVi ? 'Đồng bộ lịch sử giữa các thiết bị' : 'Multi-device history sync'}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {isVi
                    ? 'Hỗ trợ đồng bộ 2 chiều (P2P) giữa PC ↔ Mobile, PC ↔ PC và Mobile ↔ Mobile — không bị giới hạn 1 chiều như Zalo. Thiết bị mới ẩn tin cũ cho tới khi đồng bộ; riêng "Tài liệu của tôi" luôn xem được ngay.'
                    : 'Supports full 2-way P2P sync across PC ↔ Mobile, PC ↔ PC, and Mobile ↔ Mobile. New devices hide older chats until synced; "My Document" is always available.'}
                </p>
                {syncState && (
                  <p
                    className={`text-[11px] font-medium mt-1 ${
                      syncState.status === 'pending_sync'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {syncState.status === 'pending_sync'
                      ? isVi
                        ? 'Trạng thái: Chưa đồng bộ lịch sử cũ'
                        : 'Status: Old history not synced yet'
                      : syncState.status === 'synced'
                        ? isVi
                          ? syncState.syncedFromLabel
                            ? `Trạng thái: Đã đồng bộ từ ${syncState.syncedFromLabel}`
                            : 'Trạng thái: Đã đồng bộ'
                          : syncState.syncedFromLabel
                            ? `Status: Synced from ${syncState.syncedFromLabel}`
                            : 'Status: Synced'
                        : isVi
                          ? 'Trạng thái: Thiết bị gốc (đã tin cậy)'
                          : 'Status: Trusted device'}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>{isVi ? 'Đồng bộ từ thiết bị khác' : 'Sync from another device'}</span>
            </button>
          </div>

          {/* Zalo-style Local Message Vault, Backup/Restore & 14-day Server Relay Cleanup */}
          <div className="space-y-3 pt-3 border-t border-[#EFEFEC] dark:border-[#242421]">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Database className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                    {isVi ? 'Kho tin nhắn lưu trên máy (kiểu Zalo)' : 'Local message vault (Zalo-style)'}
                  </p>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {isVi
                      ? 'Toàn bộ tin nhắn đã nhận/gửi được lưu thẳng trên thiết bị này. Server chỉ giữ tạm 14 ngày để chuyển tiếp giữa các máy. Riêng "Tài liệu của tôi" luôn giữ trên cloud.'
                      : 'All sent/received messages are saved directly on this device. The server only keeps a 14-day relay copy for delivery. "My Document" always stays on cloud.'}
                  </p>
                  {msgVaultStats && (
                    <p className="text-[11px] font-mono text-[#2563EB] dark:text-[#60A5FA] mt-1 tabular-nums">
                      {isVi
                        ? `${msgVaultStats.backend === 'desktop' ? 'Ổ đĩa máy tính' : 'IndexedDB trình duyệt'} · ${msgVaultStats.count} tin nhắn · ${msgVaultStats.convCount} cuộc trò chuyện · ${formatFileSize(msgVaultStats.bytes)}`
                        : `${msgVaultStats.backend === 'desktop' ? 'Desktop disk' : 'Browser IndexedDB'} · ${msgVaultStats.count} messages · ${msgVaultStats.convCount} chats · ${formatFileSize(msgVaultStats.bytes)}`}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {hasDesktopLocalMsgVault() && profile?.uid && (
                  <button
                    type="button"
                    onClick={() => void openLocalMessageVaultFolder(profile.uid)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{isVi ? 'Mở thư mục' : 'Open folder'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={backupBusy || !profile?.uid}
                  onClick={async () => {
                    if (!profile?.uid) return;
                    setBackupBusy(true);
                    try {
                      const myDocIds = syncConversations
                        .filter((c) => c.directKey?.startsWith('mydoc_'))
                        .map((c) => c.id);
                      const res = await exportLocalHistoryBackup(profile.uid, myDocIds);
                      showToast(
                        isVi
                          ? `Đã sao lưu ${res.messageCount} tin nhắn (${res.convCount} cuộc trò chuyện).`
                          : `Backed up ${res.messageCount} messages (${res.convCount} chats).`,
                        'success'
                      );
                    } catch (err) {
                      showToast(
                        (err as Error)?.message || (isVi ? 'Sao lưu thất bại.' : 'Backup failed.'),
                        'error'
                      );
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {backupBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  )}
                  <span>{isVi ? 'Sao lưu' : 'Backup'}</span>
                </button>
                <button
                  type="button"
                  disabled={restoreBusy || !profile?.uid}
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {restoreBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  )}
                  <span>{isVi ? 'Khôi phục' : 'Restore'}</span>
                </button>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file || !profile?.uid) return;
                    setRestoreBusy(true);
                    try {
                      const res = await importLocalHistoryBackup(profile.uid, file);
                      showToast(
                        isVi
                          ? `Đã khôi phục ${res.importedMessages} tin nhắn (${res.convCount} cuộc trò chuyện).`
                          : `Restored ${res.importedMessages} messages (${res.convCount} chats).`,
                        'success'
                      );
                    } catch (err) {
                      showToast(
                        (err as Error)?.message || (isVi ? 'Khôi phục thất bại.' : 'Restore failed.'),
                        'error'
                      );
                    } finally {
                      setRestoreBusy(false);
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={clearingVault || !profile?.uid}
                  onClick={() => setClearVaultModalOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/8 hover:bg-rose-500/14 text-xs font-semibold text-rose-600 dark:text-rose-400 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isVi ? 'Xóa kho tin nhắn' : 'Clear vault'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pl-6">
              <div className="min-w-0">
                <span className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0] block">
                  {isVi
                    ? `Tự dọn bản tạm trên server sau ${RELAY_RETENTION_DAYS} ngày (chỉ tin đã gửi tới đủ máy)`
                    : `Auto-clean server relay copies after ${RELAY_RETENTION_DAYS} days (delivered only)`}
                </span>
                <span className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                  {isVi
                    ? 'Giữ máy chủ nhẹ như Zalo; bản lưu trên máy này vẫn còn nguyên và "Tài liệu của tôi" không bao giờ bị xóa.'
                    : 'Keeps the server lightweight like Zalo; your local copy stays intact and "My Document" is never deleted.'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={cleaningRelay || !profile?.uid || syncState?.status === 'pending_sync'}
                  onClick={async () => {
                    if (!profile?.uid) return;
                    setCleaningRelay(true);
                    try {
                      const res = await runFullServerRelayCleanup(profile.uid, syncConversations);
                      showToast(
                        isVi
                          ? res.deletedCount > 0
                            ? `Đã dọn ${res.deletedCount} bản tạm cũ trên server (đã giữ nguyên trên máy).`
                            : 'Chưa có bản tạm nào đủ điều kiện (>14 ngày & đã nhận đủ).'
                          : res.deletedCount > 0
                            ? `Cleaned ${res.deletedCount} old relay copies from server (kept locally).`
                            : 'No eligible old relay copies (>14d & delivered) found.',
                        'success'
                      );
                    } finally {
                      setCleaningRelay(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-[11px] font-semibold text-[#141413] dark:text-[#F5F4F0] cursor-pointer disabled:opacity-50"
                >
                  {cleaningRelay && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>{isVi ? 'Dọn ngay' : 'Clean now'}</span>
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoRelayCleanup}
                  onClick={() => {
                    const next = !autoRelayCleanup;
                    setAutoRelayCleanupState(next);
                    setAutoRelayCleanupEnabled(next);
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    autoRelayCleanup ? 'bg-[#2563EB]' : 'bg-[#D6D6D0] dark:bg-[#32322E]'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                      autoRelayCleanup ? 'translate-x-5.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Zalo-style Local Media Storage */}
          <div className="space-y-3 pt-3 border-t border-[#EFEFEC] dark:border-[#242421]">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <FolderOpen className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                    {t('settings.localMediaTitle')}
                  </p>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('settings.localMediaDesc')}
                  </p>
                  {localMediaStats && (
                    <p className="text-[11px] font-mono text-[#2563EB] dark:text-[#60A5FA] mt-1 tabular-nums">
                      {t(
                        localMediaStats.backend === 'desktop'
                          ? 'settings.localMediaStatsDesktop'
                          : 'settings.localMediaStats',
                        {
                          size: formatFileSize(localMediaStats.bytes),
                          count: String(localMediaStats.count),
                        }
                      )}
                    </p>
                  )}
                  <p className="text-[11px] text-amber-600 dark:text-amber-400/90 mt-1">
                    {t('settings.localMediaWarn')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {hasDesktopLocalMediaVault() && (
                  <button
                    type="button"
                    onClick={() => void openLocalMediaFolder()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>{t('settings.localMediaOpenFolder')}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={clearingLocalMedia}
                  onClick={async () => {
                    setClearingLocalMedia(true);
                    try {
                      clearResolvedMediaMemoryCache();
                      const stats = await clearLocalMediaVault();
                      setLocalMediaStats(stats);
                      showToast(t('settings.localMediaCleared'), 'success');
                    } finally {
                      setClearingLocalMedia(false);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/8 hover:bg-rose-500/14 text-xs font-semibold text-rose-600 dark:text-rose-400 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {clearingLocalMedia && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('settings.localMediaClearBtn')}</span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pl-6">
              <span className="text-xs font-medium text-[#141413] dark:text-[#F5F4F0]">
                {t('settings.localMediaAutoSave')}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={autoSaveLocalMedia}
                onClick={() => {
                  const next = !autoSaveLocalMedia;
                  setAutoSaveLocalMediaState(next);
                  setAutoSaveLocalMedia(next);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  autoSaveLocalMedia ? 'bg-[#2563EB]' : 'bg-[#D6D6D0] dark:bg-[#32322E]'
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                    autoSaveLocalMedia ? 'translate-x-5.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[#EFEFEC] dark:border-[#242421]">
            <div className="flex items-start gap-2.5 min-w-0">
              <HardDrive className="w-4 h-4 text-[#6E6E68] dark:text-[#9A9A92] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#141413] dark:text-[#F5F4F0]">
                  {t('settings.webCacheTitle')}
                </p>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('settings.webCacheDesc')}
                </p>
                <p className="text-[11px] font-mono text-[#2563EB] dark:text-[#60A5FA] mt-1 tabular-nums">
                  {t('settings.webCacheSize', { size: formatFileSize(webStorageBytes) })}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={clearingWebCache}
              onClick={async () => {
                setClearingWebCache(true);
                try {
                  if (typeof caches !== 'undefined') {
                    const keys = await caches.keys();
                    await Promise.all(keys.map((k) => caches.delete(k)));
                  }
                  const removeKeys: string[] = [];
                  for (let i = 0; i < window.localStorage.length; i += 1) {
                    const k = window.localStorage.key(i) || '';
                    if (k.startsWith('chatly_draft_') || k.startsWith('chatly_media_')) {
                      removeKeys.push(k);
                    }
                  }
                  removeKeys.forEach((k) => window.localStorage.removeItem(k));
                  if (window.chatlyDesktop?.clearCache) {
                    await window.chatlyDesktop.clearCache().catch(() => {});
                    setCacheSizeBytes(0);
                  }
                  let total = 0;
                  for (let i = 0; i < window.localStorage.length; i += 1) {
                    const k = window.localStorage.key(i) || '';
                    const v = window.localStorage.getItem(k) || '';
                    total += (k.length + v.length) * 2;
                  }
                  setWebStorageBytes(total);
                  showToast(t('settings.webCacheCleared'), 'success');
                } finally {
                  setClearingWebCache(false);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            >
              {clearingWebCache && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{t('settings.webCacheClearBtn')}</span>
            </button>
          </div>

          <p className="text-[11px] text-[#85847E] pt-1">
            {t('settings.shortcutsHint')}
          </p>
        </section>

        {/* Danger Zone: Permanent Account Deletion */}
        {!isAdmin && (
          <section className="rounded-2xl border border-rose-500/30 bg-white dark:bg-[#181816] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-base font-semibold text-rose-600 dark:text-rose-400">
                  {t('del.settingsTitle')}
                </h2>
                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1 leading-relaxed">
                  {t('del.settingsDesc')}
                </p>
              </div>
            </div>

            {hasPendingDeletion && deletionRecord ? (
              <div className="rounded-xl border border-rose-500/25 bg-rose-500/6 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                      {deletionRecord.deletedBy === 'admin'
                        ? t('del.popupTitleAdmin')
                        : t('del.popupTitleSelf')}
                    </p>
                    <p className="text-[11px] font-mono text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                      {t('del.scheduledAtLabel')}:{' '}
                      {deletionRecord.scheduledDeleteAt?.toDate?.().toLocaleString(isVi ? 'vi-VN' : 'en-US')}
                      {' · '}
                      {formatDeletionRemaining(deletionRecord, isVi)}
                    </p>
                  </div>
                  {deletionRecord.deletedBy === 'self' && (
                    <button
                      type="button"
                      disabled={cancellingDeletion}
                      onClick={handleCancelSelfDelete}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-white dark:bg-[#141413] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {cancellingDeletion && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {t('del.cancelDeletionBtn')}
                    </button>
                  )}
                </div>
                {deletionRecord.deletedBy === 'admin' && deletionRecord.reason && (
                  <p className="text-xs text-[#141413] dark:text-[#F5F4F0] border-t border-rose-500/15 pt-2">
                    <span className="font-semibold">{t('del.adminMessageLabel')}:</span>{' '}
                    {deletionRecord.reason}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={openDeleteModal}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  {t('del.settingsBtn')}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Sign Out */}
        <section className="rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {t('settings.logout')}
              </h2>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                {isVi
                  ? 'Đăng xuất khỏi tài khoản EChatly trên thiết bị này.'
                  : 'Sign out of your EChatly account on this device.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLogoutModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4" />
              {t('settings.logout')}
            </button>
          </div>
        </section>
      </main>

      {/* Email Verification Modal for Self Account Deletion */}
      {deleteModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 shadow-2xl space-y-4 animate-chatly-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <MailCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                      {t('del.modalTitle')}
                    </h2>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      {t('del.modalSubtitle')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={otpSending || otpVerifying}
                  onClick={() => setDeleteModalOpen(false)}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-[#85847E] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl bg-[#F7F7F5] dark:bg-[#0C0C0B] border border-[#E4E4E0] dark:border-[#282825] px-3.5 py-2.5 text-xs space-y-1">
                <p className="text-[#6E6E68] dark:text-[#9A9A92]">{t('del.verifyEmailTarget')}</p>
                <p className="font-mono font-semibold text-[#141413] dark:text-[#F5F4F0] break-all">
                  {accountEmail || t('admin.unavailable')}
                </p>
              </div>

              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] leading-relaxed">
                {t('del.consequenceDesc')}
              </p>

              <form onSubmit={handleConfirmSelfDelete} className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={t('del.otpPlaceholder')}
                    disabled={!otpSent || otpVerifying}
                    className="flex-1 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm font-mono tracking-[0.22em] text-center text-[#141413] dark:text-[#F5F4F0] focus:outline-none focus:border-rose-500 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={!accountEmail || otpSending || otpCooldown > 0}
                    onClick={handleSendDeleteOtp}
                    className="px-3.5 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {otpSending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : otpCooldown > 0 ? (
                      `${otpCooldown}s`
                    ) : otpSent ? (
                      t('del.resendCode')
                    ) : (
                      t('del.sendCode')
                    )}
                  </button>
                </div>

                {otpError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 break-words">{otpError}</p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={otpVerifying}
                    onClick={() => setDeleteModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={!otpSent || otpCode.length !== 6 || otpVerifying}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {otpVerifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {t('del.confirmDeleteBtn')}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Manual Update Modal from Settings (only Update now + Open download link) */}
      {isDesktopApp && releaseConfig && updateEval.status === 'update-available' && (
        <UpdatePromptModal
          open={updateModalOpen}
          hideDismissActions
          latestVersion={updateEval.latestVersion}
          currentVersion={currentVersion}
          latestBuild={updateEval.targetFormatCode}
          currentBuild={currentBuildCode}
          title={releaseConfig.updateTitle}
          notes={releaseConfig.updateNotes}
          downloadUrl={releaseConfig.desktopDownloadUrl}
          onClose={() => setUpdateModalOpen(false)}
          onRemindLater={() => setUpdateModalOpen(false)}
          onSkipVersion={() => setUpdateModalOpen(false)}
        />
      )}
      {profile && (
        <QuickRepliesModal
          open={quickRepliesOpen}
          uid={profile.uid}
          onClose={() => setQuickRepliesOpen(false)}
        />
      )}
      {profile?.uid && (
        <DeviceSyncController
          uid={profile.uid}
          conversations={syncConversations}
          syncState={syncState}
          forceOpenRequestModal={syncModalOpen}
          onRequestModalClose={() => setSyncModalOpen(false)}
          onSyncStateUpdated={(next) => setSyncState(next)}
        />
      )}
      {clearVaultModalOpen &&
        profile?.uid &&
        createPortal(
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-2xl border border-[#E4E4E0] dark:border-[#2A2A26] bg-white dark:bg-[#181816] p-6 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                      {isVi ? 'Xóa kho tin nhắn trên máy?' : 'Clear local message vault?'}
                    </h3>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1 leading-relaxed">
                      {isVi
                        ? 'Các tin nhắn cũ đã bị dọn khỏi server sẽ không thể khôi phục nếu bạn chưa sao lưu (.json) hoặc không còn thiết bị cũ để đồng bộ. "Tài liệu của tôi" vẫn an toàn trên cloud.'
                        : 'Old messages already removed from the server cannot be recovered without a backup (.json) or another synced device. "My Document" stays safe on cloud.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setClearVaultModalOpen(false)}
                  className="p-1.5 rounded-lg text-[#6E6E68] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={clearingVault}
                  onClick={() => setClearVaultModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={clearingVault}
                  onClick={async () => {
                    setClearingVault(true);
                    try {
                      const stats = await clearLocalMessageVault(profile.uid);
                      setMsgVaultStats(stats);
                      setClearVaultModalOpen(false);
                      showToast(
                        isVi ? 'Đã xóa kho tin nhắn trên máy này.' : 'Cleared local message vault.',
                        'success'
                      );
                    } finally {
                      setClearingVault(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {clearingVault && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isVi ? 'Xóa ngay' : 'Clear now'}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      <LogoutConfirmModal
        open={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
        onConfirm={async ({ clearLocalData }) => {
          await logoutCurrentUser({ clearLocalData });
          setLogoutModalOpen(false);
          navigate('/login', { replace: true });
        }}
      />
    </div>
  );
}
