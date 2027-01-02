import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Eye,
  FileText,
  Flag,
  HardDrive,
  History,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  Moon,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { Avatar } from '../../components/common/Avatar';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import { UpdatePromptModal } from '../../components/common/UpdateNotifier';
import { UserDetailModal } from '../../components/admin/UserDetailModal';
import { AdminChatViewer } from '../../components/admin/AdminChatViewer';
import { AdminCommandBar } from '../../components/admin/AdminCommandBar';
import { formatFileSize } from '../../utils/validation';
import { logoutCurrentUser } from '../../services/auth/authService';
import { isUserEffectivelyOnline } from '../../services/friends/friendService';
import {
  ADMIN_USERNAME,
  banUserAdmin,
  cleanupExpiredBansAdmin,
  clearDesktopUpdateNotice,
  clearUserNoteAndBioAdmin,
  compareSemverVersions,
  createNextNoticeParam,
  deleteConversationAdmin,
  deleteUploadedFileAdmin,
  fetchAdminConfig,
  fetchAdminLogs,
  fetchAdminStorageStats,
  fetchAllUsersAdmin,
  fetchBannedUsersAdmin,
  fetchCallsCountAdmin,
  fetchConversationsAdmin,
  fetchDesktopBuildsAdmin,
  fetchLatestDesktopRelease,
  fetchUploadedFilesAdmin,
  formatBanDurationRemaining,
  formatBanSecondsLabel,
  isBanActive,
  kickUserAdmin,
  LEGACY_NO_CODE_LOCK_KEY,
  publishDesktopUpdateNotice,
  sanitizeNoticeParam,
  saveAdminConfig,
  sendBroadcastNotificationAdmin,
  SERVER_MEDIA_QUOTA_BYTES,
  setBuildLockAdmin,
  setBuildLocksBatchAdmin,
  setUserUnlimitedNameChangeAdmin,
  syncDesktopBuildsFromGithubAdmin,
  unbanUserAdmin,
  upsertDesktopBuildAdmin,
  wipeAllChatlyDataAdmin,
  type AdminStorageStats,
  type WipeAllDataProgress,
} from '../../services/admin/adminService';
import {
  HISTORICAL_DESKTOP_BUILDS,
  getHistoricalTimestampMs,
  inferVersionFromBuildCode,
} from '../../constants/desktopBuildsArchive';
import desktopBuildHistory from '../../../desktop/build-history.json';
import desktopBuildInfo from '../../../desktop/build-info.json';
import {
  cancelAdminAccountDeletion,
  fetchAllAccountDeletionsAdmin,
  formatDeletionRemaining,
  isDeletionExpired,
  scheduleAdminAccountDeletion,
  sweepExpiredDeletionsAdmin,
} from '../../services/users/accountDeletionService';
import {
  deleteUserReportAdmin,
  fetchUserReportsAdmin,
  reviewUserReportAdmin,
  subscribeUserReportsAdmin,
} from '../../services/reports/reportService';
import type {
  AccountDeletionRecord,
  AdminAppConfig,
  AdminAuditLog,
  BannedUserRecord,
  Conversation,
  DesktopBuildRecord,
  UploadedFileRecord,
  UserPublicProfile,
  UserReportCategory,
  UserReportRecord,
  UserReportStatus,
} from '../../types/chatly';
import type { Timestamp } from 'firebase/firestore';

type AdminSection = 'overview' | 'users' | 'reports' | 'chats' | 'release' | 'system';

function formatShortDate(ts?: Timestamp | null, isVi = false): string {
  if (!ts || typeof ts.toDate !== 'function') return '—';
  return ts.toDate().toLocaleString(isVi ? 'vi-VN' : 'en-US', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getActionLabelColor(action: string): string {
  if (action.includes('ban') && !action.includes('unban')) return 'text-rose-600 dark:text-rose-400';
  if (action.includes('unban')) return 'text-emerald-600 dark:text-emerald-400';
  if (action.includes('kick')) return 'text-amber-700 dark:text-amber-400';
  if (action.includes('delete')) return 'text-rose-600 dark:text-rose-400';
  return 'text-[#2563EB] dark:text-[#60A5FA]';
}

export function AdminPage() {
  const { firebaseUser, profile, isAdmin } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const { t, language } = useLanguage();
  const isVi = language === 'vi';

  const [section, setSection] = useState<AdminSection>('overview');
  const [systemSubTab, setSystemSubTab] = useState<'storage' | 'logs'>('storage');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [users, setUsers] = useState<UserPublicProfile[]>([]);
  const [banned, setBanned] = useState<BannedUserRecord[]>([]);
  const [deletions, setDeletions] = useState<AccountDeletionRecord[]>([]);
  const [banTick, setBanTick] = useState(0);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [files, setFiles] = useState<UploadedFileRecord[]>([]);
  const [serverStorageStats, setServerStorageStats] = useState<AdminStorageStats | null>(null);
  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [reports, setReports] = useState<UserReportRecord[]>([]);
  const [desktopBuilds, setDesktopBuilds] = useState<DesktopBuildRecord[]>([]);
  const [togglingBuildCode, setTogglingBuildCode] = useState<string | null>(null);
  const [bulkLockBusyVersion, setBulkLockBusyVersion] = useState<string | null>(null);
  const [buildFilter, setBuildFilter] = useState<'all' | 'locked' | 'unlocked'>('all');
  const [buildSearch, setBuildSearch] = useState('');
  const [expandedVersions, setExpandedVersions] = useState<Record<string, boolean>>({});
  const [callsCount, setCallsCount] = useState(0);
  const [config, setConfig] = useState<AdminAppConfig>({
    maintenanceMode: false,
    maintenanceMessage: '',
    minDesktopVersion: '1.0.0',
    desktopDownloadUrl: '',
    latestDesktopVersion: '',
    updateTitle: '',
    updateNotes: '',
    updateNoticeId: '',
    lockedFormatCodes: [],
    updatedBy: '',
    updatedAt: null,
  });

  // Filters & selections
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'online' | 'banned'>('all');
  const [selectedUser, setSelectedUser] = useState<UserPublicProfile | null>(null);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [fileFolderFilter, setFileFolderFilter] = useState<'all' | 'avatars' | 'conversations' | 'groups'>('all');

  // Broadcast form
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastContent, setBroadcastContent] = useState('');
  const [broadcastAudience, setBroadcastAudience] = useState<'all' | 'online'>('all');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [showBroadcastConfirm, setShowBroadcastConfirm] = useState(false);

  // Config & update preview
  const [savingConfig, setSavingConfig] = useState(false);
  const [fetchingRelease, setFetchingRelease] = useState(false);
  const [syncingBuilds, setSyncingBuilds] = useState(false);
  const [showAddBuildForm, setShowAddBuildForm] = useState(false);
  const [manualBuildCode, setManualBuildCode] = useState('');
  const [manualBuildVersion, setManualBuildVersion] = useState('');
  const [addingManualBuild, setAddingManualBuild] = useState(false);
  const [publishingNotice, setPublishingNotice] = useState(false);
  const [showUpdatePreview, setShowUpdatePreview] = useState(false);
  const [detectedDesktopVersion, setDetectedDesktopVersion] = useState<string>('');
  const [detectedBuildCode, setDetectedBuildCode] = useState<string>('');
  const [activePublishedNotice, setActivePublishedNotice] = useState<{
    version: string;
    noticeId: string;
  }>({ version: '', noticeId: '' });

  useEffect(() => {
    const bridge = window.chatlyDesktop;
    if (!bridge) return;
    let active = true;
    if (bridge.getBuildInfo) {
      bridge
        .getBuildInfo()
        .then((info) => {
          if (!active || !info) return;
          if (info.version) setDetectedDesktopVersion(info.version.trim().replace(/^v/i, ''));
          if (info.buildCode) setDetectedBuildCode(info.buildCode.trim());
        })
        .catch(() => {});
    } else if (bridge.getAppVersion) {
      bridge
        .getAppVersion()
        .then((ver) => {
          if (active && ver) setDetectedDesktopVersion(ver.trim().replace(/^v/i, ''));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, []);

  // Action modals
  const [kickTarget, setKickTarget] = useState<UserPublicProfile | null>(null);
  const [kickReason, setKickReason] = useState('');
  const [banTarget, setBanTarget] = useState<UserPublicProfile | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState('0');
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserPublicProfile | null>(null);
  const [deleteUserReason, setDeleteUserReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [deleteConvTarget, setDeleteConvTarget] = useState<Conversation | null>(null);
  const [deleteFileTarget, setDeleteFileTarget] = useState<UploadedFileRecord | null>(null);
  const [reportStatusFilter, setReportStatusFilter] = useState<'all' | UserReportStatus>('pending');

  // Wipe all Chatly data modal
  const [wipeModalOpen, setWipeModalOpen] = useState(false);
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [wipePreserveConfig, setWipePreserveConfig] = useState(true);
  const [wipeKeepCurrentAdmin, setWipeKeepCurrentAdmin] = useState(false);
  const [wipeRunning, setWipeRunning] = useState(false);
  const [wipeError, setWipeError] = useState('');
  const [wipeProgress, setWipeProgress] = useState<WipeAllDataProgress | null>(null);
  const [reportNoteDrafts, setReportNoteDrafts] = useState<Record<string, string>>({});
  const [reportBusyId, setReportBusyId] = useState<string | null>(null);
  const [deleteReportTarget, setDeleteReportTarget] = useState<UserReportRecord | null>(null);

  const loadAll = useCallback(async (isManualRefresh = false) => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [u, b, c, f, l, calls, cfg, dels, rpts, builds, srvStorage] = await Promise.all([
        fetchAllUsersAdmin(150),
        fetchBannedUsersAdmin(),
        fetchConversationsAdmin(200),
        fetchUploadedFilesAdmin(200),
        fetchAdminLogs(100),
        fetchCallsCountAdmin(),
        fetchAdminConfig(),
        fetchAllAccountDeletionsAdmin(),
        fetchUserReportsAdmin(200).catch(() => [] as UserReportRecord[]),
        fetchDesktopBuildsAdmin(200).catch(() => [] as DesktopBuildRecord[]),
        fetchAdminStorageStats().catch(() => null),
      ]);
      const activeBans = b.filter((rec) => isBanActive(rec));
      const expiredBans = b.filter((rec) => !isBanActive(rec));
      if (expiredBans.length > 0) {
        cleanupExpiredBansAdmin(expiredBans).catch(() => {});
      }

      const actor = firebaseUser?.uid || '';
      const activeDels = dels.filter((d) => !d.purged && !isDeletionExpired(d));
      const expiredDels = dels.filter((d) => !d.purged && isDeletionExpired(d));
      if (actor && expiredDels.length > 0) {
        await sweepExpiredDeletionsAdmin(actor, expiredDels).catch(() => {});
        const purgedSet = new Set([
          ...dels.filter((d) => d.purged).map((d) => d.uid),
          ...expiredDels.map((d) => d.uid),
        ]);
        const refreshedConvs = await fetchConversationsAdmin(200).catch(() => c);
        setUsers(u.filter((user) => !purgedSet.has(user.uid)));
        setConversations(refreshedConvs);
      } else {
        const purgedSet = new Set(dels.filter((d) => d.purged).map((d) => d.uid));
        setUsers(u.filter((user) => !purgedSet.has(user.uid)));
        setConversations(c);
      }

      setBanned(activeBans);
      setDeletions(activeDels);
      setFiles(f);
      setServerStorageStats(srvStorage);
      setLogs(l);
      setReports(rpts);
      setDesktopBuilds(builds);
      setCallsCount(calls);
      setConfig(cfg);
      setActivePublishedNotice({
        version: (cfg.latestDesktopVersion ?? '').trim().replace(/^v/i, ''),
        noticeId: (cfg.updateNoticeId ?? '').trim(),
      });

      // Auto-recover release & CHLY build history when a new Firestore DB is missing any archived builds
      const storedBuildVersions = new Map<string, string>();
      for (const b of builds) {
        if (b.formatCode?.trim()) {
          storedBuildVersions.set(
            b.formatCode.trim().toLowerCase(),
            (b.version || '').trim().replace(/^v/i, '')
          );
        }
      }
      const needsBuildBackfill =
        builds.length === 0 ||
        HISTORICAL_DESKTOP_BUILDS.some((hist) => {
          const existingVer = storedBuildVersions.get(hist.formatCode.toLowerCase());
          return !existingVer;
        });

      if (needsBuildBackfill && actor && !isManualRefresh) {
        syncDesktopBuildsFromGithubAdmin(actor, builds)
          .then(async (res) => {
            if (res.syncedCount > 0) {
              const updatedBuilds = await fetchDesktopBuildsAdmin(200).catch(() => [] as DesktopBuildRecord[]);
              if (updatedBuilds.length > 0) {
                setDesktopBuilds(updatedBuilds);
              }
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      console.error('Admin data load failed:', err);
      showToast(t('admin.loadErrorTitle'), 'error', t('admin.loadErrorDesc'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [firebaseUser?.uid, isAdmin, showToast, t]);

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    if (!isAdmin) return;
    return subscribeUserReportsAdmin(
      (items) => {
        setReports(items);
      },
      200
    );
  }, [isAdmin]);

  const hasTimedBan = useMemo(
    () =>
      banned.some((b) => b.expiresAt && typeof b.expiresAt.toMillis === 'function') ||
      deletions.length > 0,
    [banned, deletions]
  );

  useEffect(() => {
    if (!hasTimedBan) return;
    const timer = window.setInterval(() => setBanTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, [hasTimedBan]);

  const [presenceNow, setPresenceNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setPresenceNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const expiredNow = banned.filter((b) => !isBanActive(b));
    if (expiredNow.length === 0) return;
    setBanned((prev) => prev.filter((b) => isBanActive(b)));
    cleanupExpiredBansAdmin(expiredNow).catch(() => {});
  }, [banTick, banned]);

  useEffect(() => {
    const actor = firebaseUser?.uid || '';
    if (!actor) return;
    const expiredNow = deletions.filter((d) => !d.purged && isDeletionExpired(d));
    if (expiredNow.length === 0) return;
    setDeletions((prev) => prev.filter((d) => !isDeletionExpired(d)));
    sweepExpiredDeletionsAdmin(actor, expiredNow)
      .then(() => loadAll(true))
      .catch(() => {});
  }, [banTick, deletions, firebaseUser?.uid, loadAll]);

  const bannedMap = useMemo(() => {
    const map: Record<string, BannedUserRecord> = {};
    banned.forEach((b) => {
      if (isBanActive(b)) {
        map[b.uid] = b;
      }
    });
    return map;
  }, [banned, banTick]);

  const deletionsMap = useMemo(() => {
    const map: Record<string, AccountDeletionRecord> = {};
    deletions.forEach((d) => {
      if (!d.purged && !isDeletionExpired(d)) {
        map[d.uid] = d;
      }
    });
    return map;
  }, [deletions, banTick]);

  const usersMap = useMemo(() => {
    const map: Record<string, UserPublicProfile> = {};
    users.forEach((u) => {
      map[u.uid] = u;
    });
    return map;
  }, [users]);

  const stats = useMemo(() => {
    const onlineUsers = users.filter((u) => isUserEffectivelyOnline(u, presenceNow)).length;
    const totalGroups = conversations.filter((c) => c.type === 'group').length;
    const totalStorageBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
    return {
      totalUsers: users.length,
      onlineUsers,
      totalConversations: conversations.length,
      totalGroups,
      totalCalls: callsCount,
      totalBanned: Object.keys(bannedMap).length,
      totalFiles: files.length,
      totalStorageBytes,
    };
  }, [users, conversations, files, callsCount, bannedMap, presenceNow]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userFilter === 'online' && !isUserEffectivelyOnline(u, presenceNow)) return false;
      if (userFilter === 'banned' && !bannedMap[u.uid]) return false;
      if (!q) return true;
      return (
        u.displayNameLowercase.includes(q) ||
        u.usernameLowercase.includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userFilter, bannedMap, presenceNow]);

  const filteredFiles = useMemo(() => {
    if (fileFolderFilter === 'all') return files;
    return files.filter((f) => f.folder === fileFolderFilter);
  }, [files, fileFolderFilter]);

  const broadcastRecipients = useMemo(() => {
    const pool =
      broadcastAudience === 'online'
        ? users.filter((u) => isUserEffectivelyOnline(u, presenceNow))
        : users;
    return pool.filter((u) => !bannedMap[u.uid]).map((u) => u.uid);
  }, [users, broadcastAudience, bannedMap, presenceNow]);

  const recentPublishedNotices = useMemo(
    () => logs.filter((entry) => entry.action === 'publish_update_notice').slice(0, 4),
    [logs]
  );

  const lockedCodesSet = useMemo(
    () =>
      new Set(
        (config.lockedFormatCodes ?? [])
          .map((c) => String(c || '').trim().toLowerCase())
          .filter(Boolean)
      ),
    [config.lockedFormatCodes]
  );

  const allKnownBuilds = useMemo(() => {
    type KnownBuildRow = {
      formatCode: string;
      version: string;
      isLegacy: boolean;
      isActive: boolean;
      isLocked: boolean;
      createdMs: number;
      sortMs: number;
    };
    const byCode = new Map<string, KnownBuildRow>();
    const activeCodeLower = activePublishedNotice.noticeId.trim().toLowerCase();

    const register = (formatCode: string, version: string, createdMs: number, sortMs: number) => {
      const cleanCode = formatCode.trim();
      if (!cleanCode) return;
      const key = cleanCode.toLowerCase();
      const rawVer = version.trim().replace(/^v/i, '');
      const cleanVer = rawVer || inferVersionFromBuildCode(cleanCode);
      const effectiveCreatedMs = createdMs > 0 ? createdMs : getHistoricalTimestampMs(cleanCode);
      const existing = byCode.get(key);
      if (existing) {
        if (!existing.version && cleanVer) existing.version = cleanVer;
        if (
          effectiveCreatedMs > 0 &&
          (existing.createdMs === 0 || effectiveCreatedMs < existing.createdMs)
        ) {
          existing.createdMs = effectiveCreatedMs;
        }
        if (sortMs > existing.sortMs) existing.sortMs = sortMs;
        if (key === activeCodeLower) existing.isActive = true;
        return;
      }
      byCode.set(key, {
        formatCode: cleanCode,
        version: cleanVer,
        isLegacy: key === LEGACY_NO_CODE_LOCK_KEY.toLowerCase(),
        isActive: key === activeCodeLower && Boolean(activeCodeLower),
        isLocked: lockedCodesSet.has(key),
        createdMs: effectiveCreatedMs,
        sortMs,
      });
    };

    for (const b of desktopBuilds) {
      const created = b.createdAt?.toMillis?.() || 0;
      const updated = b.updatedAt?.toMillis?.() || created;
      register(b.formatCode, b.version, created, updated);
    }

    for (const hist of HISTORICAL_DESKTOP_BUILDS) {
      register(hist.formatCode, hist.version, hist.publishedAtMs, hist.publishedAtMs);
    }

    for (const entry of logs) {
      if (entry.action !== 'publish_update_notice') continue;
      const codeMatch = entry.details?.match(/code=([^\s·]+)/i);
      const code = codeMatch?.[1]?.trim() || '';
      const ver = (entry.targetLabel || '').replace(/^v/i, '').trim();
      if (code) {
        const ts = entry.createdAt?.toMillis?.() || 0;
        register(code, ver, ts, ts);
      }
    }

    if (activePublishedNotice.noticeId) {
      register(activePublishedNotice.noticeId, activePublishedNotice.version, 0, Date.now());
    }

    for (const code of config.lockedFormatCodes ?? []) {
      const clean = String(code || '').trim();
      if (clean && clean.toLowerCase() !== LEGACY_NO_CODE_LOCK_KEY.toLowerCase()) {
        register(clean, inferVersionFromBuildCode(clean), 0, 0);
      }
    }

    const bundledBuild = typeof desktopBuildInfo?.buildCode === 'string' ? desktopBuildInfo.buildCode.trim() : '';
    const bundledVersion = typeof desktopBuildInfo?.version === 'string' ? desktopBuildInfo.version.trim() : '';
    if (bundledBuild) {
      register(bundledBuild, bundledVersion, 0, Date.now() - 1000);
    }
    if (Array.isArray(desktopBuildHistory)) {
      desktopBuildHistory.forEach((rawCode, idx) => {
        if (typeof rawCode !== 'string' || !rawCode.trim()) return;
        const clean = rawCode.trim();
        const inferred = clean === bundledBuild ? bundledVersion : inferVersionFromBuildCode(clean);
        register(clean, inferred, 0, idx + 1);
      });
    }

    const isNumericBuild = (code: string) => /^\d+\.\d+$/.test(code);
    const compareBuildCodes = (a: KnownBuildRow, b: KnownBuildRow): number => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const aNum = isNumericBuild(a.formatCode);
      const bNum = isNumericBuild(b.formatCode);
      if (aNum !== bNum) return aNum ? -1 : 1;
      if (a.createdMs > 0 && b.createdMs > 0 && a.createdMs !== b.createdMs) {
        return b.createdMs - a.createdMs;
      }
      if (aNum && bNum) {
        const [aMaj, aMin] = a.formatCode.split('.').map(Number);
        const [bMaj, bMin] = b.formatCode.split('.').map(Number);
        if (aMaj !== bMaj) return bMaj - aMaj;
        if (aMin !== bMin) return bMin - aMin;
      }
      return b.formatCode.localeCompare(a.formatCode);
    };

    const rows = Array.from(byCode.values()).sort((a, b) => {
      if (a.version && b.version) {
        const cmp = compareSemverVersions(b.version, a.version);
        if (cmp !== 0) return cmp;
      } else if (a.version !== b.version) {
        return a.version ? -1 : 1;
      }
      return compareBuildCodes(a, b);
    });

    rows.push({
      formatCode: LEGACY_NO_CODE_LOCK_KEY,
      version: '',
      isLegacy: true,
      isActive: false,
      isLocked: lockedCodesSet.has(LEGACY_NO_CODE_LOCK_KEY.toLowerCase()),
      createdMs: -1,
      sortMs: -1,
    });

    return rows;
  }, [desktopBuilds, logs, activePublishedNotice, config.lockedFormatCodes, lockedCodesSet]);

  const buildFilterCounts = useMemo(() => {
    const locked = allKnownBuilds.filter((r) => r.isLocked).length;
    return {
      all: allKnownBuilds.length,
      locked,
      unlocked: allKnownBuilds.length - locked,
    };
  }, [allKnownBuilds]);

  const versionLockGroups = useMemo(() => {
    const search = buildSearch.trim().toLowerCase();
    const groupsMap = new Map<
      string,
      {
        key: string;
        version: string;
        label: string;
        isLegacy: boolean;
        isUnknown: boolean;
        hasActive: boolean;
        totalCount: number;
        lockedCount: number;
        builds: typeof allKnownBuilds;
      }
    >();

    for (const row of allKnownBuilds) {
      const groupKey = row.isLegacy ? '__legacy__' : row.version || '__unknown__';
      let group = groupsMap.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          version: row.version,
          label: row.isLegacy
            ? t('admin.versionLockLegacyGroup')
            : row.version
              ? `v${row.version}`
              : t('admin.versionLockUnknownGroup'),
          isLegacy: row.isLegacy,
          isUnknown: !row.isLegacy && !row.version,
          hasActive: false,
          totalCount: 0,
          lockedCount: 0,
          builds: [],
        };
        groupsMap.set(groupKey, group);
      }
      group.totalCount += 1;
      if (row.isLocked) group.lockedCount += 1;
      if (row.isActive) group.hasActive = true;

      const matchesFilter =
        buildFilter === 'all' ||
        (buildFilter === 'locked' && row.isLocked) ||
        (buildFilter === 'unlocked' && !row.isLocked);
      const matchesSearch =
        !search ||
        row.formatCode.toLowerCase().includes(search) ||
        row.version.toLowerCase().includes(search) ||
        `v${row.version}`.toLowerCase().includes(search) ||
        group.label.toLowerCase().includes(search);

      if (matchesFilter && matchesSearch) {
        group.builds.push(row);
      }
    }

    return Array.from(groupsMap.values())
      .filter((g) => g.builds.length > 0)
      .sort((a, b) => {
        if (a.isLegacy !== b.isLegacy) return a.isLegacy ? 1 : -1;
        if (a.isUnknown !== b.isUnknown) return a.isUnknown ? 1 : -1;
        if (a.version && b.version) {
          return compareSemverVersions(b.version, a.version);
        }
        return a.label.localeCompare(b.label);
      });
  }, [allKnownBuilds, buildFilter, buildSearch, t]);

  const pendingReportsCount = useMemo(
    () => reports.filter((r) => r.status === 'pending').length,
    [reports]
  );

  const filteredReports = useMemo(() => {
    if (reportStatusFilter === 'all') return reports;
    return reports.filter((r) => r.status === reportStatusFilter);
  }, [reports, reportStatusFilter]);

  const actorUid = firebaseUser?.uid || '';

  const handleConfirmKick = async () => {
    if (!kickTarget || !actorUid) return;
    setActionBusy(true);
    try {
      const revoked = await kickUserAdmin(actorUid, kickTarget, kickReason);
      showToast(
        t('admin.kickSuccess', { username: kickTarget.username }),
        'success',
        t('admin.kickSuccessDesc', { count: revoked })
      );
      setKickTarget(null);
      setKickReason('');
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.kickFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmBan = async () => {
    if (!banTarget || !actorUid) return;
    const parsed = Number.parseFloat(banDuration);
    const durationSeconds = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
    setActionBusy(true);
    try {
      await banUserAdmin(actorUid, banTarget, banReason, durationSeconds);
      const label = formatBanSecondsLabel(durationSeconds);
      showToast(
        `BAN @${banTarget.username} (${label})`,
        'success',
        durationSeconds === 0 ? t('admin.permToast') : t('admin.timedToast', { label })
      );
      setBanTarget(null);
      setBanReason('');
      setBanDuration('0');
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.banFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnban = async (user: UserPublicProfile) => {
    if (!actorUid) return;
    setActionBusy(true);
    try {
      await unbanUserAdmin(actorUid, user.uid, `@${user.username}`);
      showToast(`UNBAN @${user.username}`, 'success');
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.unbanFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteUserTarget || !actorUid) return;
    setActionBusy(true);
    try {
      await scheduleAdminAccountDeletion(actorUid, deleteUserTarget, deleteUserReason);
      showToast(
        t('admin.deleteScheduledToast', { username: deleteUserTarget.username }),
        'success'
      );
      setDeleteUserTarget(null);
      setDeleteUserReason('');
      await loadAll(true);
    } catch (err) {
      showToast(
        t('admin.deleteScheduleFailed'),
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelUserDeletion = async (user: UserPublicProfile) => {
    if (!actorUid) return;
    setActionBusy(true);
    try {
      await cancelAdminAccountDeletion(actorUid, user);
      showToast(t('admin.deleteCancelledToast', { username: user.username }), 'success');
      await loadAll(true);
    } catch (err) {
      showToast(
        t('admin.deleteScheduleFailed'),
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleUnlimitedNameChange = async (user: UserPublicProfile, allow: boolean) => {
    if (!actorUid) return;
    setActionBusy(true);
    try {
      await setUserUnlimitedNameChangeAdmin(actorUid, user, allow);
      showToast(
        allow
          ? t('admin.nameBypassGrantedToast', { username: user.username })
          : t('admin.nameBypassRevokedToast', { username: user.username }),
        allow ? 'success' : 'info'
      );
      setUsers((prev) =>
        prev.map((u) => (u.uid === user.uid ? { ...u, allowUnlimitedNameChange: allow } : u))
      );
      if (selectedUser?.uid === user.uid) {
        setSelectedUser((prev) =>
          prev ? { ...prev, allowUnlimitedNameChange: allow } : null
        );
      }
    } catch (err) {
      showToast(t('common.error'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleBuildLock = async (
    formatCode: string,
    locked: boolean,
    versionLabel?: string
  ) => {
    if (!actorUid) return;
    setTogglingBuildCode(formatCode);
    try {
      const nextLocked = await setBuildLockAdmin(
        actorUid,
        {
          maintenanceMode: config.maintenanceMode,
          maintenanceMessage: config.maintenanceMessage,
          minDesktopVersion: config.minDesktopVersion,
          desktopDownloadUrl: config.desktopDownloadUrl,
          latestDesktopVersion: config.latestDesktopVersion ?? '',
          updateTitle: config.updateTitle ?? '',
          updateNotes: config.updateNotes ?? '',
          updateNoticeId: config.updateNoticeId ?? '',
          lockedFormatCodes: config.lockedFormatCodes ?? [],
        },
        formatCode,
        locked,
        versionLabel
      );
      setConfig((prev) => ({ ...prev, lockedFormatCodes: nextLocked }));
      const label =
        formatCode === LEGACY_NO_CODE_LOCK_KEY
          ? t('admin.versionLockLegacyLabel')
          : versionLabel
            ? `v${versionLabel.replace(/^v/i, '')} (${formatCode})`
            : formatCode;
      showToast(
        locked
          ? t('admin.versionLockedToast', { label })
          : t('admin.versionUnlockedToast', { label }),
        locked ? 'info' : 'success'
      );
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.configSaveFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setTogglingBuildCode(null);
    }
  };

  const handleToggleVersionGroupLock = async (
    groupKey: string,
    groupLabel: string,
    builds: Array<{ formatCode: string; version: string }>,
    locked: boolean
  ) => {
    if (!actorUid || builds.length === 0) return;
    setBulkLockBusyVersion(groupKey);
    try {
      const nextLocked = await setBuildLocksBatchAdmin(
        actorUid,
        {
          maintenanceMode: config.maintenanceMode,
          maintenanceMessage: config.maintenanceMessage,
          minDesktopVersion: config.minDesktopVersion,
          desktopDownloadUrl: config.desktopDownloadUrl,
          latestDesktopVersion: config.latestDesktopVersion ?? '',
          updateTitle: config.updateTitle ?? '',
          updateNotes: config.updateNotes ?? '',
          updateNoticeId: config.updateNoticeId ?? '',
          lockedFormatCodes: config.lockedFormatCodes ?? [],
        },
        builds,
        locked
      );
      setConfig((prev) => ({ ...prev, lockedFormatCodes: nextLocked }));
      showToast(
        locked
          ? t('admin.versionLockGroupLockedToast', { count: builds.length, label: groupLabel })
          : t('admin.versionLockGroupUnlockedToast', { count: builds.length, label: groupLabel }),
        locked ? 'info' : 'success'
      );
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.configSaveFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkLockBusyVersion(null);
    }
  };

  const handleClearNote = async (user: UserPublicProfile) => {
    if (!actorUid) return;
    setActionBusy(true);
    try {
      await clearUserNoteAndBioAdmin(actorUid, user, false);
      showToast(t('admin.clearedNote', { username: user.username }), 'success');
      await loadAll(true);
      setSelectedUser((prev) =>
        prev && prev.uid === user.uid ? { ...prev, statusNote: undefined, statusNoteAt: null } : prev
      );
    } catch (err) {
      showToast(t('admin.clearFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteConversation = async () => {
    if (!deleteConvTarget || !actorUid) return;
    setActionBusy(true);
    try {
      await deleteConversationAdmin(actorUid, deleteConvTarget);
      showToast(t('admin.convDeleted'), 'success');
      if (selectedConvId === deleteConvTarget.id) setSelectedConvId(null);
      setDeleteConvTarget(null);
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.deleteFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteFile = async () => {
    if (!deleteFileTarget || !actorUid) return;
    setActionBusy(true);
    try {
      await deleteUploadedFileAdmin(actorUid, deleteFileTarget);
      showToast(t('admin.fileDeleted', { size: formatFileSize(deleteFileTarget.size) }), 'success');
      setDeleteFileTarget(null);
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.deleteFileFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendBroadcast = async () => {
    if (!actorUid) return;
    setSendingBroadcast(true);
    try {
      const count = await sendBroadcastNotificationAdmin({
        actorUid,
        recipientUids: broadcastRecipients,
        title: broadcastTitle,
        content: broadcastContent,
      });
      showToast(t('admin.broadcastSent', { count }), 'success');
      setBroadcastTitle('');
      setBroadcastContent('');
      setShowBroadcastConfirm(false);
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.broadcastFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleFetchLatestRelease = async () => {
    setFetchingRelease(true);
    try {
      const info = await fetchLatestDesktopRelease(config.desktopDownloadUrl, { latestOnly: true });
      if (info.source === 'github') {
        setConfig((prev) => ({
          ...prev,
          desktopDownloadUrl: info.downloadUrl || prev.desktopDownloadUrl,
          latestDesktopVersion: info.version || prev.latestDesktopVersion,
          updateNoticeId: info.buildCode || prev.updateNoticeId,
          updateTitle: info.headline || prev.updateTitle,
          updateNotes: info.notes || prev.updateNotes,
        }));
        showToast(
          t('admin.releaseFetchedToast', {
            version: `v${info.version}`,
            build: info.buildCode || '—',
          }),
          'success'
        );
      } else {
        setConfig((prev) => ({
          ...prev,
          latestDesktopVersion: info.version || prev.latestDesktopVersion || '',
          updateNoticeId: info.buildCode || prev.updateNoticeId || '',
          updateTitle: info.headline || prev.updateTitle || '',
          updateNotes: info.notes || prev.updateNotes || '',
        }));
        showToast(
          t('admin.releaseFetchedLocalToast', {
            version: `v${info.version}`,
            build: info.buildCode || '—',
          }),
          'info'
        );
      }
    } catch {
      showToast(t('admin.releaseFetchFailedToast'), 'error');
    } finally {
      setFetchingRelease(false);
    }
  };

  const handleSyncBuildsFromGithub = async () => {
    if (!actorUid || syncingBuilds) return;
    setSyncingBuilds(true);
    try {
      const res = await syncDesktopBuildsFromGithubAdmin(actorUid, desktopBuilds);
      const updatedBuilds = await fetchDesktopBuildsAdmin(200).catch(() => [] as DesktopBuildRecord[]);
      if (updatedBuilds.length > 0) {
        setDesktopBuilds(updatedBuilds);
      }
      showToast(
        t('admin.syncBuildsSuccessToast', { count: Math.max(res.syncedCount, res.builds.length) }),
        'success'
      );
    } catch {
      showToast(t('admin.syncBuildsFailedToast'), 'error');
    } finally {
      setSyncingBuilds(false);
    }
  };

  const handleAddManualBuild = async () => {
    if (!actorUid || addingManualBuild) return;
    const cleanCode = sanitizeNoticeParam(manualBuildCode);
    const cleanVer = (manualBuildVersion || inferVersionFromBuildCode(cleanCode))
      .trim()
      .replace(/^v/i, '');
    if (!cleanCode || !cleanVer) {
      showToast(t('admin.addBuildMissingFields'), 'error');
      return;
    }
    setAddingManualBuild(true);
    try {
      await upsertDesktopBuildAdmin(actorUid, cleanVer, cleanCode);
      const updatedBuilds = await fetchDesktopBuildsAdmin(200).catch(() => [] as DesktopBuildRecord[]);
      if (updatedBuilds.length > 0) {
        setDesktopBuilds(updatedBuilds);
      }
      showToast(
        t('admin.addBuildSuccessToast', { code: cleanCode, version: cleanVer }),
        'success'
      );
      setManualBuildCode('');
      setManualBuildVersion('');
      setShowAddBuildForm(false);
    } catch (err) {
      showToast(t('admin.configSaveFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setAddingManualBuild(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorUid) return;

    let cleanUrl = config.desktopDownloadUrl.trim();
    let cleanVer = (config.latestDesktopVersion ?? '').trim().replace(/^v/i, '');
    let cleanCode = sanitizeNoticeParam(config.updateNoticeId);
    let cleanTitle = config.updateTitle ?? '';
    let cleanNotes = config.updateNotes ?? '';

    if (cleanUrl && (!cleanVer || !cleanCode)) {
      setSavingConfig(true);
      try {
        const info = await fetchLatestDesktopRelease(cleanUrl);
        if (!cleanVer && info.version) cleanVer = info.version.trim().replace(/^v/i, '');
        if (!cleanCode && info.buildCode) cleanCode = sanitizeNoticeParam(info.buildCode);
        if (!cleanTitle.trim() && info.headline) cleanTitle = info.headline;
        if (!cleanNotes.trim() && info.notes) cleanNotes = info.notes;
        if (!cleanUrl && info.downloadUrl) cleanUrl = info.downloadUrl;
      } catch {
        // Fall through to standard validation below
      } finally {
        setSavingConfig(false);
      }
    }

    if (cleanVer && !cleanCode) {
      showToast(t('admin.noticeFormatCodeRequired'), 'error');
      return;
    }
    if (cleanCode && !cleanVer) {
      showToast(t('admin.noticeVersionRequired'), 'error');
      return;
    }
    if (cleanVer && cleanCode && !/^https?:\/\//i.test(cleanUrl)) {
      showToast(t('admin.updateMissingUrlWarn'), 'error');
      return;
    }

    const codeToVersion = new Map<string, string>();
    const normalizeVer = (v?: string) => (v || '').trim().replace(/^v/i, '');
    for (const b of desktopBuilds) {
      const codeKey = b.formatCode?.trim().toLowerCase();
      if (codeKey) {
        codeToVersion.set(codeKey, normalizeVer(b.version));
      }
    }
    if (activePublishedNotice.noticeId?.trim()) {
      codeToVersion.set(
        activePublishedNotice.noticeId.trim().toLowerCase(),
        normalizeVer(activePublishedNotice.version)
      );
    }
    for (const log of logs) {
      if (log.action !== 'publish_update_notice') continue;
      const details = log.details || '';
      const codeEq = details.match(/(?:^|\s)code=([^\s·]+)/i);
      const paren = details.match(/\(([^)]+)\)\s*$/);
      const matchedCode = (codeEq?.[1] || paren?.[1] || '').trim().toLowerCase();
      if (matchedCode && !codeToVersion.has(matchedCode)) {
        codeToVersion.set(matchedCode, normalizeVer(log.targetLabel));
      }
    }

    const isPublishingNotice =
      Boolean(cleanVer && cleanCode) &&
      (cleanVer !== normalizeVer(activePublishedNotice.version) ||
        cleanCode.toLowerCase() !== activePublishedNotice.noticeId.trim().toLowerCase());

    const existingVersionForCode = codeToVersion.get(cleanCode.toLowerCase());
    if (
      isPublishingNotice &&
      existingVersionForCode &&
      existingVersionForCode !== cleanVer
    ) {
      showToast(
        t('admin.duplicateBuildToast', { build: cleanCode, version: existingVersionForCode }),
        'error'
      );
      return;
    }

    setSavingConfig(true);
    try {
      if (isPublishingNotice) {
        const { version, noticeId } = await publishDesktopUpdateNotice(actorUid, {
          maintenanceMode: config.maintenanceMode,
          maintenanceMessage: config.maintenanceMessage,
          minDesktopVersion: config.minDesktopVersion,
          desktopDownloadUrl: cleanUrl,
          latestDesktopVersion: cleanVer,
          updateTitle: cleanTitle,
          updateNotes: cleanNotes,
          updateNoticeId: cleanCode,
          lockedFormatCodes: config.lockedFormatCodes ?? [],
        });
        setConfig((prev) => ({
          ...prev,
          desktopDownloadUrl: cleanUrl,
          latestDesktopVersion: version,
          updateTitle: cleanTitle,
          updateNotes: cleanNotes,
          updateNoticeId: noticeId,
        }));
        setActivePublishedNotice({ version, noticeId });
        showToast(t('admin.releaseSavedNoticeToast', { version: `v${version}` }), 'success');
      } else {
        await saveAdminConfig(actorUid, {
          maintenanceMode: config.maintenanceMode,
          maintenanceMessage: config.maintenanceMessage,
          minDesktopVersion: config.minDesktopVersion,
          desktopDownloadUrl: cleanUrl,
          latestDesktopVersion: cleanVer,
          updateTitle: cleanTitle,
          updateNotes: cleanNotes,
          updateNoticeId: cleanCode,
          lockedFormatCodes: config.lockedFormatCodes ?? [],
        });
        setConfig((prev) => ({
          ...prev,
          desktopDownloadUrl: cleanUrl,
          latestDesktopVersion: cleanVer,
          updateTitle: cleanTitle,
          updateNotes: cleanNotes,
          updateNoticeId: cleanCode,
        }));
        setActivePublishedNotice({ version: cleanVer, noticeId: cleanCode });
        showToast(
          cleanVer && cleanCode
            ? t('admin.releaseSavedNoticeToast', { version: `v${cleanVer}` })
            : t('admin.configSaved'),
          'success'
        );
      }
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.configSaveFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleClearNotice = async () => {
    if (!actorUid) return;
    setPublishingNotice(true);
    try {
      await clearDesktopUpdateNotice(actorUid, {
        maintenanceMode: config.maintenanceMode,
        maintenanceMessage: config.maintenanceMessage,
        minDesktopVersion: config.minDesktopVersion,
        desktopDownloadUrl: config.desktopDownloadUrl,
        lockedFormatCodes: config.lockedFormatCodes ?? [],
      });
      setConfig((prev) => ({
        ...prev,
        latestDesktopVersion: '',
        updateTitle: '',
        updateNotes: '',
        updateNoticeId: '',
      }));
      setActivePublishedNotice({ version: '', noticeId: '' });
      showToast(t('admin.noticeClearedToast'), 'info');
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.configSaveFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setPublishingNotice(false);
    }
  };

  const handleSaveCloseState = async (nextClosed: boolean) => {
    if (!actorUid) return;
    setSavingConfig(true);
    try {
      await saveAdminConfig(actorUid, {
        maintenanceMode: nextClosed,
        maintenanceMessage: config.maintenanceMessage,
        minDesktopVersion: config.minDesktopVersion,
        desktopDownloadUrl: config.desktopDownloadUrl,
        latestDesktopVersion: config.latestDesktopVersion ?? '',
        updateTitle: config.updateTitle ?? '',
        updateNotes: config.updateNotes ?? '',
        updateNoticeId: config.updateNoticeId ?? '',
        lockedFormatCodes: config.lockedFormatCodes ?? [],
      });
      setConfig((prev) => ({ ...prev, maintenanceMode: nextClosed }));
      showToast(
        nextClosed ? t('admin.closeChatlyClosedToast') : t('admin.closeChatlyOpenedToast'),
        nextClosed ? 'info' : 'success'
      );
      await loadAll(true);
    } catch (err) {
      showToast(t('admin.configSaveFailed'), 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingConfig(false);
    }
  };

  const openConversationAudit = (conv: Conversation) => {
    setSelectedUser(null);
    setSelectedConvId(conv.id);
    setSection('chats');
  };

  const handleReviewReport = async (report: UserReportRecord, status: UserReportStatus) => {
    if (!actorUid) return;
    setReportBusyId(report.id);
    try {
      const note =
        reportNoteDrafts[report.id] !== undefined
          ? reportNoteDrafts[report.id]
          : report.adminNote || '';
      await reviewUserReportAdmin({ actorUid, report, status, adminNote: note });
      showToast(t('admin.reportUpdatedToast'), 'success');
    } catch (err) {
      showToast(
        t('admin.reportActionFailed'),
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setReportBusyId(null);
    }
  };

  const handleConfirmDeleteReport = async () => {
    if (!deleteReportTarget || !actorUid) return;
    setActionBusy(true);
    try {
      await deleteUserReportAdmin(actorUid, deleteReportTarget);
      setDeleteReportTarget(null);
      showToast(t('admin.reportDeletedToast'), 'info');
    } catch (err) {
      showToast(
        t('admin.reportActionFailed'),
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setActionBusy(false);
    }
  };

  const reportCategoryLabel = (cat: UserReportCategory): string => {
    switch (cat) {
      case 'spam':
        return t('report.catSpam');
      case 'harassment':
        return t('report.catHarassment');
      case 'inappropriate':
        return t('report.catInappropriate');
      case 'scam':
        return t('report.catScam');
      case 'impersonation':
        return t('report.catImpersonation');
      default:
        return t('report.catOther');
    }
  };

  const reportStatusBadgeClass = (status: UserReportStatus): string => {
    if (status === 'pending') {
      return 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/25';
    }
    if (status === 'resolved') {
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25';
    }
    if (status === 'reviewed') {
      return 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] border-[#2563EB]/25';
    }
    return 'bg-[#EFEFEC] dark:bg-[#232320] text-[#6E6E68] dark:text-[#9A9A92] border-[#DFDFDA] dark:border-[#2C2C28]';
  };

  const reportStatusLabel = (status: UserReportStatus): string => {
    switch (status) {
      case 'pending':
        return t('admin.reportsFilterPending');
      case 'reviewed':
        return t('admin.reportsFilterReviewed');
      case 'resolved':
        return t('admin.reportsFilterResolved');
      default:
        return t('admin.reportsFilterDismissed');
    }
  };

  if (!isAdmin) {
    return (
      <div className="min-h-dvh bg-[#F4F4F1] dark:bg-[#0C0C0B] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <Shield className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-semibold text-[#141413] dark:text-[#F5F4F0]">
            {t('admin.accessRequired')}
          </h1>
          <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92]">
            {t('admin.accessDesc')}
          </p>
          <Link
            to="/chat"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('admin.backToChat')}
          </Link>
        </div>
      </div>
    );
  }

  const navItems: {
    group: 'moderation' | 'platform';
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { group: 'moderation', id: 'overview', label: t('admin.navOverview'), icon: LayoutDashboard },
    { group: 'moderation', id: 'users', label: t('admin.navUsers'), icon: Users, count: stats.totalUsers },
    { group: 'moderation', id: 'reports', label: t('admin.navReports'), icon: Flag, count: pendingReportsCount },
    { group: 'moderation', id: 'chats', label: t('admin.navChats'), icon: MessageSquare, count: stats.totalConversations },
    { group: 'platform', id: 'release', label: t('admin.navRelease'), icon: Download },
    { group: 'platform', id: 'system', label: t('admin.navSystem'), icon: HardDrive, count: stats.totalFiles },
  ];

  const totalQuotaBytes = serverStorageStats?.quotaBytes || SERVER_MEDIA_QUOTA_BYTES;
  const backendUsedBytes = serverStorageStats
    ? serverStorageStats.b2Configured
      ? serverStorageStats.b2Bytes
      : serverStorageStats.localBytes
    : 0;
  const backendFileCount = serverStorageStats
    ? serverStorageStats.b2Configured
      ? serverStorageStats.b2FileCount
      : serverStorageStats.localFileCount
    : 0;
  const usedStorageBytes = stats.totalStorageBytes + backendUsedBytes;
  const freeStorageBytes = Math.max(0, totalQuotaBytes - usedStorageBytes);
  const storagePercent =
    totalQuotaBytes > 0 ? Math.min(100, (usedStorageBytes / totalQuotaBytes) * 100) : 0;
  const storagePercentLabel =
    usedStorageBytes <= 0
      ? '0%'
      : storagePercent < 0.01
        ? '< 0.01%'
        : storagePercent < 1
          ? `${storagePercent.toFixed(2)}%`
          : `${storagePercent.toFixed(1)}%`;
  const totalTrackedFiles = stats.totalFiles + backendFileCount;
  const currentTitle = navItems.find((item) => item.id === section)?.label || '';

  return (
    <div className="min-h-dvh bg-[#F4F4F1] dark:bg-[#0C0C0B] text-[#141413] dark:text-[#F5F4F0] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#111110] p-4 sticky top-0 h-dvh">
        <div className="flex items-center justify-between px-2 pb-4 border-b border-[#EFEFEC] dark:border-[#242421]">
          <div className="flex items-center gap-2.5">
            <ChatlyLogo size="sm" />
            <span className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
              {t('admin.adminRoleLabel')}
            </span>
          </div>
        </div>

        <nav className="flex-1 py-4 space-y-5 overflow-y-auto">
          {(['moderation', 'platform'] as const).map((grp) => (
            <div key={grp} className="space-y-1">
              <p className="px-2.5 pb-1 text-[11px] font-medium text-[#85847E] uppercase tracking-wider">
                {grp === 'moderation' ? t('admin.workspaceSection') : t('admin.platformSection')}
              </p>
              {navItems
                .filter((i) => i.group === grp)
                .map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#454540] dark:text-[#C8C7C0] hover:bg-[#F4F4F1] dark:hover:bg-[#1C1C1A]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {typeof item.count === 'number' && (
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            active ? 'text-white/80' : 'text-[#85847E]'
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
          ))}
        </nav>

        <div className="pt-3 border-t border-[#EFEFEC] dark:border-[#242421] space-y-2">
          <Link
            to="/chat"
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#F4F4F1] dark:hover:bg-[#1C1C1A] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('admin.backToChat')}
          </Link>
          <div className="flex items-center gap-2.5 px-2.5 py-1.5">
            <Avatar src={profile?.avatar} name={profile?.displayName || 'Admin'} size="xs" isOnline showPresence />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">{profile?.displayName}</p>
              <p className="text-[11px] font-mono text-[#85847E] truncate">@{profile?.username}</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 border-b border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF]/90 dark:bg-[#111110]/90 backdrop-blur-md">
          <div className="px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                to="/chat"
                className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]"
                aria-label={t('admin.backToChat')}
              >
                <ArrowLeft className="w-4 h-4" />
              </Link>
              <h1 className="font-display text-lg sm:text-xl font-semibold tracking-tight truncate">
                {currentTitle}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <AdminCommandBar onCommandSuccess={() => void loadAll(true)} />
              <button
                type="button"
                onClick={() => loadAll(true)}
                disabled={refreshing || loading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{t('admin.refresh')}</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                aria-label={t('common.toggleTheme')}
                className="w-9 h-9 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] flex items-center justify-center cursor-pointer"
              >
                {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Mobile Navigation Strip */}
          <nav className="lg:hidden flex items-center gap-1 px-4 pb-2.5 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#F4F4F1] dark:hover:bg-[#1C1C1A]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {loading ? (
            <div className="py-24 flex items-center justify-center text-[#85847E]">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : (
            <>
              {/* 1. OVERVIEW */}
              {section === 'overview' && (
                <div className="space-y-6 animate-chatly-in">
                  {/* KPI Row */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {[
                      {
                        label: t('admin.tabUsers'),
                        value: stats.totalUsers,
                        sub: `${stats.onlineUsers} ${t('admin.statusOnline').toLowerCase()} · ${stats.totalBanned} ${t('admin.filterBanned').toLowerCase()}`,
                        icon: Users,
                        accent: 'text-[#2563EB] dark:text-[#60A5FA]',
                      },
                      {
                        label: t('admin.navChats'),
                        value: stats.totalConversations,
                        sub: `${stats.totalGroups} ${t('admin.chatFilterGroups').toLowerCase()} · ${stats.totalConversations - stats.totalGroups} ${t('admin.chatFilterDirect').toLowerCase()}`,
                        icon: MessageSquare,
                        accent: 'text-emerald-600 dark:text-emerald-400',
                      },
                      {
                        label: t('admin.callsLabel'),
                        value: stats.totalCalls,
                        sub: t('admin.callsSub'),
                        icon: PhoneCall,
                        accent: 'text-amber-600 dark:text-amber-400',
                      },
                      {
                        label: t('admin.mediaStorage'),
                        value: formatFileSize(usedStorageBytes),
                        sub: `${storagePercentLabel} / ${formatFileSize(totalQuotaBytes)} · ${
                          isVi ? 'Còn trống' : 'Free'
                        } ${formatFileSize(freeStorageBytes)}`,
                        icon: HardDrive,
                        accent: 'text-[#6E6E68] dark:text-[#9A9A92]',
                      },
                    ].map((card) => {
                      const Icon = card.icon;
                      return (
                        <div
                          key={card.label}
                          className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-4 sm:p-5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                              {card.label}
                            </span>
                            <Icon className={`w-4 h-4 ${card.accent}`} />
                          </div>
                          <p className="font-display text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums">
                            {card.value}
                          </p>
                          <p className="text-[11px] text-[#85847E]">{card.sub}</p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Actions + Recent Accounts */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <div className="lg:col-span-2 rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-display text-base font-semibold">{t('admin.recentAccounts')}</h2>
                        <button
                          type="button"
                          onClick={() => setSection('users')}
                          className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                        >
                          {t('admin.manageAll')}
                        </button>
                      </div>
                      <div className="divide-y divide-[#EFEFEC] dark:divide-[#232320]">
                        {users.slice(0, 6).map((u) => {
                          const online = isUserEffectivelyOnline(u, presenceNow);
                          return (
                          <button
                            key={u.uid}
                            type="button"
                            onClick={() => setSelectedUser(u)}
                            className="w-full py-2.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[#F7F7F5] dark:hover:bg-[#1C1C1A] transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Avatar src={u.avatar} name={u.displayName} size="sm" isOnline={online} showPresence />
                              <div className="min-w-0">
                                <p className="text-sm font-semibold truncate">{u.displayName}</p>
                                <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate">
                                  <span className="font-mono">@{u.username}</span>
                                  {' · '}
                                  <span className={online ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                                    {online ? t('admin.statusOnline') : t('admin.offlineNow')}
                                  </span>
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#85847E] shrink-0" />
                          </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 space-y-4">
                      <h2 className="font-display text-base font-semibold">{t('admin.quickNav')}</h2>
                      <div className="space-y-2">
                        {[
                          {
                            icon: Users,
                            title: t('admin.openUsers'),
                            desc: t('admin.openUsersDesc'),
                            onClick: () => setSection('users'),
                          },
                          {
                            icon: MessageSquare,
                            title: t('admin.browseChats'),
                            desc: t('admin.browseChatsDesc'),
                            onClick: () => setSection('chats'),
                          },
                          {
                            icon: Download,
                            title: t('admin.manageDownloadUpdate'),
                            desc: t('admin.manageDownloadUpdateDesc'),
                            onClick: () => setSection('release'),
                          },
                        ].map((q) => {
                          const Icon = q.icon;
                          return (
                            <button
                              key={q.title}
                              type="button"
                              onClick={q.onClick}
                              className="w-full p-3 rounded-xl border border-[#EFEFEC] dark:border-[#242421] hover:bg-[#F7F7F5] dark:hover:bg-[#1C1C1A] text-left flex items-start gap-3 transition-colors cursor-pointer"
                            >
                              <Icon className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold">{q.title}</p>
                                <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                                  {q.desc}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="pt-3 border-t border-[#EFEFEC] dark:border-[#242421] text-xs space-y-2.5 text-[#6E6E68] dark:text-[#9A9A92]">
                        <div className="flex items-center justify-between gap-2">
                          <span>{t('admin.closeChatlyTitle')}</span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold ${
                              config.maintenanceMode
                                ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                                : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {config.maintenanceMode ? t('admin.statusClosed') : t('admin.statusOpen')}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={savingConfig}
                          onClick={() => handleSaveCloseState(!config.maintenanceMode)}
                          className={`w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            config.maintenanceMode
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-rose-600 hover:bg-rose-700 text-white'
                          }`}
                        >
                          {config.maintenanceMode ? (
                            <Unlock className="w-3.5 h-3.5" />
                          ) : (
                            <Lock className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {config.maintenanceMode
                              ? t('admin.reopenChatlyBtn')
                              : t('admin.closeChatlyBtn')}
                          </span>
                        </button>
                        <div className="flex items-center justify-between">
                          <span>{t('admin.latestDesktopVersion')}</span>
                          <span className="font-mono text-[#141413] dark:text-[#F5F4F0]">
                            {config.latestDesktopVersion ? `v${config.latestDesktopVersion}` : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. USERS */}
              {section === 'users' && (
                <div className="space-y-4 animate-chatly-in">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-[#85847E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder={t('admin.searchUsers')}
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#141413] text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                      />
                    </div>

                    <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EAEAE5] dark:bg-[#181816] self-start">
                      {(
                        [
                          { id: 'all', label: `${t('admin.filterAll')} (${users.length})` },
                          { id: 'online', label: `${t('admin.filterOnline')} (${stats.onlineUsers})` },
                          { id: 'banned', label: `${t('admin.filterBanned')} (${stats.totalBanned})` },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setUserFilter(f.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            userFilter === f.id
                              ? 'bg-[#FFFFFF] dark:bg-[#262622] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                              : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="text-xs text-[#85847E]">{t('admin.viewDetailsHint')}</p>

                  <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] overflow-hidden">
                    {filteredUsers.length === 0 ? (
                      <p className="py-12 text-center text-sm text-[#85847E]">
                        {t('admin.noUsersMatch')}
                      </p>
                    ) : (
                      <div className="divide-y divide-[#EFEFEC] dark:divide-[#232320]">
                        {filteredUsers.map((u) => {
                          const banInfo = bannedMap[u.uid];
                          const delInfo = deletionsMap[u.uid];
                          const isSelfAdmin = u.usernameLowercase === ADMIN_USERNAME;
                          const online = isUserEffectivelyOnline(u, presenceNow);
                          return (
                            <div
                              key={u.uid}
                              onClick={() => setSelectedUser(u)}
                              className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F7F7F5] dark:hover:bg-[#1B1B18] transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <Avatar
                                  src={u.avatar}
                                  name={u.displayName}
                                  size="md"
                                  isOnline={online}
                                  showPresence
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-sm font-semibold truncate">{u.displayName}</span>
                                    <span className="font-mono text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate">
                                      @{u.username}
                                    </span>
                                    {isSelfAdmin && (
                                      <span className="text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                                        · {t('admin.adminRoleLabel')}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 flex-wrap">
                                    <span
                                      className={
                                        online
                                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                          : ''
                                      }
                                    >
                                      {online ? t('admin.statusOnline') : t('admin.offlineNow')}
                                    </span>
                                    {banInfo && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                                          BAN ({formatBanDurationRemaining(banInfo)})
                                        </span>
                                      </>
                                    )}
                                    {delInfo && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                                          {t('admin.pendingDeleteBadge')} ({formatDeletionRemaining(delInfo, isVi)})
                                        </span>
                                      </>
                                    )}
                                    {!isSelfAdmin && u.allowUnlimitedNameChange && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                                          <ShieldCheck className="w-3 h-3" />
                                          {t('admin.nameBypassBadge')}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {!isSelfAdmin && (
                                <div
                                  className="flex flex-wrap items-center gap-2 shrink-0"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => {
                                      setKickTarget(u);
                                      setKickReason('');
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/35 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <LogOut className="w-3.5 h-3.5" />
                                    {t('admin.kickBtn')}
                                  </button>
                                  {banInfo ? (
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => handleUnban(u)}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      UNBAN
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => {
                                        setBanTarget(u);
                                        setBanReason('');
                                        setBanDuration('0');
                                      }}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <Ban className="w-3.5 h-3.5" />
                                      BAN
                                    </button>
                                  )}
                                  {delInfo ? (
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => handleCancelUserDeletion(u)}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/35 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      {t('admin.cancelDeleteBtn')}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => {
                                        setDeleteUserTarget(u);
                                        setDeleteUserReason('');
                                      }}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      {t('admin.deleteAccountBtn')}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 2b. USER REPORTS */}
              {section === 'reports' && (
                <div className="space-y-4 animate-chatly-in">
                  <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="font-display text-base font-semibold">
                        {t('admin.reportsTitle')}
                      </h2>
                      <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                        {t('admin.reportsSubtitle')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B]">
                      {(['pending', 'all', 'reviewed', 'resolved', 'dismissed'] as const).map((statusKey) => {
                        const active = reportStatusFilter === statusKey;
                        const label =
                          statusKey === 'all'
                            ? t('admin.reportsFilterAll')
                            : reportStatusLabel(statusKey);
                        const cnt =
                          statusKey === 'all'
                            ? reports.length
                            : reports.filter((r) => r.status === statusKey).length;
                        return (
                          <button
                            key={statusKey}
                            type="button"
                            onClick={() => setReportStatusFilter(statusKey)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                              active
                                ? 'bg-[#FFFFFF] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                                : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                            }`}
                          >
                            <span>{label}</span>
                            <span className="font-mono text-[10px] opacity-75 tabular-nums">{cnt}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {filteredReports.length === 0 ? (
                    <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-12 text-center">
                      <Flag className="w-8 h-8 mx-auto text-[#9A9A92] mb-2" />
                      <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92]">
                        {t('admin.reportsEmpty')}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredReports.map((report) => {
                        const reportedProfile = usersMap[report.reportedUid];
                        const reporterProfile = usersMap[report.reporterUid];
                        const linkedConv = report.conversationId
                          ? conversations.find((c) => c.id === report.conversationId)
                          : undefined;
                        const noteValue =
                          reportNoteDrafts[report.id] !== undefined
                            ? reportNoteDrafts[report.id]
                            : report.adminNote || '';
                        const isBusy = reportBusyId === report.id;

                        return (
                          <div
                            key={report.id}
                            className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 space-y-4"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-semibold ${reportStatusBadgeClass(report.status)}`}
                                >
                                  {reportStatusLabel(report.status)}
                                </span>
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-[#454540] dark:text-[#D5D4CE] text-[11px] font-medium">
                                  {reportCategoryLabel(report.category)}
                                </span>
                              </div>
                              <span className="font-mono text-[11px] text-[#85847E]">
                                {formatShortDate(report.createdAt, isVi)}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="rounded-xl bg-[#F7F7F5] dark:bg-[#0C0C0B] border border-[#EFEFEC] dark:border-[#242421] p-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Avatar
                                    src={reportedProfile?.avatar}
                                    name={report.reportedDisplayName}
                                    size="xs"
                                  />
                                  <div className="min-w-0">
                                    <p className="text-[10.5px] uppercase tracking-wider text-rose-600 dark:text-rose-400 font-semibold">
                                      {t('admin.reportReportedUser')}
                                    </p>
                                    <p className="text-sm font-semibold truncate">
                                      {report.reportedDisplayName}
                                    </p>
                                    <p className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] truncate">
                                      @{report.reportedUsername}
                                    </p>
                                  </div>
                                </div>
                                {reportedProfile && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedUser(reportedProfile)}
                                    className="p-1.5 rounded-lg border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-[#6E6E68] hover:text-[#2563EB] cursor-pointer shrink-0"
                                    title={t('admin.userDetailsTitle')}
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              <div className="rounded-xl bg-[#F7F7F5] dark:bg-[#0C0C0B] border border-[#EFEFEC] dark:border-[#242421] p-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Avatar
                                    src={reporterProfile?.avatar}
                                    name={report.reporterDisplayName}
                                    size="xs"
                                  />
                                  <div className="min-w-0">
                                    <p className="text-[10.5px] uppercase tracking-wider text-[#85847E] font-semibold">
                                      {t('admin.reportReporter')}
                                    </p>
                                    <p className="text-sm font-semibold truncate">
                                      {report.reporterDisplayName}
                                    </p>
                                    <p className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] truncate">
                                      @{report.reporterUsername}
                                    </p>
                                  </div>
                                </div>
                                {reporterProfile && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedUser(reporterProfile)}
                                    className="p-1.5 rounded-lg border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#181816] text-[#6E6E68] hover:text-[#2563EB] cursor-pointer shrink-0"
                                    title={t('admin.userDetailsTitle')}
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="rounded-xl bg-[#FAFAF8] dark:bg-[#10100F] border border-[#EFEFEC] dark:border-[#242421] p-3.5 space-y-1">
                              <p className="text-[11px] font-medium text-[#85847E]">
                                {t('admin.reportReasonHeading')}
                              </p>
                              <p className="text-sm text-[#141413] dark:text-[#F5F4F0] whitespace-pre-wrap break-words leading-relaxed">
                                {report.reason}
                              </p>
                            </div>

                            <div className="space-y-2">
                              <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                                {t('admin.reportAdminNoteLabel')}
                              </label>
                              <textarea
                                rows={2}
                                maxLength={500}
                                value={noteValue}
                                onChange={(e) =>
                                  setReportNoteDrafts((prev) => ({
                                    ...prev,
                                    [report.id]: e.target.value,
                                  }))
                                }
                                placeholder={t('admin.reportAdminNotePlaceholder')}
                                className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3 py-2 text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#9A9A92] focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleReviewReport(report, 'reviewed')}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2563EB]/35 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {t('admin.reportMarkReviewed')}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleReviewReport(report, 'resolved')}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {t('admin.reportMarkResolved')}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleReviewReport(report, 'dismissed')}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFDFDA] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {t('admin.reportMarkDismissed')}
                                </button>
                                {linkedConv && (
                                  <button
                                    type="button"
                                    onClick={() => openConversationAudit(linkedConv)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFDFDA] dark:border-[#2C2C28] text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] text-xs font-medium cursor-pointer"
                                  >
                                    <MessageSquare className="w-3.5 h-3.5" />
                                    {t('admin.reportInspectChat')}
                                  </button>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                {reportedProfile && !bannedMap[reportedProfile.uid] && reportedProfile.usernameLowercase !== ADMIN_USERNAME && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBanTarget(reportedProfile);
                                      setBanReason(`[${reportCategoryLabel(report.category)}] ${report.reason}`.slice(0, 300));
                                      setBanDuration('0');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold cursor-pointer"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    Ban
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setDeleteReportTarget(report)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFDFDA] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800 text-xs font-medium cursor-pointer disabled:opacity-50"
                                  title={t('admin.reportDelete')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 3. CHATS & GROUPS */}
              {section === 'chats' && (
                <div className="animate-chatly-in">
                  <AdminChatViewer
                    conversations={conversations}
                    usersMap={usersMap}
                    selectedConvId={selectedConvId}
                    onSelectConv={(conv) => setSelectedConvId(conv?.id ?? null)}
                    onSelectUser={(u) => setSelectedUser(u)}
                    onDeleteConv={(conv) => setDeleteConvTarget(conv)}
                  />
                </div>
              )}

              {/* 4. RELEASE & UPDATES */}
              {section === 'release' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 animate-chatly-in">
                  <div className="space-y-5">
                    {/* Unified Desktop Release & Update Notification */}
                    <form
                      onSubmit={handleSaveConfig}
                      className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 sm:p-6 space-y-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <ArrowUpCircle className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                          <div>
                            <h2 className="font-display text-base font-semibold">
                              {t('admin.releaseCardTitle')}
                            </h2>
                            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                              {t('admin.releaseCardDesc')}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          {activePublishedNotice.version && (
                            <span className="px-2 py-0.5 rounded-md bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] font-mono text-[10.5px] font-semibold">
                              v{activePublishedNotice.version}
                            </span>
                          )}
                          {detectedDesktopVersion && (
                            <span className="font-mono text-[10px] text-[#85847E] text-right">
                              {t('admin.currentDesktopApp', { version: detectedDesktopVersion })}
                              {detectedBuildCode ? ` · ${detectedBuildCode}` : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      {activePublishedNotice.noticeId && (
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] border border-[#E4E4E0] dark:border-[#242421] text-[11px]">
                          <span className="font-mono text-[#454540] dark:text-[#C8C7C0] truncate">
                            {t('admin.activeParamLabel', { param: activePublishedNotice.noticeId })}
                          </span>
                          <button
                            type="button"
                            disabled={publishingNotice || savingConfig}
                            onClick={handleClearNotice}
                            className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            {t('admin.clearUpdate')}
                          </button>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={fetchingRelease || savingConfig}
                          onClick={handleFetchLatestRelease}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB] dark:hover:border-[#60A5FA] text-xs font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${fetchingRelease ? 'animate-spin' : ''}`} />
                          {fetchingRelease ? t('admin.fetchingRelease') : t('admin.fetchLatestReleaseBtn')}
                        </button>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                          {t('admin.releaseLinkLabel')}
                        </label>
                        <input
                          type="url"
                          maxLength={500}
                          value={config.desktopDownloadUrl}
                          onChange={(e) => {
                            const nextUrl = e.target.value;
                            const tagMatch = nextUrl.match(
                              /desktop-v(\d+(?:\.\d+)+)-build([a-zA-Z0-9._-]+)/i
                            );
                            const exeMatch = nextUrl.match(
                              /build(\d{5}\.\d{5})_e?chatly_setup\.exe/i
                            );
                            setConfig((prev) => {
                              const parsedVer = tagMatch?.[1] || prev.latestDesktopVersion || '';
                              const parsedBuild = exeMatch?.[1] || tagMatch?.[2] || '';
                              if (!parsedBuild) {
                                return { ...prev, desktopDownloadUrl: nextUrl };
                              }
                              const nextHeadline = parsedVer
                                ? `EChatly v${parsedVer.replace(/^v/i, '')} (Build ${parsedBuild})`
                                : prev.updateTitle;
                              return {
                                ...prev,
                                desktopDownloadUrl: nextUrl,
                                latestDesktopVersion: parsedVer || prev.latestDesktopVersion,
                                updateNoticeId: parsedBuild,
                                updateTitle: nextHeadline,
                              };
                            });
                          }}
                          placeholder="https://github.com/..."
                          className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                            {t('admin.releaseVersionLabel')}
                          </label>
                          <input
                            type="text"
                            maxLength={32}
                            value={config.latestDesktopVersion ?? ''}
                            onChange={(e) => {
                              const nextVersion = e.target.value;
                              setConfig((prev) => ({
                                ...prev,
                                latestDesktopVersion: nextVersion,
                              }));
                            }}
                            placeholder={t('admin.latestVersionPlaceholder')}
                            className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] truncate">
                              {t('admin.releaseFormatCodeLabel')}
                            </label>
                            <button
                              type="button"
                              disabled={!config.latestDesktopVersion?.trim()}
                              onClick={() => {
                                const ver = config.latestDesktopVersion?.trim() || '';
                                if (!ver) return;
                                const existingCodes: string[] = [];
                                for (const b of desktopBuilds) {
                                  if (b.formatCode?.trim()) existingCodes.push(b.formatCode.trim());
                                }
                                if (activePublishedNotice.noticeId?.trim()) {
                                  existingCodes.push(activePublishedNotice.noticeId.trim());
                                }
                                for (const log of logs) {
                                  if (log.action !== 'publish_update_notice') continue;
                                  const m = (log.details || '').match(/\(([^)]+)\)\s*$/);
                                  if (m?.[1]?.trim()) existingCodes.push(m[1].trim());
                                }
                                const nextParam = createNextNoticeParam(
                                  ver,
                                  config.updateNoticeId,
                                  existingCodes
                                );
                                setConfig((prev) => ({ ...prev, updateNoticeId: nextParam }));
                              }}
                              className="text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer disabled:opacity-40 shrink-0"
                            >
                              {t('admin.newParamBtn')}
                            </button>
                          </div>
                          <input
                            type="text"
                            maxLength={64}
                            value={config.updateNoticeId ?? ''}
                            onChange={(e) => {
                              setConfig((prev) => ({
                                ...prev,
                                updateNoticeId: e.target.value,
                              }));
                            }}
                            placeholder={t('admin.noticeParamPlaceholder')}
                            className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-[#85847E] -mt-2">
                        {t('admin.noticeParamHint')}
                      </p>

                      <div>
                        <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                          {t('admin.updateTitleLabel')}
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={config.updateTitle ?? ''}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, updateTitle: e.target.value }))
                          }
                          placeholder={t('admin.updateTitlePlaceholder')}
                          className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                          {t('admin.updateNotesLabel')}
                        </label>
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={config.updateNotes ?? ''}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, updateNotes: e.target.value }))
                          }
                          placeholder={t('admin.updateNotesPlaceholder')}
                          className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                        />
                      </div>

                      {config.latestDesktopVersion?.trim() &&
                        !/^https?:\/\//i.test(config.desktopDownloadUrl.trim()) && (
                          <p className="text-[11px] text-amber-600 dark:text-amber-400">
                            {t('admin.updateMissingUrlWarn')}
                          </p>
                        )}

                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowUpdatePreview(true)}
                          className="inline-flex items-center justify-center gap-2 sm:w-auto px-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-sm font-medium transition-colors cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                          {t('admin.previewUpdate')}
                        </button>
                        <button
                          type="submit"
                          disabled={savingConfig || publishingNotice}
                          className="inline-flex items-center justify-center gap-2 flex-1 py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {savingConfig && <Loader2 className="w-4 h-4 animate-spin" />}
                          {t('admin.saveReleaseBtn')}
                        </button>
                      </div>

                      {recentPublishedNotices.length > 0 && (
                        <div className="pt-3 border-t border-[#EFEFEC] dark:border-[#242421] space-y-1.5">
                          <p className="text-[11px] font-medium text-[#85847E]">
                            {t('admin.recentNoticesTitle')}
                          </p>
                          <div className="space-y-1">
                            {recentPublishedNotices.map((entry) => (
                              <div
                                key={entry.id}
                                className="flex items-center justify-between gap-2 text-[11px] py-1"
                              >
                                <div className="min-w-0 truncate">
                                  <span className="font-mono font-semibold text-[#141413] dark:text-[#F5F4F0]">
                                    {entry.targetLabel || '—'}
                                  </span>
                                  {entry.details && (
                                    <span className="text-[#6E6E68] dark:text-[#9A9A92] ml-1.5 font-mono">
                                      {entry.details}
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono text-[10px] text-[#85847E] shrink-0">
                                  {formatShortDate(entry.createdAt, isVi)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </form>

                    {/* Version Lock by Version Group */}
                    <section className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 sm:p-6 space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                            {t('admin.versionLockTitle')}
                          </h2>
                          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                            {t('admin.versionLockDesc')}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 mt-0.5">
                          <button
                            type="button"
                            onClick={() => setShowAddBuildForm((prev) => !prev)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB] dark:hover:border-[#60A5FA] text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            {t('admin.addBuildBtn')}
                          </button>
                          <button
                            type="button"
                            disabled={syncingBuilds}
                            onClick={handleSyncBuildsFromGithub}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB] dark:hover:border-[#60A5FA] text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${syncingBuilds ? 'animate-spin' : ''}`} />
                            {syncingBuilds ? t('admin.syncingBuilds') : t('admin.syncBuildsBtn')}
                          </button>
                          <span className="font-mono tabular-nums text-[11px] font-medium text-[#6E6E68] dark:text-[#9A9A92] whitespace-nowrap">
                            {t('admin.versionLockSummary', {
                              locked: buildFilterCounts.locked,
                              total: buildFilterCounts.all,
                            })}
                          </span>
                        </div>
                      </div>

                      {showAddBuildForm && (
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#242421] bg-[#F7F7F5] dark:bg-[#0C0C0B]">
                          <input
                            type="text"
                            value={manualBuildCode}
                            onChange={(e) => {
                              const nextCode = e.target.value;
                              setManualBuildCode(nextCode);
                              const inferred = inferVersionFromBuildCode(nextCode);
                              if (inferred) {
                                setManualBuildVersion(inferred);
                              }
                            }}
                            placeholder={t('admin.addBuildCodePlaceholder')}
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#141413] font-mono text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:border-[#2563EB]"
                          />
                          <input
                            type="text"
                            value={manualBuildVersion}
                            onChange={(e) => setManualBuildVersion(e.target.value)}
                            placeholder={t('admin.addBuildVersionPlaceholder')}
                            className="sm:w-32 px-2.5 py-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#141413] font-mono text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:border-[#2563EB]"
                          />
                          <button
                            type="button"
                            disabled={addingManualBuild}
                            onClick={handleAddManualBuild}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            {addingManualBuild && <Loader2 className="w-3 h-3 animate-spin" />}
                            {t('admin.addBuildSaveBtn')}
                          </button>
                        </div>
                      )}

                      {activePublishedNotice.noticeId &&
                        lockedCodesSet.has(activePublishedNotice.noticeId.toLowerCase()) && (
                          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                            {t('admin.versionLockActiveWarn')}
                          </div>
                        )}

                      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F4F4F1] dark:bg-[#0C0C0B] border border-[#E4E4E0] dark:border-[#242421] shrink-0">
                          {(
                            [
                              { id: 'all', label: t('admin.versionLockFilterAll'), count: buildFilterCounts.all },
                              { id: 'locked', label: t('admin.versionLockFilterLocked'), count: buildFilterCounts.locked },
                              { id: 'unlocked', label: t('admin.versionLockFilterUnlocked'), count: buildFilterCounts.unlocked },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setBuildFilter(tab.id)}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                                buildFilter === tab.id
                                  ? 'bg-[#FFFFFF] dark:bg-[#1C1C1A] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                                  : 'text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0]'
                              }`}
                            >
                              {tab.label}
                              <span className="ml-1 opacity-70 font-mono">{tab.count}</span>
                            </button>
                          ))}
                        </div>

                        <div className="relative flex-1 min-w-0">
                          <Search className="w-3.5 h-3.5 text-[#85847E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={buildSearch}
                            onChange={(e) => setBuildSearch(e.target.value)}
                            placeholder={t('admin.versionLockSearchPlaceholder')}
                            className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-[#E4E4E0] dark:border-[#242421] bg-[#F7F7F5] dark:bg-[#0C0C0B] text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none focus:border-[#2563EB]/60"
                          />
                          {buildSearch && (
                            <button
                              type="button"
                              onClick={() => setBuildSearch('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
                              aria-label="Clear search"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="divide-y divide-[#E4E4E0] dark:divide-[#242421] rounded-xl border border-[#E4E4E0] dark:border-[#242421] bg-[#F7F7F5] dark:bg-[#0C0C0B] overflow-hidden">
                        {allKnownBuilds.length === 0 ? (
                          <p className="px-4 py-5 text-xs text-[#85847E] text-center">
                            {t('admin.versionLockEmpty')}
                          </p>
                        ) : versionLockGroups.length === 0 ? (
                          <p className="px-4 py-5 text-xs text-[#85847E] text-center">
                            {t('admin.versionLockNoMatch')}
                          </p>
                        ) : (
                          versionLockGroups.map((group, groupIndex) => {
                            const autoExpand =
                              Boolean(buildSearch.trim()) ||
                              buildFilter !== 'all' ||
                              group.hasActive ||
                              groupIndex === 0;
                            const isExpanded = expandedVersions[group.key] ?? autoExpand;
                            const allLockedInGroup = group.lockedCount === group.totalCount;
                            const groupBusy = bulkLockBusyVersion === group.key;

                            return (
                              <div key={group.key}>
                                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-[#EFEFEC]/70 dark:hover:bg-[#141413]/80 transition-colors">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedVersions((prev) => ({
                                        ...prev,
                                        [group.key]: !isExpanded,
                                      }))
                                    }
                                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="w-3.5 h-3.5 text-[#85847E] shrink-0" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5 text-[#85847E] shrink-0" />
                                    )}
                                    <span className="font-mono text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                                      {group.label}
                                    </span>
                                    <span className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] font-mono tabular-nums whitespace-nowrap shrink-0">
                                      {group.hasActive && (
                                        <>
                                          <span className="text-[#2563EB] dark:text-[#60A5FA] font-medium">
                                            {t('admin.versionCurrentBadge')}
                                          </span>
                                          <span className="mx-1.5 opacity-45">·</span>
                                        </>
                                      )}
                                      <span
                                        className={
                                          allLockedInGroup
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : group.lockedCount > 0
                                              ? 'text-amber-700 dark:text-amber-400'
                                              : ''
                                        }
                                      >
                                        {t('admin.versionLockGroupCount', {
                                          locked: group.lockedCount,
                                          total: group.totalCount,
                                        })}
                                      </span>
                                    </span>
                                  </button>

                                  {!group.isLegacy && group.totalCount > 1 && (
                                    <button
                                      type="button"
                                      disabled={groupBusy || Boolean(togglingBuildCode)}
                                      onClick={() =>
                                        handleToggleVersionGroupLock(
                                          group.key,
                                          group.label,
                                          group.builds,
                                          !allLockedInGroup
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                                        allLockedInGroup
                                          ? 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/12'
                                          : 'text-rose-700 dark:text-rose-300 hover:bg-rose-500/12'
                                      }`}
                                    >
                                      {groupBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                                      {allLockedInGroup
                                        ? t('admin.versionLockGroupUnlockAllBtn')
                                        : t('admin.versionLockGroupAllBtn')}
                                    </button>
                                  )}
                                </div>

                                {isExpanded && (
                                  <div className="divide-y divide-[#EFEFEC] dark:divide-[#1F1F1D] border-t border-[#EFEFEC] dark:border-[#1F1F1D] bg-[#FFFFFF]/55 dark:bg-[#090908]/60">
                                    {group.builds.map((row) => {
                                      const busy = togglingBuildCode === row.formatCode;
                                      return (
                                        <div
                                          key={row.formatCode}
                                          className="flex items-center justify-between gap-3 pl-9 pr-3.5 py-2 hover:bg-[#F4F4F1]/70 dark:hover:bg-[#141413]/70 transition-colors"
                                        >
                                          <div className="min-w-0 flex items-center gap-2">
                                            <span className="font-mono tabular-nums text-[11.5px] text-[#141413] dark:text-[#F5F4F0] truncate">
                                              {row.isLegacy
                                                ? t('admin.versionLockLegacyLabel')
                                                : row.formatCode}
                                            </span>
                                            <span className="text-[#85847E]/50 text-[10px]">·</span>
                                            <span
                                              className={`text-[10.5px] font-medium whitespace-nowrap shrink-0 ${
                                                row.isLocked
                                                  ? 'text-rose-600 dark:text-rose-400'
                                                  : row.isActive
                                                    ? 'text-[#2563EB] dark:text-[#60A5FA]'
                                                    : 'text-[#85847E]'
                                              }`}
                                            >
                                              {row.isLocked
                                                ? t('admin.versionLockedBadge')
                                                : row.isActive
                                                  ? t('admin.versionCurrentBadge')
                                                  : t('admin.versionLockUnlockedLabel')}
                                            </span>
                                          </div>

                                          <button
                                            type="button"
                                            disabled={busy || groupBusy}
                                            onClick={() =>
                                              handleToggleBuildLock(row.formatCode, !row.isLocked, row.version)
                                            }
                                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                                              row.isLocked
                                                ? 'border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/18 text-emerald-700 dark:text-emerald-300'
                                                : 'border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/18 text-rose-700 dark:text-rose-300'
                                            }`}
                                          >
                                            {busy ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : row.isLocked ? (
                                              <Unlock className="w-3 h-3" />
                                            ) : (
                                              <Lock className="w-3 h-3" />
                                            )}
                                            {row.isLocked
                                              ? t('admin.versionUnlockBtn')
                                              : t('admin.versionLockBtn')}
                                          </button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </section>
                  </div>

                  <div className="space-y-5">
                    {/* Close Chatly / Maintenance Lock */}
                    <section className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 sm:p-6 space-y-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                              config.maintenanceMode
                                ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                                : 'bg-[#F4F4F1] dark:bg-[#1C1C1A] text-[#6E6E68] dark:text-[#9A9A92]'
                            }`}
                          >
                            {config.maintenanceMode ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Unlock className="w-4 h-4" />
                            )}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h2 className="font-display text-base font-semibold">
                                {t('admin.closeChatlyTitle')}
                              </h2>
                              <span
                                className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold uppercase ${
                                  config.maintenanceMode
                                    ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                                    : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {config.maintenanceMode ? t('admin.statusClosed') : t('admin.statusOpen')}
                              </span>
                            </div>
                            <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                              {t('admin.closeChatlyDesc')}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                          {t('admin.closeChatlyMessageLabel')}
                        </label>
                        <textarea
                          rows={2}
                          maxLength={300}
                          value={config.maintenanceMessage}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, maintenanceMessage: e.target.value }))
                          }
                          placeholder={t('admin.maintenancePlaceholder')}
                          className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingConfig}
                          onClick={() => handleSaveCloseState(!config.maintenanceMode)}
                          className={`inline-flex items-center justify-center gap-2 flex-1 py-2.5 px-4 rounded-xl text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            config.maintenanceMode
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-rose-600 hover:bg-rose-700 text-white'
                          }`}
                        >
                          {savingConfig ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : config.maintenanceMode ? (
                            <Unlock className="w-4 h-4" />
                          ) : (
                            <Lock className="w-4 h-4" />
                          )}
                          <span>
                            {config.maintenanceMode
                              ? t('admin.reopenChatlyBtn')
                              : t('admin.closeChatlyBtn')}
                          </span>
                        </button>
                        {config.maintenanceMode && (
                          <button
                            type="button"
                            disabled={savingConfig}
                            onClick={() => handleSaveCloseState(true)}
                            className="px-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {t('admin.updateClosedNoticeBtn')}
                          </button>
                        )}
                      </div>
                    </section>

                    {/* System Broadcast */}
                    <section className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 sm:p-6 space-y-4">
                      <div className="flex items-start gap-2.5">
                        <Megaphone className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                        <div>
                          <h2 className="font-display text-base font-semibold">
                            {t('admin.sendBroadcast')}
                          </h2>
                          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                            {t('admin.broadcastDesc')}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B]">
                        {(
                          [
                            { id: 'all', label: t('admin.audienceActive') },
                            { id: 'online', label: t('admin.audienceOnline') },
                          ] as const
                        ).map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => setBroadcastAudience(a.id)}
                            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              broadcastAudience === a.id
                                ? 'bg-[#FFFFFF] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                                : 'text-[#6E6E68] dark:text-[#9A9A92]'
                            }`}
                          >
                            {a.label}
                          </button>
                        ))}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                          {t('admin.titleLabel')}
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={broadcastTitle}
                          onChange={(e) => setBroadcastTitle(e.target.value)}
                          placeholder={t('admin.titlePlaceholder')}
                          className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                          {t('admin.messageLabel')}
                        </label>
                        <textarea
                          rows={3}
                          maxLength={400}
                          value={broadcastContent}
                          onChange={(e) => setBroadcastContent(e.target.value)}
                          placeholder={t('admin.messagePlaceholder')}
                          className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-[#2563EB] dark:focus:border-[#60A5FA]"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={
                          !broadcastTitle.trim() ||
                          !broadcastContent.trim() ||
                          broadcastRecipients.length === 0
                        }
                        onClick={() => setShowBroadcastConfirm(true)}
                        className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] hover:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white dark:text-[#141413] dark:hover:text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-4 h-4" />
                        {t('admin.sendToUsers', { count: broadcastRecipients.length })}
                      </button>
                    </section>
                  </div>
                </div>
              )}

              {/* 5. STORAGE & LOGS */}
              {section === 'system' && (
                <div className="space-y-4 animate-chatly-in">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EAEAE5] dark:bg-[#181816] w-fit">
                    <button
                      type="button"
                      onClick={() => setSystemSubTab('storage')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        systemSubTab === 'storage'
                          ? 'bg-[#FFFFFF] dark:bg-[#262622] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                          : 'text-[#6E6E68] dark:text-[#9A9A92]'
                      }`}
                    >
                      <Database className="w-3.5 h-3.5" />
                      {t('admin.subTabStorage')} ({files.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSystemSubTab('logs')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        systemSubTab === 'logs'
                          ? 'bg-[#FFFFFF] dark:bg-[#262622] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                          : 'text-[#6E6E68] dark:text-[#9A9A92]'
                      }`}
                    >
                      <History className="w-3.5 h-3.5" />
                      {t('admin.subTabLogs')} ({logs.length})
                    </button>
                  </div>

                  {systemSubTab === 'storage' ? (
                    <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                            {t('admin.totalUsage')}
                          </p>
                          <div className="flex flex-wrap items-baseline gap-2.5">
                            <p className="font-display text-xl font-semibold tabular-nums">
                              {formatFileSize(usedStorageBytes)}
                            </p>
                            <span className="text-xs font-mono text-[#6E6E68] dark:text-[#9A9A92] tabular-nums">
                              / {formatFileSize(totalQuotaBytes)}
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold tabular-nums ${
                                storagePercent >= 90
                                  ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                                  : storagePercent >= 75
                                    ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                                    : 'bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                              }`}
                            >
                              {storagePercentLabel} {isVi ? 'đã sử dụng' : 'used'}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B]">
                          {(['all', 'avatars', 'conversations', 'groups'] as const).map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setFileFolderFilter(f)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                                fileFolderFilter === f
                                  ? 'bg-[#FFFFFF] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0] shadow-xs'
                                  : 'text-[#6E6E68] dark:text-[#9A9A92]'
                              }`}
                            >
                              {f === 'all' ? t('admin.filterAll') : f}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <div className="h-2 w-full rounded-full bg-[#EFEFEC] dark:bg-[#242421] overflow-hidden">
                          <div
                            className={`h-full transition-all ${
                              storagePercent >= 90
                                ? 'bg-rose-500'
                                : storagePercent >= 75
                                  ? 'bg-amber-500'
                                  : 'bg-[#2563EB] dark:bg-[#60A5FA]'
                            }`}
                            style={{ width: usedStorageBytes > 0 ? `${Math.max(1, storagePercent)}%` : '0%' }}
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="rounded-xl border border-[#ECECE7] dark:border-[#242421] bg-[#F8F8F5] dark:bg-[#10100F] px-3.5 py-2.5">
                            <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                              {isVi ? 'Tổng dung lượng' : 'Total capacity'}
                            </p>
                            <p className="font-display text-sm font-semibold tabular-nums mt-0.5">
                              {formatFileSize(totalQuotaBytes)}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#ECECE7] dark:border-[#242421] bg-[#F8F8F5] dark:bg-[#10100F] px-3.5 py-2.5">
                            <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                              {isVi ? 'Dung lượng còn trống' : 'Available free'}
                            </p>
                            <p className="font-display text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                              {formatFileSize(freeStorageBytes)}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#ECECE7] dark:border-[#242421] bg-[#F8F8F5] dark:bg-[#10100F] px-3.5 py-2.5">
                            <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                              {isVi ? 'Tỉ lệ đã sử dụng' : 'Used percentage'}
                            </p>
                            <p className="font-display text-sm font-semibold tabular-nums mt-0.5">
                              {storagePercentLabel}{' '}
                              <span className="font-mono text-[11px] font-normal text-[#85847E]">
                                ({totalTrackedFiles} {t('admin.tabStorage').toLowerCase()})
                              </span>
                            </p>
                          </div>
                        </div>
                      </div>

                      {filteredFiles.length === 0 ? (
                        <p className="py-10 text-center text-sm text-[#85847E]">
                          {t('admin.noFiles')}
                        </p>
                      ) : (
                        <div className="divide-y divide-[#EFEFEC] dark:divide-[#232320]">
                          {filteredFiles.map((file) => (
                            <div
                              key={file.id}
                              className="py-3 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <FileText className="w-4 h-4 text-[#85847E] shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium truncate">{file.name}</p>
                                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] font-mono">
                                    {file.folder} · {formatFileSize(file.size)} · {formatShortDate(file.createdAt, isVi)}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setDeleteFileTarget(file)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                {t('admin.deleteBtn')}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-5 space-y-3">
                      <h2 className="font-display text-base font-semibold">{t('admin.auditLog')}</h2>
                      {logs.length === 0 ? (
                        <p className="py-10 text-center text-sm text-[#85847E]">
                          {t('admin.noLogs')}
                        </p>
                      ) : (
                        <div className="divide-y divide-[#EFEFEC] dark:divide-[#232320]">
                          {logs.map((entry) => (
                            <div
                              key={entry.id}
                              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className={`font-mono font-semibold ${getActionLabelColor(entry.action)}`}>
                                    {entry.action}
                                  </span>
                                  {entry.targetLabel && (
                                    <>
                                      <span aria-hidden="true" className="text-[#85847E]">·</span>
                                      <span className="font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                                        {entry.targetLabel}
                                      </span>
                                    </>
                                  )}
                                </div>
                                {entry.details && (
                                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] break-words">
                                    {entry.details}
                                  </p>
                                )}
                              </div>
                              <span className="font-mono text-[11px] text-[#85847E] shrink-0">
                                {formatShortDate(entry.createdAt, isVi)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Danger Zone: Delete all Chatly data */}
                  <section className="rounded-2xl border border-rose-500/35 bg-rose-500/[0.03] dark:bg-rose-950/15 p-5 sm:p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                          <AlertTriangle className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="font-display text-base font-semibold text-rose-700 dark:text-rose-300">
                            {isVi ? 'Xóa toàn bộ dữ liệu EChatly' : 'Delete all EChatly data'}
                          </h2>
                          <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1 leading-relaxed">
                            {isVi
                              ? 'Xóa sạch người dùng (Firebase Auth), Firestore (hồ sơ, tin nhắn, nhóm, bạn bè, file tải lên, log) và danh bạ email/username trên Cloudflare KV.'
                              : 'Permanently wipes Firebase Auth users, Firestore data (profiles, chats, groups, friends, uploaded files, logs), and the Cloudflare KV email/username directory.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setWipeConfirmText('');
                          setWipeError('');
                          setWipeProgress(null);
                          setWipePreserveConfig(true);
                          setWipeKeepCurrentAdmin(false);
                          setWipeModalOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <Trash2 className="w-4 h-4" />
                        {isVi ? 'Delete all EChatly data' : 'Delete all EChatly data'}
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* User Full Details Modal */}
      <UserDetailModal
        user={selectedUser}
        banInfo={selectedUser ? bannedMap[selectedUser.uid] : undefined}
        deletionInfo={selectedUser ? deletionsMap[selectedUser.uid] : undefined}
        conversations={conversations}
        usersMap={usersMap}
        busy={actionBusy}
        onClose={() => setSelectedUser(null)}
        onKick={(u) => {
          setKickTarget(u);
          setKickReason('');
        }}
        onBan={(u) => {
          setBanTarget(u);
          setBanReason('');
          setBanDuration('0');
        }}
        onUnban={handleUnban}
        onClearNote={handleClearNote}
        onDeleteAccount={(u) => {
          setSelectedUser(null);
          setDeleteUserTarget(u);
          setDeleteUserReason('');
        }}
        onCancelDeletion={handleCancelUserDeletion}
        onInspectConversation={openConversationAudit}
        onToggleUnlimitedNameChange={handleToggleUnlimitedNameChange}
      />

      {/* Kick User Modal */}
      {kickTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-5 sm:p-6 shadow-2xl space-y-4 animate-chatly-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold">
                    {t('admin.kickTitle', { username: kickTarget.username })}
                  </h2>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                    {t('admin.kickDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKickTarget(null)}
                  disabled={actionBusy}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-[#85847E] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                  {t('admin.kickReasonLabel')}
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={kickReason}
                  onChange={(e) => setKickReason(e.target.value)}
                  placeholder={t('admin.kickReasonPlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setKickTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={handleConfirmKick}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {t('admin.kickConfirmBtn')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Ban User Modal */}
      {banTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-5 sm:p-6 shadow-2xl space-y-4 animate-chatly-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold">BAN @{banTarget.username}</h2>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5">
                    {t('admin.banModalDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBanTarget(null)}
                  disabled={actionBusy}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-[#85847E] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                    {t('admin.banDurationLabel')}
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {banDuration.trim() === '' || Number.parseFloat(banDuration) === 0
                      ? t('admin.permLabel')
                      : Number.isFinite(Number.parseFloat(banDuration)) &&
                          Number.parseFloat(banDuration) > 0
                        ? `${Math.round(Number.parseFloat(banDuration))}s (${formatBanSecondsLabel(Number.parseFloat(banDuration))})`
                        : t('admin.invalidLabel')}
                  </span>
                </div>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={banDuration}
                  onChange={(e) => setBanDuration(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:border-rose-500"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: 'PERM (0)', value: '0' },
                    { label: '30s', value: '30' },
                    { label: '60s', value: '60' },
                    { label: '10m', value: '600' },
                    { label: '1h', value: '3600' },
                    { label: '24h', value: '86400' },
                    { label: '7d', value: '604800' },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setBanDuration(preset.value)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border cursor-pointer transition-colors ${
                        banDuration === preset.value
                          ? 'border-rose-500 bg-rose-500/12 text-rose-600 dark:text-rose-400'
                          : 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#F4F4F1] dark:hover:bg-[#232320]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#85847E]">{t('admin.banHint')}</p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
                  {t('admin.banReasonLabel')}
                </label>
                <textarea
                  rows={3}
                  maxLength={300}
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  placeholder={t('admin.banReasonPlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setBanTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={handleConfirmBan}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {t('admin.confirmBan')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Delete User Account Modal (24h Grace + Custom Message) */}
      {deleteUserTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-5 sm:p-6 shadow-2xl space-y-4 animate-chatly-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold">
                    {t('admin.deleteAccountTitle', { username: deleteUserTarget.username })}
                  </h2>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1 leading-relaxed">
                    {t('admin.deleteAccountDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteUserTarget(null)}
                  disabled={actionBusy}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-[#85847E] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] mb-1">
                  {t('admin.deleteMessageLabel')}
                </label>
                <textarea
                  rows={3}
                  maxLength={400}
                  value={deleteUserReason}
                  onChange={(e) => setDeleteUserReason(e.target.value)}
                  placeholder={t('admin.deleteMessagePlaceholder')}
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2 text-sm focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setDeleteUserTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={handleConfirmDeleteUser}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {t('admin.confirmDeleteAccount')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Conversation / Group Modal */}
      <ConfirmModal
        open={Boolean(deleteConvTarget)}
        title={
          deleteConvTarget?.type === 'group'
            ? t('admin.deleteGroupTitle')
            : t('admin.deleteConvTitle')
        }
        description={
          deleteConvTarget?.type === 'group'
            ? t('admin.deleteGroupDesc', {
                name: deleteConvTarget?.groupName || deleteConvTarget?.id || '',
              })
            : t('admin.deleteConvDesc', {
                name: deleteConvTarget?.groupName || deleteConvTarget?.id || '',
              })
        }
        confirmLabel={
          deleteConvTarget?.type === 'group'
            ? t('admin.deleteGroupBtn')
            : t('admin.deleteBtn')
        }
        danger
        loading={actionBusy}
        onConfirm={handleDeleteConversation}
        onCancel={() => setDeleteConvTarget(null)}
      />

      {/* Delete File Modal */}
      <ConfirmModal
        open={Boolean(deleteFileTarget)}
        title={t('admin.deleteFileTitle')}
        description={t('admin.deleteFileDesc', {
          name: deleteFileTarget?.name || '',
          size: formatFileSize(deleteFileTarget?.size || 0),
        })}
        confirmLabel={t('admin.deleteFileBtn')}
        danger
        loading={actionBusy}
        onConfirm={handleDeleteFile}
        onCancel={() => setDeleteFileTarget(null)}
      />

      {/* Confirm Broadcast Modal */}
      <ConfirmModal
        open={showBroadcastConfirm}
        title={t('admin.broadcastConfirmTitle')}
        description={t('admin.broadcastConfirmDesc', {
          title: broadcastTitle,
          count: broadcastRecipients.length,
          audience:
            broadcastAudience === 'online'
              ? t('admin.audienceOnline')
              : t('admin.audienceActive'),
        })}
        confirmLabel={t('admin.broadcastSendBtn')}
        loading={sendingBroadcast}
        onConfirm={handleSendBroadcast}
        onCancel={() => setShowBroadcastConfirm(false)}
      />

      {/* Delete Report Modal */}
      <ConfirmModal
        open={Boolean(deleteReportTarget)}
        title={t('admin.reportDeleteTitle')}
        description={t('admin.reportDeleteDesc', {
          username: deleteReportTarget?.reportedUsername || '',
        })}
        confirmLabel={t('admin.reportDelete')}
        danger
        loading={actionBusy}
        onConfirm={handleConfirmDeleteReport}
        onCancel={() => setDeleteReportTarget(null)}
      />

      {/* Preview Update Announcement Modal */}
      <UpdatePromptModal
        open={showUpdatePreview}
        isPreview
        latestVersion={config.latestDesktopVersion?.trim() || '26.12.1'}
        currentVersion="26.12.0"
        latestBuild={config.updateNoticeId?.trim() || ''}
        currentBuild={detectedBuildCode}
        title={config.updateTitle}
        notes={config.updateNotes}
        downloadUrl={config.desktopDownloadUrl}
        onClose={() => setShowUpdatePreview(false)}
        onRemindLater={() => setShowUpdatePreview(false)}
        onSkipVersion={() => setShowUpdatePreview(false)}
        onUpdateNow={() => setShowUpdatePreview(false)}
      />

      {/* Delete All Chatly Data Confirmation Modal */}
      {wipeModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[140] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-rose-500/35 bg-[#FFFFFF] dark:bg-[#181816] p-5 sm:p-6 shadow-2xl space-y-4 animate-chatly-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-rose-700 dark:text-rose-300">
                      {isVi ? 'Delete all EChatly data' : 'Delete all EChatly data'}
                    </h2>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 leading-relaxed">
                      {isVi
                        ? 'Hành động này không thể hoàn tác. Mọi tài khoản, tin nhắn, nhóm, bạn bè và danh bạ trên KV sẽ bị xóa vĩnh viễn.'
                        : 'This action cannot be undone. All accounts, messages, groups, friends, and KV directory entries will be permanently deleted.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={wipeRunning}
                  onClick={() => setWipeModalOpen(false)}
                  aria-label={t('common.close')}
                  className="p-1.5 rounded-lg text-[#85847E] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-3.5 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={wipePreserveConfig}
                    disabled={wipeRunning}
                    onChange={(e) => setWipePreserveConfig(e.target.checked)}
                    className="mt-0.5 accent-[#2563EB]"
                  />
                  <span className="text-[#141413] dark:text-[#F5F4F0] leading-relaxed">
                    {isVi ? (
                      <>
                        Giữ lại <strong>adminConfig</strong> &amp; <strong>desktopBuilds</strong>{' '}
                        (cấu hình app, version lock và lịch sử build CHLY-)
                      </>
                    ) : (
                      <>
                        Preserve <strong>adminConfig</strong> &amp; <strong>desktopBuilds</strong>{' '}
                        (app settings, version locks, and CHLY- build history)
                      </>
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={wipeKeepCurrentAdmin}
                    disabled={wipeRunning}
                    onChange={(e) => setWipeKeepCurrentAdmin(e.target.checked)}
                    className="mt-0.5 accent-[#2563EB]"
                  />
                  <span className="text-[#141413] dark:text-[#F5F4F0] leading-relaxed">
                    {isVi ? (
                      <>
                        Giữ lại tài khoản admin hiện tại (<strong>@{ADMIN_USERNAME}</strong>). Bỏ
                        tích để xóa sạch hoàn toàn kể cả bạn (sau đó đăng ký lại @elecgic sẽ tự làm
                        admin).
                      </>
                    ) : (
                      <>
                        Keep my current admin account (<strong>@{ADMIN_USERNAME}</strong>). Leave
                        unchecked to delete everything including your account (re-registering
                        @elecgic restores admin).
                      </>
                    )}
                  </span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC]">
                  {isVi ? (
                    <>
                      Nhập chính xác{' '}
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        DELETE ALL CHATLY DATA
                      </span>{' '}
                      để xác nhận:
                    </>
                  ) : (
                    <>
                      Type{' '}
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        DELETE ALL CHATLY DATA
                      </span>{' '}
                      to confirm:
                    </>
                  )}
                </label>
                <input
                  type="text"
                  value={wipeConfirmText}
                  disabled={wipeRunning}
                  onChange={(e) => setWipeConfirmText(e.target.value)}
                  placeholder="DELETE ALL CHATLY DATA"
                  autoComplete="off"
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-rose-500 disabled:opacity-50"
                />
              </div>

              {wipeProgress && (
                <div className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-3 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600 dark:text-rose-400" />
                    <span>
                      {wipeProgress.phase === 'firestore'
                        ? isVi
                          ? `Đang xóa Firestore (${Math.min(wipeProgress.groupIndex + 1, wipeProgress.totalGroups)}/${wipeProgress.totalGroups})...`
                          : `Deleting Firestore (${Math.min(wipeProgress.groupIndex + 1, wipeProgress.totalGroups)}/${wipeProgress.totalGroups})...`
                        : wipeProgress.phase === 'kv'
                          ? isVi
                            ? 'Đang xóa danh bạ Cloudflare KV...'
                            : 'Deleting Cloudflare KV directory...'
                          : isVi
                            ? 'Đang xóa tài khoản Firebase Auth...'
                            : 'Deleting Firebase Auth accounts...'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                    Firestore: {wipeProgress.firestoreDeleted} · KV: {wipeProgress.kvDeleted} ·
                    Auth: {wipeProgress.authDeleted}
                  </p>
                </div>
              )}

              {wipeError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 break-words">
                  {wipeError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={wipeRunning}
                  onClick={() => setWipeModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={wipeRunning || wipeConfirmText.trim() !== 'DELETE ALL CHATLY DATA'}
                  onClick={async () => {
                    setWipeError('');
                    setWipeRunning(true);
                    try {
                      const result = await wipeAllChatlyDataAdmin({
                        confirmText: wipeConfirmText.trim(),
                        preserveConfigAndBuilds: wipePreserveConfig,
                        keepCurrentAdmin: wipeKeepCurrentAdmin,
                        onProgress: setWipeProgress,
                      });
                      setWipeModalOpen(false);
                      showToast(
                        isVi ? 'Đã xóa sạch dữ liệu EChatly' : 'All EChatly data deleted',
                        'success',
                        `Firestore: ${result.firestoreDeleted} · KV: ${result.kvDeleted} · Auth: ${result.authDeleted}`
                      );
                      if (result.keptCurrentAdmin) {
                        await loadAll(true);
                      } else {
                        await logoutCurrentUser().catch(() => {});
                        navigate('/register', { replace: true });
                      }
                    } catch (err: unknown) {
                      setWipeError(
                        (err as Error)?.message ||
                          (isVi ? 'Không thể xóa dữ liệu.' : 'Failed to delete EChatly data.')
                      );
                    } finally {
                      setWipeRunning(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {wipeRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  {wipeRunning
                    ? isVi
                      ? 'Đang xóa...'
                      : 'Deleting...'
                    : isVi
                      ? 'Xóa vĩnh viễn tất cả'
                      : 'Delete everything'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default AdminPage;
