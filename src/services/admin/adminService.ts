import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  deleteField,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase/config';
import {
  HISTORICAL_DESKTOP_BUILDS,
  inferVersionFromBuildCode,
} from '../../constants/desktopBuildsArchive';
import type {
  AdminAppConfig,
  AdminAuditLog,
  BannedUserRecord,
  ChatMessage,
  Conversation,
  ConversationMember,
  DesktopBuildRecord,
  DeviceSessionRecord,
  KickedUserRecord,
  UploadedFileRecord,
  UserPrivateInfo,
  UserPublicProfile,
} from '../../types/chatly';

export const ADMIN_USERNAME = 'elecgic';
export const LEGACY_NO_CODE_LOCK_KEY = '__LEGACY_NO_CODE__';

export function toBuildDocId(formatCode: string): string {
  return formatCode
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
}

export interface AdminOverviewStats {
  totalUsers: number;
  onlineUsers: number;
  totalConversations: number;
  totalGroups: number;
  totalCalls: number;
  totalBanned: number;
  totalFiles: number;
  totalStorageBytes: number;
}

export async function verifyIsAdminUid(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'usernames', ADMIN_USERNAME));
    return snap.exists() && snap.data()?.uid === uid;
  } catch {
    return false;
  }
}

export function isBanActive(record?: BannedUserRecord | null): boolean {
  if (!record) return false;
  if (record.expiresAt && typeof record.expiresAt.toMillis === 'function') {
    return record.expiresAt.toMillis() > Date.now();
  }
  return true;
}

function isViLocale(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('chatly_language') === 'vi';
  } catch {
    return false;
  }
}

export function formatBanSecondsLabel(seconds: number): string {
  const isVi = isViLocale();
  const safe = Math.max(0, Math.round(seconds));
  if (safe === 0) return isVi ? 'VĨNH VIỄN' : 'PERM';
  if (safe < 60) return `${safe}s`;
  if (safe < 3600) {
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return isVi
      ? s > 0 ? `${m}p ${s}s` : `${m}p`
      : s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  if (safe < 86400) {
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    if (s > 0 && h < 2) return isVi ? `${h}g ${m}p ${s}s` : `${h}h ${m}m ${s}s`;
    return isVi
      ? m > 0 ? `${h}g ${m}p` : `${h}g`
      : m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  const d = Math.floor(safe / 86400);
  const h = Math.floor((safe % 86400) / 3600);
  return isVi
    ? h > 0 ? `${d}n ${h}g` : `${d}n`
    : h > 0 ? `${d}d ${h}h` : `${d}d`;
}

export function formatBanDurationRemaining(record?: BannedUserRecord | null): string {
  if (!record) return '';
  const isVi = isViLocale();
  if (!record.expiresAt || typeof record.expiresAt.toMillis !== 'function') {
    return isVi ? 'VĨNH VIỄN' : 'PERM';
  }
  const diffMs = record.expiresAt.toMillis() - Date.now();
  if (diffMs <= 0) return isVi ? 'Đã hết hạn' : 'Expired';
  const totalSeconds = Math.ceil(diffMs / 1000);
  return isVi
    ? `Còn ${formatBanSecondsLabel(totalSeconds)}`
    : `${formatBanSecondsLabel(totalSeconds)} left`;
}

export async function getBannedRecord(uid: string): Promise<BannedUserRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'bannedUsers', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as BannedUserRecord;
    if (!isBanActive(data)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function logAdminAction(params: {
  actorUid: string;
  action: string;
  targetId?: string;
  targetLabel?: string;
  details?: string;
}): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      actorUid: params.actorUid,
      action: params.action.slice(0, 60),
      createdAt: serverTimestamp(),
    };
    if (params.targetId) payload.targetId = params.targetId.slice(0, 128);
    if (params.targetLabel) payload.targetLabel = params.targetLabel.slice(0, 120);
    if (params.details) payload.details = params.details.slice(0, 400);
    await addDoc(collection(db, 'adminLogs'), payload);
  } catch (err) {
    console.warn('Admin audit log write skipped:', err);
  }
}

export async function fetchAllUsersAdmin(maxUsers = 150): Promise<UserPublicProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(Math.min(maxUsers, 150)));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as UserPublicProfile)
      .sort((a, b) => {
        const at = a.createdAt?.toMillis?.() || 0;
        const bt = b.createdAt?.toMillis?.() || 0;
        return bt - at;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function fetchBannedUsersAdmin(): Promise<BannedUserRecord[]> {
  try {
    const q = query(collection(db, 'bannedUsers'), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as BannedUserRecord)
      .sort((a, b) => (b.bannedAt?.toMillis?.() || 0) - (a.bannedAt?.toMillis?.() || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'bannedUsers');
  }
}

export async function fetchConversationsAdmin(maxCount = 200): Promise<Conversation[]> {
  try {
    const q = query(collection(db, 'conversations'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) }))
      .filter(
        (c) =>
          !c.id.startsWith('mydoc_') &&
          !(c.directKey && c.directKey.startsWith('mydoc_'))
      )
      .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'conversations');
  }
}

export async function fetchUploadedFilesAdmin(maxCount = 200): Promise<UploadedFileRecord[]> {
  try {
    const q = query(collection(db, 'uploadedFiles'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<UploadedFileRecord, 'id'>) }))
      .sort((a, b) => (b.size || 0) - (a.size || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'uploadedFiles');
  }
}

export const SERVER_MEDIA_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB

export interface AdminStorageStats {
  quotaBytes: number;
  b2Configured: boolean;
  b2Bytes: number;
  b2FileCount: number;
  localBytes: number;
  localFileCount: number;
}

export async function fetchAdminStorageStats(): Promise<AdminStorageStats | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/admin/storage-stats', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as Partial<AdminStorageStats>;
    return {
      quotaBytes:
        typeof data.quotaBytes === 'number' && data.quotaBytes > 0
          ? data.quotaBytes
          : SERVER_MEDIA_QUOTA_BYTES,
      b2Configured: Boolean(data.b2Configured),
      b2Bytes: Math.max(0, Number(data.b2Bytes) || 0),
      b2FileCount: Math.max(0, Number(data.b2FileCount) || 0),
      localBytes: Math.max(0, Number(data.localBytes) || 0),
      localFileCount: Math.max(0, Number(data.localFileCount) || 0),
    };
  } catch {
    return null;
  }
}

export async function fetchAdminLogs(maxCount = 100): Promise<AdminAuditLog[]> {
  try {
    const q = query(
      collection(db, 'adminLogs'),
      orderBy('createdAt', 'desc'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminAuditLog, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'adminLogs');
  }
}

export async function fetchCallsCountAdmin(): Promise<number> {
  try {
    const agg = await getCountFromServer(collection(db, 'calls'));
    return agg.data().count;
  } catch {
    return 0;
  }
}

export type SaveAdminConfigInput = {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  minDesktopVersion: string;
  desktopDownloadUrl: string;
  latestDesktopVersion?: string;
  updateTitle?: string;
  updateNotes?: string;
  updateNoticeId?: string;
  lockedFormatCodes?: string[];
};

export function compareSemverVersions(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      });
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function subscribePublicAppConfig(
  callback: (config: AdminAppConfig | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'adminConfig', 'app'),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      callback({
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
        ...(snap.data() as Partial<AdminAppConfig>),
      });
    },
    () => {
      callback(null);
    }
  );
}

export async function fetchAdminConfig(): Promise<AdminAppConfig> {
  const fallback: AdminAppConfig = {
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
  };
  try {
    const snap = await getDoc(doc(db, 'adminConfig', 'app'));
    if (!snap.exists()) return fallback;
    return { ...fallback, ...(snap.data() as Partial<AdminAppConfig>) };
  } catch {
    return fallback;
  }
}

export async function fetchPublicDesktopDownloadUrl(): Promise<string> {
  try {
    const snap = await getDoc(doc(db, 'adminConfig', 'app'));
    if (!snap.exists()) return '';
    const raw = snap.data()?.desktopDownloadUrl;
    if (typeof raw !== 'string') return '';
    const clean = raw.trim();
    return /^https?:\/\//i.test(clean) ? clean : '';
  } catch {
    return '';
  }
}

export interface LatestDesktopReleaseInfo {
  source: 'github' | 'local';
  repo: string;
  tag: string;
  downloadUrl: string;
  version: string;
  buildCode: string;
  headline: string;
  notes: string;
}

export async function fetchLatestDesktopRelease(
  releaseUrl?: string,
  options?: { latestOnly?: boolean }
): Promise<LatestDesktopReleaseInfo> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Authentication required.');
  }
  const params = new URLSearchParams();
  if (releaseUrl?.trim()) params.set('url', releaseUrl.trim());
  if (options?.latestOnly) params.set('latest', '1');
  const qs = params.toString() ? `?${params.toString()}` : '';
  const resp = await fetch(`/api/desktop/latest-release${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error('Unable to fetch latest release metadata.');
  }
  return (await resp.json()) as LatestDesktopReleaseInfo;
}

export interface ReleasedDesktopBuildItem {
  formatCode: string;
  version: string;
  publishedAtMs: number;
}

export async function fetchDesktopReleaseHistory(): Promise<{
  repo: string;
  githubCount: number;
  builds: ReleasedDesktopBuildItem[];
}> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Authentication required.');
  }
  const resp = await fetch('/api/desktop/release-history', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error('Unable to fetch release history.');
  }
  return (await resp.json()) as {
    repo: string;
    githubCount: number;
    builds: ReleasedDesktopBuildItem[];
  };
}

export async function syncDesktopBuildsFromGithubAdmin(
  actorUid: string,
  existingBuilds: DesktopBuildRecord[] = []
): Promise<{ syncedCount: number; githubCount: number; builds: ReleasedDesktopBuildItem[] }> {
  let historyRepo = 'elecgic-1/CHATLY';
  let githubCount = 0;
  let remoteBuilds: ReleasedDesktopBuildItem[] = [];
  try {
    const history = await fetchDesktopReleaseHistory();
    historyRepo = history.repo;
    githubCount = history.githubCount;
    remoteBuilds = history.builds;
  } catch {
    // Fall back to bundled historical archive if GitHub API / endpoint is unreachable
  }

  const merged = new Map<string, ReleasedDesktopBuildItem>();
  const registerItem = (rawCode: string, rawVersion: string, publishedAtMs = 0) => {
    const cleanCode = sanitizeNoticeParam(rawCode);
    if (!cleanCode) return;
    const key = cleanCode.toLowerCase();
    const cleanVer = (rawVersion || inferVersionFromBuildCode(cleanCode))
      .trim()
      .replace(/^v/i, '')
      .slice(0, 32);
    if (!cleanVer) return;
    const prev = merged.get(key);
    if (prev) {
      if (!prev.version && cleanVer) prev.version = cleanVer;
      if (publishedAtMs > 0 && (prev.publishedAtMs === 0 || publishedAtMs < prev.publishedAtMs)) {
        prev.publishedAtMs = publishedAtMs;
      }
      return;
    }
    merged.set(key, {
      formatCode: cleanCode,
      version: cleanVer,
      publishedAtMs,
    });
  };

  for (const item of remoteBuilds) {
    registerItem(item.formatCode, item.version, item.publishedAtMs);
  }
  for (const hist of HISTORICAL_DESKTOP_BUILDS) {
    registerItem(hist.formatCode, hist.version, hist.publishedAtMs);
  }

  const existingMap = new Map<string, DesktopBuildRecord>();
  for (const b of existingBuilds) {
    if (b.formatCode?.trim()) {
      existingMap.set(b.formatCode.trim().toLowerCase(), b);
    }
  }

  const allItems = Array.from(merged.values());
  const toWrite = allItems.filter((item) => {
    const prev = existingMap.get(item.formatCode.toLowerCase());
    if (!prev) return true;
    const prevVer = (prev.version || '').trim().replace(/^v/i, '');
    return !prevVer;
  });

  if (toWrite.length > 0) {
    const chunkSize = 400;
    for (let i = 0; i < toWrite.length; i += chunkSize) {
      const slice = toWrite.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        const docId = toBuildDocId(item.formatCode);
        if (!docId) continue;
        const prev = existingMap.get(item.formatCode.toLowerCase());
        const createdAtVal =
          prev?.createdAt ||
          (item.publishedAtMs > 0 ? Timestamp.fromMillis(item.publishedAtMs) : serverTimestamp());
        batch.set(doc(db, 'desktopBuilds', docId), {
          formatCode: item.formatCode,
          version: item.version,
          createdBy: actorUid,
          createdAt: createdAtVal,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit().catch((err) => {
        console.warn('Desktop build batch sync skipped:', err);
      });
    }
  }

  return {
    syncedCount: toWrite.length || allItems.length,
    githubCount: githubCount || historyRepo.length ? githubCount : 0,
    builds: allItems,
  };
}

export function sanitizeNoticeParam(raw: string | undefined, _fallbackVersion?: string): string {
  return (raw ?? '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 64);
}

export function generateFormatCodeForVersion(
  version: string,
  existingCodes?: Iterable<string>
): string {
  const clean = version.trim().replace(/^v/i, '');
  const match = clean.match(/^(\d{2})\.(\d{1,2})\.\d+$/);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: '2-digit',
    month: '2-digit',
  }).formatToParts(new Date());
  const nowYy = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear()).slice(-2);
  const nowMm = parts.find((p) => p.type === 'month')?.value || String(new Date().getMonth() + 1).padStart(2, '0');
  const yy = match ? match[1] : nowYy;
  const mm = match ? String(Number(match[2])).padStart(2, '0') : nowMm;
  const prefix = `${yy}${mm}0`;

  const takenSuffixes = new Set<string>();
  const suffixRegex = new RegExp(`^${prefix}\\.(\\d{5})$`);
  if (existingCodes) {
    for (const raw of existingCodes) {
      const normalized = String(raw || '').trim();
      const found = normalized.match(suffixRegex);
      if (found?.[1]) takenSuffixes.add(found[1]);
    }
  }

  const buf = new Uint32Array(1);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    crypto.getRandomValues(buf);
    const rand = String(10000 + (buf[0] % 90000));
    if (!takenSuffixes.has(rand)) {
      return `${prefix}.${rand}`;
    }
  }

  for (let n = 10000; n < 100000; n += 1) {
    const rand = String(n);
    if (!takenSuffixes.has(rand)) {
      return `${prefix}.${rand}`;
    }
  }

  return `${prefix}.10000`;
}

export function createNextNoticeParam(
  version: string,
  currentParam?: string,
  existingCodes?: Iterable<string>
): string {
  const combined = new Set<string>();
  if (currentParam?.trim()) combined.add(currentParam.trim());
  if (existingCodes) {
    for (const c of existingCodes) {
      if (c?.trim()) combined.add(c.trim());
    }
  }
  return generateFormatCodeForVersion(version, combined);
}

function sanitizeLockedCodes(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 64);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 100) break;
  }
  return out;
}

export async function upsertDesktopBuildAdmin(
  actorUid: string,
  version: string,
  formatCode: string
): Promise<void> {
  const cleanVer = version.trim().replace(/^v/i, '').slice(0, 32);
  const cleanCode = sanitizeNoticeParam(formatCode);
  if (!cleanVer || !cleanCode) return;
  const docId = toBuildDocId(cleanCode);
  if (!docId) return;
  const ref = doc(db, 'desktopBuilds', docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        version: cleanVer,
        formatCode: cleanCode,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        formatCode: cleanCode,
        version: cleanVer,
        createdBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Desktop build history upsert skipped:', err);
  }
}

export async function fetchDesktopBuildsAdmin(maxCount = 200): Promise<DesktopBuildRecord[]> {
  try {
    const q = query(collection(db, 'desktopBuilds'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DesktopBuildRecord, 'id'>) }))
      .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
  } catch {
    return [];
  }
}

export async function saveAdminConfig(
  actorUid: string,
  config: SaveAdminConfigInput
): Promise<void> {
  const cleanUrl = config.desktopDownloadUrl.trim();
  if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Download URL must start with http:// or https://');
  }
  const cleanLatestVersion = (config.latestDesktopVersion ?? '').trim().replace(/^v/i, '').slice(0, 32);
  const cleanUpdateTitle = (config.updateTitle ?? '').trim().slice(0, 120);
  const cleanUpdateNotes = (config.updateNotes ?? '').trim().slice(0, 1000);
  const cleanNoticeId = sanitizeNoticeParam(config.updateNoticeId);
  const lockedFormatCodes = sanitizeLockedCodes(config.lockedFormatCodes);
  try {
    await setDoc(doc(db, 'adminConfig', 'app'), {
      maintenanceMode: Boolean(config.maintenanceMode),
      maintenanceMessage: config.maintenanceMessage.trim().slice(0, 300),
      minDesktopVersion: (config.minDesktopVersion.trim() || '1.0.0').slice(0, 32),
      desktopDownloadUrl: cleanUrl.slice(0, 500),
      latestDesktopVersion: cleanLatestVersion,
      updateTitle: cleanUpdateTitle,
      updateNotes: cleanUpdateNotes,
      updateNoticeId: cleanNoticeId,
      lockedFormatCodes,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    if (cleanLatestVersion && cleanNoticeId) {
      await upsertDesktopBuildAdmin(actorUid, cleanLatestVersion, cleanNoticeId);
    }
    await logAdminAction({
      actorUid,
      action: 'update_config',
      targetId: 'app',
      targetLabel: 'System Config',
      details: `maintenance=${config.maintenanceMode}, desktopMin=${config.minDesktopVersion || '1.0.0'}, latest=${cleanLatestVersion || 'none'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminConfig/app');
  }
}

export async function publishDesktopUpdateNotice(
  actorUid: string,
  config: SaveAdminConfigInput
): Promise<{ version: string; noticeId: string }> {
  const cleanVersion = (config.latestDesktopVersion ?? '').trim().replace(/^v/i, '').slice(0, 32);
  if (!cleanVersion) {
    throw new Error('VERSION_REQUIRED');
  }
  const noticeId = sanitizeNoticeParam(config.updateNoticeId);
  if (!noticeId) {
    throw new Error('FORMAT_CODE_REQUIRED');
  }
  const cleanUrl = config.desktopDownloadUrl.trim();
  if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Download URL must start with http:// or https://');
  }
  const cleanUpdateTitle = (config.updateTitle ?? '').trim().slice(0, 120);
  const cleanUpdateNotes = (config.updateNotes ?? '').trim().slice(0, 1000);
  const lockedFormatCodes = sanitizeLockedCodes(config.lockedFormatCodes);

  try {
    await setDoc(doc(db, 'adminConfig', 'app'), {
      maintenanceMode: Boolean(config.maintenanceMode),
      maintenanceMessage: config.maintenanceMessage.trim().slice(0, 300),
      minDesktopVersion: (config.minDesktopVersion.trim() || '1.0.0').slice(0, 32),
      desktopDownloadUrl: cleanUrl.slice(0, 500),
      latestDesktopVersion: cleanVersion,
      updateTitle: cleanUpdateTitle,
      updateNotes: cleanUpdateNotes,
      updateNoticeId: noticeId,
      lockedFormatCodes,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    await upsertDesktopBuildAdmin(actorUid, cleanVersion, noticeId);
    await logAdminAction({
      actorUid,
      action: 'publish_update_notice',
      targetId: 'app',
      targetLabel: `v${cleanVersion}`,
      details: `code=${noticeId}${cleanUpdateTitle ? ` · ${cleanUpdateTitle}` : ''}`,
    });
    return { version: cleanVersion, noticeId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminConfig/app');
  }
}

export async function clearDesktopUpdateNotice(
  actorUid: string,
  config: SaveAdminConfigInput
): Promise<void> {
  const cleanUrl = config.desktopDownloadUrl.trim();
  const lockedFormatCodes = sanitizeLockedCodes(config.lockedFormatCodes);
  try {
    await setDoc(doc(db, 'adminConfig', 'app'), {
      maintenanceMode: Boolean(config.maintenanceMode),
      maintenanceMessage: config.maintenanceMessage.trim().slice(0, 300),
      minDesktopVersion: (config.minDesktopVersion.trim() || '1.0.0').slice(0, 32),
      desktopDownloadUrl: (/^https?:\/\//i.test(cleanUrl) ? cleanUrl : '').slice(0, 500),
      latestDesktopVersion: '',
      updateTitle: '',
      updateNotes: '',
      updateNoticeId: '',
      lockedFormatCodes,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    await logAdminAction({
      actorUid,
      action: 'clear_update_notice',
      targetId: 'app',
      targetLabel: 'System Config',
      details: 'Cleared desktop update notice',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminConfig/app');
  }
}

export async function setBuildLockAdmin(
  actorUid: string,
  config: SaveAdminConfigInput,
  formatCode: string,
  locked: boolean,
  versionLabel?: string
): Promise<string[]> {
  const cleanTarget = formatCode.trim().slice(0, 64);
  if (!cleanTarget) return sanitizeLockedCodes(config.lockedFormatCodes);
  const current = sanitizeLockedCodes(config.lockedFormatCodes);
  const targetLower = cleanTarget.toLowerCase();
  const next = locked
    ? current.some((c) => c.toLowerCase() === targetLower)
      ? current
      : [...current, cleanTarget].slice(0, 100)
    : current.filter((c) => c.toLowerCase() !== targetLower);

  const cleanUrl = config.desktopDownloadUrl.trim();
  try {
    await setDoc(doc(db, 'adminConfig', 'app'), {
      maintenanceMode: Boolean(config.maintenanceMode),
      maintenanceMessage: config.maintenanceMessage.trim().slice(0, 300),
      minDesktopVersion: (config.minDesktopVersion.trim() || '1.0.0').slice(0, 32),
      desktopDownloadUrl: (/^https?:\/\//i.test(cleanUrl) ? cleanUrl : '').slice(0, 500),
      latestDesktopVersion: (config.latestDesktopVersion ?? '').trim().replace(/^v/i, '').slice(0, 32),
      updateTitle: (config.updateTitle ?? '').trim().slice(0, 120),
      updateNotes: (config.updateNotes ?? '').trim().slice(0, 1000),
      updateNoticeId: sanitizeNoticeParam(config.updateNoticeId),
      lockedFormatCodes: next,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    if (versionLabel && cleanTarget !== LEGACY_NO_CODE_LOCK_KEY) {
      await upsertDesktopBuildAdmin(actorUid, versionLabel, cleanTarget);
    }
    await logAdminAction({
      actorUid,
      action: locked ? 'lock_version' : 'unlock_version',
      targetId: toBuildDocId(cleanTarget) || 'build',
      targetLabel: versionLabel ? `v${versionLabel.replace(/^v/i, '')}` : cleanTarget,
      details: `code=${cleanTarget}, locked=${locked}`,
    });
    return next;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminConfig/app');
    return current;
  }
}

export async function setBuildLocksBatchAdmin(
  actorUid: string,
  config: SaveAdminConfigInput,
  targets: Array<{ formatCode: string; version?: string }>,
  locked: boolean
): Promise<string[]> {
  const current = sanitizeLockedCodes(config.lockedFormatCodes);
  const validTargets = targets
    .map((item) => ({
      formatCode: item.formatCode.trim().slice(0, 64),
      version: item.version?.trim().replace(/^v/i, '') || '',
    }))
    .filter((item) => Boolean(item.formatCode));

  if (validTargets.length === 0) return current;

  const targetLowers = new Set(validTargets.map((item) => item.formatCode.toLowerCase()));
  let next: string[];
  if (locked) {
    const existingLowers = new Set(current.map((c) => c.toLowerCase()));
    next = [...current];
    for (const item of validTargets) {
      const lower = item.formatCode.toLowerCase();
      if (!existingLowers.has(lower)) {
        next.push(item.formatCode);
        existingLowers.add(lower);
      }
    }
    next = next.slice(0, 100);
  } else {
    next = current.filter((c) => !targetLowers.has(c.toLowerCase()));
  }

  const cleanUrl = config.desktopDownloadUrl.trim();
  try {
    await setDoc(doc(db, 'adminConfig', 'app'), {
      maintenanceMode: Boolean(config.maintenanceMode),
      maintenanceMessage: config.maintenanceMessage.trim().slice(0, 300),
      minDesktopVersion: (config.minDesktopVersion.trim() || '1.0.0').slice(0, 32),
      desktopDownloadUrl: (/^https?:\/\//i.test(cleanUrl) ? cleanUrl : '').slice(0, 500),
      latestDesktopVersion: (config.latestDesktopVersion ?? '').trim().replace(/^v/i, '').slice(0, 32),
      updateTitle: (config.updateTitle ?? '').trim().slice(0, 120),
      updateNotes: (config.updateNotes ?? '').trim().slice(0, 1000),
      updateNoticeId: sanitizeNoticeParam(config.updateNoticeId),
      lockedFormatCodes: next,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    const firstVersion = validTargets.find((t) => t.version)?.version || '';
    await logAdminAction({
      actorUid,
      action: locked ? 'lock_version' : 'unlock_version',
      targetId: firstVersion ? `ver_${firstVersion.replace(/[^a-zA-Z0-9._-]/g, '_')}` : 'batch',
      targetLabel: firstVersion ? `v${firstVersion}` : `${validTargets.length} builds`,
      details: `batch=${validTargets.length}, locked=${locked}`,
    });
    return next;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminConfig/app');
    return current;
  }
}

export async function banUserAdmin(
  actorUid: string,
  target: UserPublicProfile,
  reason: string,
  durationSeconds = 0
): Promise<void> {
  const trimmedReason = reason.trim().slice(0, 300) || 'Banned by administrator.';
  const normalizedSeconds =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? Math.min(Math.round(durationSeconds), 315_360_000)
      : 0;
  const expiresAt =
    normalizedSeconds > 0
      ? Timestamp.fromMillis(Date.now() + normalizedSeconds * 1000)
      : null;
  const durationLabel = formatBanSecondsLabel(normalizedSeconds);

  try {
    await setDoc(doc(db, 'bannedUsers', target.uid), {
      uid: target.uid,
      username: target.username.slice(0, 24),
      displayName: target.displayName.slice(0, 60),
      reason: trimmedReason,
      bannedBy: actorUid,
      bannedAt: serverTimestamp(),
      durationSeconds: normalizedSeconds,
      expiresAt,
    });
    await logAdminAction({
      actorUid,
      action: 'ban_user',
      targetId: target.uid,
      targetLabel: `@${target.username}`,
      details: `[${durationLabel}] ${trimmedReason}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `bannedUsers/${target.uid}`);
  }
}

export async function unbanUserAdmin(
  actorUid: string,
  targetUid: string,
  targetLabel?: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'bannedUsers', targetUid));
    await logAdminAction({
      actorUid,
      action: 'unban_user',
      targetId: targetUid,
      targetLabel: targetLabel || targetUid,
      details: 'Account unbanned',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `bannedUsers/${targetUid}`);
  }
}

export async function cleanupExpiredBansAdmin(records: BannedUserRecord[]): Promise<void> {
  const expired = records.filter((r) => !isBanActive(r));
  if (expired.length === 0) return;
  await Promise.allSettled(
    expired.map((r) => deleteDoc(doc(db, 'bannedUsers', r.uid)))
  );
}

export async function kickUserAdmin(
  actorUid: string,
  target: UserPublicProfile,
  reason?: string
): Promise<number> {
  const trimmedReason = (reason ?? '').trim().slice(0, 300);
  let revokedCount = 0;
  try {
    // 1. Write kickedUsers marker FIRST so clients receive the exact reason before session revocation redirects them.
    const kickPayload: Record<string, unknown> = {
      uid: target.uid,
      username: target.username.slice(0, 24),
      displayName: target.displayName.slice(0, 60),
      kickedBy: actorUid,
      kickedAt: serverTimestamp(),
    };
    if (trimmedReason) kickPayload.reason = trimmedReason;
    await setDoc(doc(db, 'kickedUsers', target.uid), kickPayload);

    // 2. Mark all active device sessions as revoked (triggers immediate sign-out on clients).
    const sessionsSnap = await getDocs(collection(db, 'users', target.uid, 'sessions'));
    if (!sessionsSnap.empty) {
      const batch = writeBatch(db);
      sessionsSnap.docs.forEach((d) => {
        if (!d.data()?.revoked) {
          batch.update(d.ref, { revoked: true });
          revokedCount += 1;
        }
      });
      if (revokedCount > 0) {
        await batch.commit();
      }
    }

    await logAdminAction({
      actorUid,
      action: 'kick_user',
      targetId: target.uid,
      targetLabel: `@${target.username}`,
      details: trimmedReason
        ? `Kicked (${revokedCount} sessions revoked): ${trimmedReason}`
        : `Kicked (${revokedCount} sessions revoked)`,
    });
    return revokedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `kickedUsers/${target.uid}`);
  }
}

export function subscribeOwnBan(
  uid: string,
  callback: (record: BannedUserRecord | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'bannedUsers', uid),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      const data = snap.data() as BannedUserRecord;
      callback(isBanActive(data) ? data : null);
    },
    () => {}
  );
}

export function subscribeOwnKick(
  uid: string,
  callback: (record: KickedUserRecord | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'kickedUsers', uid),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      callback(snap.data() as KickedUserRecord);
    },
    () => {}
  );
}

export interface AdminUserDetail {
  privateInfo: UserPrivateInfo | null;
  sessions: DeviceSessionRecord[];
}

export async function fetchUserDetailAdmin(uid: string): Promise<AdminUserDetail> {
  const [privResult, sessResult] = await Promise.allSettled([
    getDoc(doc(db, 'users', uid, 'private', 'info')),
    getDocs(collection(db, 'users', uid, 'sessions')),
  ]);

  const privateInfo =
    privResult.status === 'fulfilled' && privResult.value.exists()
      ? (privResult.value.data() as UserPrivateInfo)
      : null;

  const sessions =
    sessResult.status === 'fulfilled'
      ? sessResult.value.docs
          .map((d) => d.data() as DeviceSessionRecord)
          .filter((s) => !s.revoked)
          .sort((a, b) => (b.lastActiveAt?.toMillis?.() || 0) - (a.lastActiveAt?.toMillis?.() || 0))
      : [];

  return { privateInfo, sessions };
}

export async function fetchConversationMessagesAdmin(
  conversationId: string,
  maxCount = 150
): Promise<ChatMessage[]> {
  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
      .reverse();
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `conversations/${conversationId}/messages`);
  }
}

export async function fetchConversationMembersAdmin(
  conversationId: string
): Promise<ConversationMember[]> {
  try {
    const snap = await getDocs(collection(db, 'conversations', conversationId, 'members'));
    return snap.docs.map((d) => d.data() as ConversationMember);
  } catch {
    return [];
  }
}

export async function clearUserNoteAndBioAdmin(
  actorUid: string,
  target: UserPublicProfile,
  clearBio: boolean
): Promise<void> {
  try {
    const patch: Record<string, unknown> = {
      statusNote: deleteField(),
      statusNoteAt: deleteField(),
      updatedAt: serverTimestamp(),
    };
    if (clearBio) {
      patch.bio = '';
    }
    await updateDoc(doc(db, 'users', target.uid), patch);
    await logAdminAction({
      actorUid,
      action: clearBio ? 'clear_note_bio' : 'clear_status_note',
      targetId: target.uid,
      targetLabel: `@${target.username}`,
      details: clearBio ? 'Cleared status note and bio' : 'Cleared 24h status note',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
  }
}

export async function setUserUnlimitedNameChangeAdmin(
  actorUid: string,
  target: UserPublicProfile,
  allow: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', target.uid), {
      allowUnlimitedNameChange: Boolean(allow),
      updatedAt: serverTimestamp(),
    });
    await logAdminAction({
      actorUid,
      action: allow ? 'grant_name_change_bypass' : 'revoke_name_change_bypass',
      targetId: target.uid,
      targetLabel: `@${target.username}`,
      details: allow
        ? 'Allowed unlimited username & display name changes'
        : 'Restored 7-day cooldown for username & display name changes',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
  }
}

export async function deleteConversationAdmin(
  actorUid: string,
  conv: Conversation
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'conversations', conv.id));
    await logAdminAction({
      actorUid,
      action: 'delete_conversation',
      targetId: conv.id,
      targetLabel: conv.groupName || `${conv.type} (${conv.participants.length} members)`,
      details: `Removed ${conv.type} conversation`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `conversations/${conv.id}`);
  }
}

export async function deleteUploadedFileAdmin(
  actorUid: string,
  file: UploadedFileRecord
): Promise<void> {
  try {
    const chunksSnap = await getDocs(collection(db, 'uploadedFiles', file.id, 'chunks'));
    const batch = writeBatch(db);
    chunksSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'uploadedFiles', file.id));
    await batch.commit();
    await logAdminAction({
      actorUid,
      action: 'delete_file',
      targetId: file.id,
      targetLabel: file.name,
      details: `Freed ${file.size} bytes (${file.chunkCount} chunks)`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `uploadedFiles/${file.id}`);
  }
}

export async function sendBroadcastNotificationAdmin(params: {
  actorUid: string;
  recipientUids: string[];
  title: string;
  content: string;
}): Promise<number> {
  const cleanTitle = params.title.trim().slice(0, 120);
  const cleanContent = params.content.trim().slice(0, 400);
  if (!cleanTitle || !cleanContent) {
    throw new Error('Title and message are required.');
  }
  const uniqueUids = Array.from(new Set(params.recipientUids.filter(Boolean)));
  if (uniqueUids.length === 0) return 0;

  try {
    // Firestore writeBatch limit is 500 operations; chunk safely at 400.
    const chunkSize = 400;
    for (let i = 0; i < uniqueUids.length; i += chunkSize) {
      const slice = uniqueUids.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const uid of slice) {
        const ref = doc(collection(db, 'notifications'));
        batch.set(ref, {
          userId: uid,
          senderId: params.actorUid,
          type: 'system',
          title: cleanTitle,
          content: cleanContent,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await logAdminAction({
      actorUid: params.actorUid,
      action: 'broadcast_notification',
      targetLabel: `${uniqueUids.length} users`,
      details: `${cleanTitle} — ${cleanContent}`,
    });
    return uniqueUids.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'notifications');
  }
}

export interface WipeAllDataProgress {
  phase: 'firestore' | 'kv' | 'finalize';
  firestoreDeleted: number;
  kvDeleted: number;
  authDeleted: number;
  groupIndex: number;
  totalGroups: number;
}

export interface WipeAllDataResult {
  firestoreDeleted: number;
  kvDeleted: number;
  authDeleted: number;
  keptCurrentAdmin: boolean;
}

export async function wipeAllChatlyDataAdmin(params: {
  confirmText: string;
  preserveConfigAndBuilds: boolean;
  keepCurrentAdmin: boolean;
  onProgress?: (progress: WipeAllDataProgress) => void;
}): Promise<WipeAllDataResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const idToken = await user.getIdToken(true);

  const callPhase = async (payload: Record<string, unknown>) => {
    const resp = await fetch('/api/admin/wipe-all-data', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        confirmText: params.confirmText,
        preserveConfigAndBuilds: params.preserveConfigAndBuilds,
        keepCurrentAdmin: params.keepCurrentAdmin,
        ...payload,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      hasMore?: boolean;
      nextGroupIndex?: number;
      totalGroups?: number;
      firestoreDeleted?: number;
      kvDeleted?: number;
      authDeleted?: number;
      message?: string;
    };
    if (!resp.ok || !data.ok) {
      throw new Error(data.message || `Wipe request failed (HTTP ${resp.status}).`);
    }
    return data;
  };

  let firestoreDeleted = 0;
  let kvDeleted = 0;
  let authDeleted = 0;
  let groupIndex = 0;
  let totalGroups = 25;

  // Phase 1: Firestore
  for (let pass = 0; pass < 60; pass += 1) {
    params.onProgress?.({
      phase: 'firestore',
      firestoreDeleted,
      kvDeleted,
      authDeleted,
      groupIndex,
      totalGroups,
    });
    const res = await callPhase({ phase: 'firestore', groupIndex });
    firestoreDeleted += Number(res.firestoreDeleted || 0);
    if (typeof res.nextGroupIndex === 'number') groupIndex = res.nextGroupIndex;
    if (typeof res.totalGroups === 'number') totalGroups = res.totalGroups;
    if (!res.hasMore) break;
  }

  // Phase 2: Cloudflare KV / server directory
  for (let pass = 0; pass < 60; pass += 1) {
    params.onProgress?.({
      phase: 'kv',
      firestoreDeleted,
      kvDeleted,
      authDeleted,
      groupIndex: totalGroups,
      totalGroups,
    });
    const res = await callPhase({ phase: 'kv' });
    kvDeleted += Number(res.kvDeleted || 0);
    if (!res.hasMore) break;
  }

  // Phase 3: Firebase Auth (+ caller's held-back docs & Auth user if not keeping current admin)
  for (let pass = 0; pass < 20; pass += 1) {
    params.onProgress?.({
      phase: 'finalize',
      firestoreDeleted,
      kvDeleted,
      authDeleted,
      groupIndex: totalGroups,
      totalGroups,
    });
    const res = await callPhase({ phase: 'finalize' });
    authDeleted += Number(res.authDeleted || 0);
    firestoreDeleted += Number(res.firestoreDeleted || 0);
    if (!res.hasMore) break;
  }

  return {
    firestoreDeleted,
    kvDeleted,
    authDeleted,
    keptCurrentAdmin: params.keepCurrentAdmin,
  };
}

export async function resolveUserByUsernameAdmin(
  rawUsername: string
): Promise<UserPublicProfile | null> {
  const cleanLower = rawUsername.trim().replace(/^@+/, '').toLowerCase();
  if (!cleanLower || !/^[a-z0-9_]{3,24}$/.test(cleanLower)) {
    return null;
  }
  try {
    const usernameSnap = await getDoc(doc(db, 'usernames', cleanLower));
    if (usernameSnap.exists()) {
      const uid = usernameSnap.data()?.uid;
      if (typeof uid === 'string' && uid) {
        const userSnap = await getDoc(doc(db, 'users', uid));
        if (userSnap.exists()) {
          return userSnap.data() as UserPublicProfile;
        }
      }
    }
    const q = query(
      collection(db, 'users'),
      where('usernameLowercase', '==', cleanLower),
      limit(1)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs[0].data() as UserPublicProfile;
    }
  } catch {
    return null;
  }
  return null;
}

export interface ReleaseSyncSummary {
  syncedBuildsCount: number;
  githubBuildsCount: number;
  latestRelease: LatestDesktopReleaseInfo;
  publishedUpdated: boolean;
}

export async function syncLatestReleaseFromGithubAdmin(
  actorUid: string
): Promise<ReleaseSyncSummary> {
  const [cfg, existingBuilds] = await Promise.all([
    fetchAdminConfig(),
    fetchDesktopBuildsAdmin(200),
  ]);

  const [buildsRes, latestRelease] = await Promise.all([
    syncDesktopBuildsFromGithubAdmin(actorUid, existingBuilds),
    fetchLatestDesktopRelease(cfg.desktopDownloadUrl, { latestOnly: true }),
  ]);

  let publishedUpdated = false;
  const nextVer = (latestRelease.version || '').trim().replace(/^v/i, '');
  const nextCode = sanitizeNoticeParam(latestRelease.buildCode);
  const nextUrl = (latestRelease.downloadUrl || cfg.desktopDownloadUrl || '').trim();

  if (latestRelease.source === 'github' && nextVer && nextCode) {
    await upsertDesktopBuildAdmin(actorUid, nextVer, nextCode);

    const prevVer = (cfg.latestDesktopVersion || '').trim().replace(/^v/i, '');
    const prevCode = sanitizeNoticeParam(cfg.updateNoticeId);
    const prevUrl = (cfg.desktopDownloadUrl || '').trim();
    const changed =
      nextVer !== prevVer ||
      nextCode.toLowerCase() !== prevCode.toLowerCase() ||
      (Boolean(nextUrl) && nextUrl !== prevUrl);

    if (changed && (!nextUrl || /^https?:\/\//i.test(nextUrl))) {
      await publishDesktopUpdateNotice(actorUid, {
        maintenanceMode: cfg.maintenanceMode,
        maintenanceMessage: cfg.maintenanceMessage,
        minDesktopVersion: cfg.minDesktopVersion,
        desktopDownloadUrl: nextUrl,
        latestDesktopVersion: nextVer,
        updateTitle: latestRelease.headline || cfg.updateTitle || '',
        updateNotes: latestRelease.notes || cfg.updateNotes || '',
        updateNoticeId: nextCode,
        lockedFormatCodes: cfg.lockedFormatCodes ?? [],
      });
      publishedUpdated = true;
    }
  }

  return {
    syncedBuildsCount: Math.max(buildsRes.syncedCount, buildsRes.builds.length),
    githubBuildsCount: buildsRes.githubCount,
    latestRelease,
    publishedUpdated,
  };
}
