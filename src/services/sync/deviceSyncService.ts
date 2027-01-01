import {
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { fetchIceServers } from '../calls/webrtcService';
import { getCurrentSessionId, getDeviceLabel } from '../users/userService';
import {
  getBlobFromLocalMedia,
  isLocalMediaCacheableUrl,
  saveBlobToLocalMedia,
} from '../storage/localMediaCache';
import type { ChatMessage, Conversation } from '../../types/chatly';

// ---------------------------------------------------------------------------
// Per-device trust & sync anchor state (stored in localStorage per uid+session)
// ---------------------------------------------------------------------------
export type DeviceSyncStatus = 'trusted' | 'pending_sync' | 'synced';

export interface DeviceSyncState {
  status: DeviceSyncStatus;
  anchorMs: number;
  syncedAtMs?: number;
  syncedFromLabel?: string;
  dismissedPrompt?: boolean;
}

export interface SyncSignalPayload {
  requestId: string;
  status: 'pending' | 'answered' | 'declined' | 'cancelled';
  targetSessionId: string;
  targetLabel: string;
  pairCode: string;
  offerSdp?: string;
  sourceSessionId?: string;
  sourceLabel?: string;
  answerSdp?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SyncProgress {
  phase: 'idle' | 'creating_offer' | 'waiting_approval' | 'connecting' | 'transferring' | 'done' | 'error' | 'declined' | 'cancelled';
  percent: number;
  messageCount: number;
  mediaCount: number;
  convCount: number;
  error?: string;
  pairCode?: string;
  sourceLabel?: string;
}

const SYNC_STATE_PREFIX = 'chatly_device_sync_state_';
const SYNC_DB_NAME = 'echatly_synced_messages_v1';
const SYNC_STORE_NAME = 'messages';
const MAX_TRANSFER_MEDIA_ITEM_BYTES = 2 * 1024 * 1024; // 2 MB per blob over P2P
const MAX_TRANSFER_MEDIA_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB total media per sync burst
const MAX_CONVS_TO_SYNC = 30;
const MAX_MSGS_PER_CONV_TO_SYNC = 150;
const ICE_GATHER_TIMEOUT_MS = 2800;
const REQUEST_TIMEOUT_MS = 120 * 1000;
const CHUNK_CHAR_SIZE = 14_000; // safe WebRTC DataChannel message size across mobile/PC

function getSyncStateStorageKey(uid: string, sessionId = getCurrentSessionId()): string {
  return `${SYNC_STATE_PREFIX}${uid}_${sessionId}`;
}

export function getStoredDeviceSyncState(uid: string): DeviceSyncState | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(getSyncStateStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceSyncState>;
    if (
      (parsed.status === 'trusted' ||
        parsed.status === 'pending_sync' ||
        parsed.status === 'synced') &&
      typeof parsed.anchorMs === 'number'
    ) {
      return {
        status: parsed.status,
        anchorMs: parsed.anchorMs,
        syncedAtMs: typeof parsed.syncedAtMs === 'number' ? parsed.syncedAtMs : undefined,
        syncedFromLabel: typeof parsed.syncedFromLabel === 'string' ? parsed.syncedFromLabel : undefined,
        dismissedPrompt: Boolean(parsed.dismissedPrompt),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveDeviceSyncState(uid: string, state: DeviceSyncState): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(getSyncStateStorageKey(uid), JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
  window.dispatchEvent(
    new CustomEvent('chatly:device-sync-state-change', { detail: { uid, state } })
  );
}

const NEW_SESSION_FLAG_PREFIX = 'chatly_new_session_flag_';
const LOGOUT_AT_PREFIX = 'chatly_device_logout_at_';
const EXISTING_SESSION_GRACE_MS = 2 * 60 * 1000; // 2 minutes

function getNewSessionFlagKey(uid: string, sessionId = getCurrentSessionId()): string {
  return `${NEW_SESSION_FLAG_PREFIX}${uid}_${sessionId}`;
}

function getLogoutAtStorageKey(uid: string, sessionId = getCurrentSessionId()): string {
  return `${LOGOUT_AT_PREFIX}${uid}_${sessionId}`;
}

export function markDeviceLoggedOut(uid: string, sessionId = getCurrentSessionId()): void {
  if (typeof window === 'undefined' || !uid || !sessionId) return;
  try {
    window.localStorage.setItem(getLogoutAtStorageKey(uid, sessionId), String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

export function getDeviceLogoutAtMs(uid: string, sessionId = getCurrentSessionId()): number {
  if (typeof window === 'undefined' || !uid || !sessionId) return 0;
  try {
    const raw = Number(window.localStorage.getItem(getLogoutAtStorageKey(uid, sessionId)));
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

export function clearDeviceLogoutMarker(uid: string, sessionId = getCurrentSessionId()): void {
  if (typeof window === 'undefined' || !uid || !sessionId) return;
  try {
    window.localStorage.removeItem(getLogoutAtStorageKey(uid, sessionId));
  } catch {
    // ignore storage errors
  }
}

/**
 * Called strictly when registerCurrentDeviceSession() creates a brand-new
 * Firestore session document (!snap.exists()). Prevents existing pre-logged-in
 * devices from ever being falsely treated as new logins.
 */
export function markSessionAsNewlyCreated(uid: string, sessionId = getCurrentSessionId()): void {
  if (typeof window === 'undefined' || !uid || !sessionId) return;
  try {
    window.localStorage.setItem(getNewSessionFlagKey(uid, sessionId), String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

function wasSessionMarkedNewlyCreated(uid: string, sessionId: string): boolean {
  if (typeof window === 'undefined' || !uid || !sessionId) return false;
  try {
    return Boolean(window.localStorage.getItem(getNewSessionFlagKey(uid, sessionId)));
  } catch {
    return false;
  }
}

function clearNewSessionFlag(uid: string, sessionId: string): void {
  if (typeof window === 'undefined' || !uid || !sessionId) return;
  try {
    window.localStorage.removeItem(getNewSessionFlagKey(uid, sessionId));
  } catch {
    // ignore storage errors
  }
}

/**
 * Determine whether this device should start as 'trusted' (existing/first/only device)
 * or 'pending_sync' (genuinely brand-new login joining an account with older active sessions).
 * Also auto-heals existing pre-logged-in devices that were falsely flagged as pending_sync
 * when the sync feature first rolled out.
 */
export async function resolveDeviceSyncState(uid: string): Promise<DeviceSyncState> {
  const currentSessionId = getCurrentSessionId();
  const existing = getStoredDeviceSyncState(uid);

  if (existing && (existing.status === 'trusted' || existing.status === 'synced')) {
    clearNewSessionFlag(uid, currentSessionId);
    return existing;
  }

  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'sessions'), limit(30)));
    const now = Date.now();
    const staleMs = 45 * 24 * 60 * 60 * 1000; // ignore ghost sessions inactive >45 days

    let myCreatedMs = 0;
    let mySessionExists = false;
    let otherActiveSessions = 0;
    let hasOlderOtherSession = false;

    for (const d of snap.docs) {
      const data = d.data() as {
        revoked?: boolean;
        createdAt?: Timestamp;
        lastActiveAt?: Timestamp;
      };
      if (d.id === currentSessionId) {
        mySessionExists = true;
        myCreatedMs = data.createdAt?.toMillis?.() || 0;
        continue;
      }
      if (data.revoked) continue;
      const lastMs = data.lastActiveAt?.toMillis?.() || 0;
      if (lastMs > 0 && now - lastMs > staleMs) continue;
      otherActiveSessions += 1;
    }

    if (mySessionExists && myCreatedMs > 0) {
      for (const d of snap.docs) {
        if (d.id === currentSessionId) continue;
        const data = d.data() as {
          revoked?: boolean;
          createdAt?: Timestamp;
          lastActiveAt?: Timestamp;
        };
        if (data.revoked) continue;
        const lastMs = data.lastActiveAt?.toMillis?.() || 0;
        if (lastMs > 0 && now - lastMs > staleMs) continue;
        const otherCreatedMs = data.createdAt?.toMillis?.() || 0;
        if (otherCreatedMs > 0 && otherCreatedMs < myCreatedMs) {
          hasOlderOtherSession = true;
          break;
        }
      }
    }

    const markedNew = wasSessionMarkedNewlyCreated(uid, currentSessionId);

    // Auto-heal: if this device was previously marked pending_sync, check if its
    // Firestore session actually existed BEFORE anchorMs (or isn't the newest session).
    if (existing && existing.status === 'pending_sync') {
      const existedBeforeAnchor =
        mySessionExists && myCreatedMs > 0 && myCreatedMs < existing.anchorMs - EXISTING_SESSION_GRACE_MS;
      const isNotBrandNewAndOldSession =
        !markedNew && mySessionExists && (!hasOlderOtherSession || existedBeforeAnchor);

      if (existedBeforeAnchor || isNotBrandNewAndOldSession || otherActiveSessions === 0) {
        clearNewSessionFlag(uid, currentSessionId);
        const healed: DeviceSyncState = { status: 'trusted', anchorMs: 0 };
        saveDeviceSyncState(uid, healed);
        return healed;
      }
      return existing;
    }

    // No stored sync state yet:
    // Only lock history when this is a GENUINELY newly created session AND another
    // older active session already exists. Pre-existing sessions are always trusted!
    const isFreshlyCreatedSession =
      markedNew ||
      !mySessionExists ||
      (myCreatedMs > 0 && now - myCreatedMs <= EXISTING_SESSION_GRACE_MS);

    const shouldRequireSync =
      otherActiveSessions > 0 &&
      isFreshlyCreatedSession &&
      (!mySessionExists || myCreatedMs === 0 || hasOlderOtherSession);

    const next: DeviceSyncState = shouldRequireSync
      ? { status: 'pending_sync', anchorMs: Date.now(), dismissedPrompt: false }
      : { status: 'trusted', anchorMs: 0 };

    if (!shouldRequireSync) {
      clearNewSessionFlag(uid, currentSessionId);
    }

    saveDeviceSyncState(uid, next);
    return next;
  } catch {
    // On network failure, preserve existing state if present; otherwise avoid locking out
    if (existing) return existing;
    const fallback: DeviceSyncState = { status: 'trusted', anchorMs: 0 };
    saveDeviceSyncState(uid, fallback);
    return fallback;
  }
}

export function skipHistorySyncAndStartFresh(uid: string): DeviceSyncState {
  const existing = getStoredDeviceSyncState(uid);
  const next: DeviceSyncState = {
    status: 'synced',
    anchorMs: existing?.anchorMs || Date.now(),
    syncedAtMs: Date.now(),
    dismissedPrompt: true,
  };
  saveDeviceSyncState(uid, next);
  return next;
}

export function markSyncPromptDismissed(uid: string): void {
  const existing = getStoredDeviceSyncState(uid);
  if (!existing) return;
  saveDeviceSyncState(uid, { ...existing, dismissedPrompt: true });
}

export function resetDeviceToPendingSync(uid: string): DeviceSyncState {
  const next: DeviceSyncState = {
    status: 'pending_sync',
    anchorMs: Date.now(),
    dismissedPrompt: false,
  };
  saveDeviceSyncState(uid, next);
  return next;
}

// ---------------------------------------------------------------------------
// Timestamp & serialization helpers for synced messages
// ---------------------------------------------------------------------------
interface SerializedChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName?: string;
  content: string;
  type: ChatMessage['type'];
  attachments?: ChatMessage['attachments'];
  poll?: ChatMessage['poll'];
  replyTo?: ChatMessage['replyTo'];
  reactions?: ChatMessage['reactions'];
  mentions?: string[];
  readBy: string[];
  deliveredTo: string[];
  deletedFor?: string[];
  unsent: boolean;
  forwarded?: boolean;
  editedAtMs?: number | null;
  editHistory?: ChatMessage['editHistory'];
  expiresAtMs?: number | null;
  viewOnce?: boolean;
  viewOnceOpenedBy?: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

function toMillisSafe(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    try {
      return (val as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  return 0;
}

export function serializeMessageForSync(msg: ChatMessage): SerializedChatMessage {
  const createdMs = toMillisSafe(msg.createdAt) || Date.now();
  const updatedMs = toMillisSafe(msg.updatedAt) || createdMs;
  const out: SerializedChatMessage = {
    id: msg.id,
    conversationId: msg.conversationId,
    senderId: msg.senderId,
    content: msg.content || '',
    type: msg.type,
    readBy: Array.isArray(msg.readBy) ? msg.readBy : [],
    deliveredTo: Array.isArray(msg.deliveredTo) ? msg.deliveredTo : [],
    unsent: Boolean(msg.unsent),
    createdAtMs: createdMs,
    updatedAtMs: updatedMs,
  };
  if (msg.senderName) out.senderName = msg.senderName;
  if (msg.attachments?.length) out.attachments = msg.attachments;
  if (msg.poll) out.poll = msg.poll;
  if (msg.replyTo) out.replyTo = msg.replyTo;
  if (msg.reactions) out.reactions = msg.reactions;
  if (msg.mentions?.length) out.mentions = msg.mentions;
  if (msg.deletedFor?.length) out.deletedFor = msg.deletedFor;
  if (msg.forwarded) out.forwarded = true;
  if (msg.editedAt) out.editedAtMs = toMillisSafe(msg.editedAt);
  if (msg.editHistory?.length) out.editHistory = msg.editHistory;
  if (msg.expiresAt) out.expiresAtMs = toMillisSafe(msg.expiresAt);
  if (msg.viewOnce) out.viewOnce = true;
  if (msg.viewOnceOpenedBy?.length) out.viewOnceOpenedBy = msg.viewOnceOpenedBy;
  return out;
}

export function deserializeSyncedMessage(raw: SerializedChatMessage): ChatMessage {
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    senderId: raw.senderId,
    senderName: raw.senderName,
    content: raw.content || '',
    type: raw.type,
    attachments: raw.attachments,
    poll: raw.poll,
    replyTo: raw.replyTo,
    reactions: raw.reactions,
    mentions: raw.mentions,
    readBy: Array.isArray(raw.readBy) ? raw.readBy : [],
    deliveredTo: Array.isArray(raw.deliveredTo) ? raw.deliveredTo : [],
    deletedFor: raw.deletedFor,
    unsent: Boolean(raw.unsent),
    forwarded: raw.forwarded,
    editedAt: raw.editedAtMs ? Timestamp.fromMillis(raw.editedAtMs) : null,
    editHistory: raw.editHistory,
    expiresAt: raw.expiresAtMs ? Timestamp.fromMillis(raw.expiresAtMs) : null,
    viewOnce: raw.viewOnce,
    viewOnceOpenedBy: raw.viewOnceOpenedBy,
    createdAt: Timestamp.fromMillis(raw.createdAtMs || Date.now()),
    updatedAt: Timestamp.fromMillis(raw.updatedAtMs || raw.createdAtMs || Date.now()),
  };
}

// ---------------------------------------------------------------------------
// Zalo-style Local Message Vault:
// - Desktop (Electron): real JSON files per conversation in userData/chat-vault/
// - Web / Mobile: IndexedDB (echatly_synced_messages_v1)
// Seamless fallback ensures previously synced IndexedDB history is never lost.
// ---------------------------------------------------------------------------
export interface LocalMessageVaultStats {
  count: number;
  convCount: number;
  bytes: number;
  backend: 'desktop' | 'web';
  dir?: string;
}

export interface LocalHistoryBackupPayload {
  app: 'echatly';
  version: 1;
  uid: string;
  exportedAtMs: number;
  convCount: number;
  messageCount: number;
  messages: SerializedChatMessage[];
}

export const RELAY_RETENTION_DAYS = 14;
export const RELAY_RETENTION_MS = RELAY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const AUTO_RELAY_CLEANUP_KEY = 'chatly_auto_relay_cleanup';
const MAX_BACKUP_IMPORT_BYTES = 50 * 1024 * 1024; // 50 MB safety cap

export function getAutoRelayCleanupEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_RELAY_CLEANUP_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true; // Zalo-style default: auto-clean delivered server relay copies after 14 days
  } catch {
    return true;
  }
}

export function setAutoRelayCleanupEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_RELAY_CLEANUP_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function hasDesktopLocalMsgVault(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.chatlyDesktop?.localMsgSaveBatch === 'function' &&
    typeof window.chatlyDesktop?.localMsgLoadConv === 'function'
  );
}

function dispatchVaultUpdated(uid: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('chatly:local-vault-updated', { detail: { uid } }));
}

interface StoredMessageRecord {
  key: string; // `${uid}:${conversationId}:${messageId}`
  uid: string;
  conversationId: string;
  createdAtMs: number;
  data: SerializedChatMessage;
}

let syncDbPromise: Promise<IDBDatabase | null> | null = null;

function openSyncDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!syncDbPromise) {
    syncDbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(SYNC_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const idb = req.result;
          if (!idb.objectStoreNames.contains(SYNC_STORE_NAME)) {
            const store = idb.createObjectStore(SYNC_STORE_NAME, { keyPath: 'key' });
            store.createIndex('by_conv', ['uid', 'conversationId'], { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          syncDbPromise = null;
          resolve(null);
        };
      } catch {
        syncDbPromise = null;
        resolve(null);
      }
    });
  }
  return syncDbPromise;
}

async function saveSerializedToIndexedDb(
  uid: string,
  messages: SerializedChatMessage[]
): Promise<void> {
  if (!uid || !messages.length) return;
  const idb = await openSyncDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(SYNC_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SYNC_STORE_NAME);
      for (const ser of messages) {
        if (!ser?.id || !ser.conversationId) continue;
        const rec: StoredMessageRecord = {
          key: `${uid}:${ser.conversationId}:${ser.id}`,
          uid,
          conversationId: ser.conversationId,
          createdAtMs: ser.createdAtMs || 0,
          data: ser,
        };
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadConvFromIndexedDb(
  uid: string,
  conversationId: string
): Promise<SerializedChatMessage[]> {
  const idb = await openSyncDb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(SYNC_STORE_NAME, 'readonly');
      const store = tx.objectStore(SYNC_STORE_NAME);
      const idx = store.index('by_conv');
      const req = idx.getAll([uid, conversationId]);
      req.onsuccess = () => {
        const rows = (req.result as StoredMessageRecord[]) || [];
        rows.sort((a, b) => a.createdAtMs - b.createdAtMs);
        resolve(rows.map((r) => r.data));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function loadAllFromIndexedDb(uid: string): Promise<SerializedChatMessage[]> {
  const idb = await openSyncDb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(SYNC_STORE_NAME, 'readonly');
      const store = tx.objectStore(SYNC_STORE_NAME);
      const out: SerializedChatMessage[] = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as StoredMessageRecord;
          if (val?.uid === uid && val.data) {
            out.push(val.data);
          }
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveMessagesToLocalVault(
  uid: string,
  conversationId: string,
  messages: ChatMessage[]
): Promise<boolean> {
  if (!uid || !conversationId || !messages.length) return false;
  const serialized: SerializedChatMessage[] = [];
  for (const msg of messages) {
    if (msg.pending || !msg.id) continue;
    serialized.push(serializeMessageForSync(msg));
  }
  if (!serialized.length) return false;
  return saveSerializedMessagesToLocalVault(uid, serialized);
}

export async function saveSerializedMessagesToLocalVault(
  uid: string,
  messages: SerializedChatMessage[]
): Promise<boolean> {
  if (!uid || !messages.length) return false;
  let savedToDesktop = false;
  if (hasDesktopLocalMsgVault()) {
    try {
      savedToDesktop = Boolean(await window.chatlyDesktop!.localMsgSaveBatch!(uid, messages));
    } catch {
      savedToDesktop = false;
    }
  }
  if (savedToDesktop) return true;
  await saveSerializedToIndexedDb(uid, messages);
  return true;
}

export async function loadConversationMessagesFromLocalVault(
  uid: string,
  conversationId: string
): Promise<ChatMessage[]> {
  if (!uid || !conversationId) return [];
  const byId = new Map<string, SerializedChatMessage>();

  if (hasDesktopLocalMsgVault()) {
    try {
      const diskRows = (await window.chatlyDesktop!.localMsgLoadConv!(
        uid,
        conversationId
      )) as SerializedChatMessage[];
      if (Array.isArray(diskRows)) {
        for (const row of diskRows) {
          if (row?.id) byId.set(row.id, row);
        }
      }
    } catch {
      // fall through to IndexedDB
    }
  }

  // Merge any legacy IndexedDB rows on Desktop or read primary store on Web/Mobile
  if (!hasDesktopLocalMsgVault() || byId.size === 0) {
    const idbRows = await loadConvFromIndexedDb(uid, conversationId);
    for (const row of idbRows) {
      if (row?.id && !byId.has(row.id)) byId.set(row.id, row);
    }
    // Seamlessly migrate legacy IndexedDB messages to Desktop disk on first read
    if (hasDesktopLocalMsgVault() && idbRows.length > 0 && byId.size > 0) {
      void window.chatlyDesktop!.localMsgSaveBatch!(uid, Array.from(byId.values())).catch(() => {});
    }
  }

  const list = Array.from(byId.values()).sort(
    (a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)
  );
  return list.map((r) => deserializeSyncedMessage(r));
}

async function loadAllMessagesFromLocalVault(uid: string): Promise<SerializedChatMessage[]> {
  if (!uid) return [];
  const byKey = new Map<string, SerializedChatMessage>();

  if (hasDesktopLocalMsgVault() && typeof window.chatlyDesktop?.localMsgLoadAll === 'function') {
    try {
      const diskRows = (await window.chatlyDesktop.localMsgLoadAll(uid)) as SerializedChatMessage[];
      if (Array.isArray(diskRows)) {
        for (const row of diskRows) {
          if (row?.id && row.conversationId) {
            byKey.set(`${row.conversationId}:${row.id}`, row);
          }
        }
      }
    } catch {
      // fall through
    }
  }

  const idbRows = await loadAllFromIndexedDb(uid);
  for (const row of idbRows) {
    if (row?.id && row.conversationId) {
      const k = `${row.conversationId}:${row.id}`;
      if (!byKey.has(k)) byKey.set(k, row);
    }
  }

  return Array.from(byKey.values()).sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
}

export async function getLocalMessageVaultStats(uid: string): Promise<LocalMessageVaultStats> {
  if (!uid) {
    return { count: 0, convCount: 0, bytes: 0, backend: hasDesktopLocalMsgVault() ? 'desktop' : 'web' };
  }
  if (hasDesktopLocalMsgVault() && typeof window.chatlyDesktop?.localMsgStats === 'function') {
    try {
      const st = await window.chatlyDesktop.localMsgStats(uid);
      if (st && st.count > 0) {
        return {
          count: st.count,
          convCount: st.convCount,
          bytes: st.bytes,
          backend: 'desktop',
          dir: st.dir || undefined,
        };
      }
      // Check legacy IndexedDB count if disk vault is still empty
      const idbRows = await loadAllFromIndexedDb(uid);
      if (idbRows.length === 0) {
        return {
          count: 0,
          convCount: 0,
          bytes: 0,
          backend: 'desktop',
          dir: st?.dir || undefined,
        };
      }
      const convSet = new Set(idbRows.map((r) => r.conversationId));
      const estBytes = new Blob([JSON.stringify(idbRows)]).size;
      return {
        count: idbRows.length,
        convCount: convSet.size,
        bytes: estBytes,
        backend: 'desktop',
        dir: st?.dir || undefined,
      };
    } catch {
      // fall through to IndexedDB stats
    }
  }

  const idbRows = await loadAllFromIndexedDb(uid);
  const convSet = new Set(idbRows.map((r) => r.conversationId));
  let estBytes = 0;
  try {
    estBytes = idbRows.length > 0 ? new Blob([JSON.stringify(idbRows)]).size : 0;
  } catch {
    estBytes = idbRows.length * 400;
  }
  return {
    count: idbRows.length,
    convCount: convSet.size,
    bytes: estBytes,
    backend: 'web',
  };
}

export async function clearLocalMessageVault(uid: string): Promise<LocalMessageVaultStats> {
  if (!uid) {
    return { count: 0, convCount: 0, bytes: 0, backend: hasDesktopLocalMsgVault() ? 'desktop' : 'web' };
  }
  if (hasDesktopLocalMsgVault() && typeof window.chatlyDesktop?.localMsgClear === 'function') {
    try {
      await window.chatlyDesktop.localMsgClear(uid);
    } catch {
      // continue to also clear IndexedDB fallback
    }
  }

  const idb = await openSyncDb();
  if (idb) {
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(SYNC_STORE_NAME, 'readwrite');
        const store = tx.objectStore(SYNC_STORE_NAME);
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as StoredMessageRecord;
            if (val?.uid === uid) {
              cursor.delete();
            }
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  dispatchVaultUpdated(uid);
  return getLocalMessageVaultStats(uid);
}

export async function openLocalMessageVaultFolder(uid: string): Promise<boolean> {
  if (
    uid &&
    typeof window !== 'undefined' &&
    typeof window.chatlyDesktop?.localMsgOpenFolder === 'function'
  ) {
    try {
      return await window.chatlyDesktop.localMsgOpenFolder(uid);
    } catch {
      return false;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Zalo-style Backup & Restore (.echatly-backup.json)
// ---------------------------------------------------------------------------
export async function exportLocalHistoryBackup(
  uid: string,
  excludeConversationIds: string[] = []
): Promise<{ messageCount: number; convCount: number; fileName: string }> {
  const excluded = new Set(excludeConversationIds);
  const rawMessages = await loadAllMessagesFromLocalVault(uid);
  const messages = rawMessages.filter(
    (m) => m?.id && m.conversationId && !excluded.has(m.conversationId)
  );
  const convSet = new Set(messages.map((m) => m.conversationId));

  const payload: LocalHistoryBackupPayload = {
    app: 'echatly',
    version: 1,
    uid,
    exportedAtMs: Date.now(),
    convCount: convSet.size,
    messageCount: messages.length,
    messages,
  };

  const json = JSON.stringify(payload);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `echatly-backup-${dateStamp}.json`;

  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return { messageCount: messages.length, convCount: convSet.size, fileName };
}

function isValidSerializedMessage(val: unknown): val is SerializedChatMessage {
  if (!val || typeof val !== 'object') return false;
  const m = val as Partial<SerializedChatMessage>;
  return (
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    m.id.length <= 128 &&
    typeof m.conversationId === 'string' &&
    m.conversationId.length > 0 &&
    m.conversationId.length <= 128 &&
    typeof m.senderId === 'string' &&
    m.senderId.length > 0 &&
    typeof m.type === 'string'
  );
}

export async function importLocalHistoryBackup(
  uid: string,
  file: File
): Promise<{ importedMessages: number; convCount: number; uidMismatch: boolean }> {
  if (!uid) throw new Error('User not signed in.');
  if (file.size <= 0) throw new Error('Backup file is empty.');
  if (file.size > MAX_BACKUP_IMPORT_BYTES) {
    throw new Error('Backup file is too large (max 50 MB).');
  }

  const text = await file.text();
  let parsed: Partial<LocalHistoryBackupPayload> | null = null;
  try {
    parsed = JSON.parse(text) as Partial<LocalHistoryBackupPayload>;
  } catch {
    throw new Error('Invalid backup JSON file.');
  }

  if (
    !parsed ||
    parsed.app !== 'echatly' ||
    parsed.version !== 1 ||
    !Array.isArray(parsed.messages)
  ) {
    throw new Error('Unsupported or corrupted EChatly backup file.');
  }

  const validMessages = parsed.messages.filter(isValidSerializedMessage);
  if (validMessages.length === 0) {
    throw new Error('No valid messages found in backup file.');
  }

  await saveSerializedMessagesToLocalVault(uid, validMessages);

  const convSet = new Set(validMessages.map((m) => m.conversationId));
  const existingState = getStoredDeviceSyncState(uid);
  saveDeviceSyncState(uid, {
    status: 'synced',
    anchorMs: existingState?.anchorMs || 0,
    syncedAtMs: Date.now(),
    syncedFromLabel: 'Backup file',
    dismissedPrompt: true,
  });
  dispatchVaultUpdated(uid);

  return {
    importedMessages: validMessages.length,
    convCount: convSet.size,
    uidMismatch: Boolean(parsed.uid && parsed.uid !== uid),
  };
}

// ---------------------------------------------------------------------------
// Zalo-style 14-day Server Relay Cleanup
// Safely deletes ONLY the current user's OWN messages that are:
//  - NOT in "My Document" (mydoc_*)
//  - Older than 14 days (matching B2 lifecycle rule)
//  - Already delivered to ALL conversation participants
//  - Already persisted locally to disk/IndexedDB FIRST
// Firestore rules allow delete when isOwner(existing().senderId) -> 0 rule edits!
// ---------------------------------------------------------------------------
const cleanedConvTimestamps = new Map<string, number>();

export async function cleanupDeliveredMessagesFromServer(params: {
  uid: string;
  conversationId: string;
  participants: string[];
  messages: ChatMessage[];
  isMyDocument?: boolean;
  force?: boolean;
}): Promise<{ deletedCount: number }> {
  const { uid, conversationId, participants, messages, isMyDocument = false, force = false } = params;
  if (!uid || !conversationId || isMyDocument || !messages.length) {
    return { deletedCount: 0 };
  }
  if (!force && !getAutoRelayCleanupEnabled()) {
    return { deletedCount: 0 };
  }
  const syncState = getStoredDeviceSyncState(uid);
  if (!syncState || syncState.status === 'pending_sync') {
    return { deletedCount: 0 };
  }

  // Throttle automatic cleanup per conversation to once every 30 minutes
  const lastRun = cleanedConvTimestamps.get(conversationId) || 0;
  if (!force && Date.now() - lastRun < 30 * 60 * 1000) {
    return { deletedCount: 0 };
  }

  const cutoffMs = Date.now() - RELAY_RETENTION_MS;
  const requiredRecipients = participants.filter((p) => p && p !== uid);

  const candidates = messages.filter((msg) => {
    if (!msg.id || msg.pending || msg.senderId !== uid) return false;
    const createdMs = toMillisSafe(msg.createdAt);
    if (!createdMs || createdMs > cutoffMs) return false;
    if (requiredRecipients.length > 0) {
      const delivered = new Set(Array.isArray(msg.deliveredTo) ? msg.deliveredTo : []);
      if (!requiredRecipients.every((r) => delivered.has(r))) return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    cleanedConvTimestamps.set(conversationId, Date.now());
    return { deletedCount: 0 };
  }

  // Guarantee every candidate is saved locally BEFORE deleting its server relay copy!
  const savedOk = await saveMessagesToLocalVault(uid, conversationId, candidates);
  if (!savedOk) {
    return { deletedCount: 0 };
  }

  // Delete up to 15 messages per pass to stay gentle on Firestore write quota
  const slice = candidates.slice(0, force ? 50 : 15);
  try {
    const batch = writeBatch(db);
    for (const msg of slice) {
      batch.delete(doc(db, 'conversations', conversationId, 'messages', msg.id));
    }
    await batch.commit();
    cleanedConvTimestamps.set(conversationId, Date.now());
    return { deletedCount: slice.length };
  } catch {
    return { deletedCount: 0 };
  }
}

export async function runFullServerRelayCleanup(
  uid: string,
  conversations: Conversation[]
): Promise<{ deletedCount: number; scannedConvs: number }> {
  if (!uid || !conversations.length) return { deletedCount: 0, scannedConvs: 0 };
  const targetConvs = conversations.filter((c) => !c.directKey?.startsWith('mydoc_')).slice(0, 25);
  let totalDeleted = 0;

  for (const conv of targetConvs) {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'conversations', conv.id, 'messages'),
          orderBy('createdAt', 'asc'),
          limit(60)
        )
      );
      if (snap.empty) continue;
      const items = snap.docs.map((d) => ({
        ...(d.data() as Omit<ChatMessage, 'id'>),
        id: d.id,
      }));
      const res = await cleanupDeliveredMessagesFromServer({
        uid,
        conversationId: conv.id,
        participants: conv.participants || [],
        messages: items,
        isMyDocument: false,
        force: true,
      });
      totalDeleted += res.deletedCount;
    } catch {
      // continue scanning other conversations
    }
  }

  return { deletedCount: totalDeleted, scannedConvs: targetConvs.length };
}

// ---------------------------------------------------------------------------
// Auto catch-up sync when a previously logged-in device logs back in after
// a normal logout (kept local vault, cleared session on logout).
// Pulls only conversations that may have newer messages, saves them to the
// local vault, and marks deliveredTo (without touching unreadCount / readBy).
// ---------------------------------------------------------------------------
const catchupInFlightByUid = new Map<string, Promise<{ syncedMessages: number; syncedConvs: number; hadLogoutMarker: boolean }>>();

export async function syncLatestMessagesAfterLogin(
  uid: string,
  conversations: Conversation[],
  options?: { force?: boolean }
): Promise<{ syncedMessages: number; syncedConvs: number; hadLogoutMarker: boolean }> {
  const force = Boolean(options?.force);
  const logoutAtMs = getDeviceLogoutAtMs(uid);
  const hadLogoutMarker = logoutAtMs > 0;

  if (!uid || !conversations.length || (!force && !hadLogoutMarker)) {
    return { syncedMessages: 0, syncedConvs: 0, hadLogoutMarker };
  }

  const syncState = getStoredDeviceSyncState(uid);
  if (!syncState || syncState.status === 'pending_sync') {
    return { syncedMessages: 0, syncedConvs: 0, hadLogoutMarker };
  }

  const existingFlight = catchupInFlightByUid.get(uid);
  if (existingFlight) return existingFlight;

  const task = (async () => {
    let syncedMessages = 0;
    let syncedConvs = 0;
    let savedAny = false;

    try {
      const localItems = await loadAllMessagesFromLocalVault(uid);
      const localIdsByConv = new Map<string, Set<string>>();
      const latestLocalMsByConv = new Map<string, number>();

      for (const item of localItems) {
        if (!item.conversationId || !item.id) continue;
        let ids = localIdsByConv.get(item.conversationId);
        if (!ids) {
          ids = new Set<string>();
          localIdsByConv.set(item.conversationId, ids);
        }
        ids.add(item.id);
        const ms = item.createdAtMs || 0;
        const prev = latestLocalMsByConv.get(item.conversationId) || 0;
        if (ms > prev) latestLocalMsByConv.set(item.conversationId, ms);
      }

      const targetConvs = [...conversations]
        .filter((c) => !c.directKey?.startsWith('mydoc_'))
        .sort((a, b) => toMillisSafe(b.lastMessageAt) - toMillisSafe(a.lastMessageAt))
        .slice(0, 25);

      const skewBufferMs = 60_000;

      for (const conv of targetConvs) {
        const convLastMs = toMillisSafe(conv.lastMessageAt);
        const latestLocalMs = latestLocalMsByConv.get(conv.id) || 0;

        // Skip conversations with zero activity since logout if local vault is already up-to-date
        if (
          !force &&
          logoutAtMs > 0 &&
          convLastMs > 0 &&
          convLastMs < logoutAtMs - skewBufferMs &&
          latestLocalMs >= convLastMs - 5_000
        ) {
          continue;
        }

        try {
          const snap = await getDocs(
            query(
              collection(db, 'conversations', conv.id, 'messages'),
              orderBy('createdAt', 'desc'),
              limit(40)
            )
          );
          if (snap.empty) continue;

          const items = snap.docs
            .map((d) => ({
              ...(d.data() as Omit<ChatMessage, 'id'>),
              id: d.id,
            }))
            .sort((a, b) => toMillisSafe(a.createdAt) - toMillisSafe(b.createdAt));

          const existingIds = localIdsByConv.get(conv.id);
          const newlyAddedCount = items.reduce(
            (count, m) => (m.id && !existingIds?.has(m.id) ? count + 1 : count),
            0
          );

          const saved = await saveMessagesToLocalVault(uid, conv.id, items);
          if (saved) {
            savedAny = true;
            if (newlyAddedCount > 0) {
              syncedMessages += newlyAddedCount;
              syncedConvs += 1;
            }
          }

          // Mark received messages as delivered only (never alter unreadCount or readBy)
          const needsDelivery = items.filter(
            (m) =>
              m.id &&
              !m.pending &&
              m.senderId !== uid &&
              !(Array.isArray(m.deliveredTo) && m.deliveredTo.includes(uid))
          );
          if (needsDelivery.length > 0) {
            const batch = writeBatch(db);
            for (const m of needsDelivery.slice(0, 40)) {
              batch.update(doc(db, 'conversations', conv.id, 'messages', m.id), {
                deliveredTo: arrayUnion(uid),
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit().catch(() => {});
          }
        } catch {
          // continue syncing other conversations if one fails
        }
      }

      clearDeviceLogoutMarker(uid);
      const curState = getStoredDeviceSyncState(uid);
      if (curState && curState.status !== 'pending_sync') {
        saveDeviceSyncState(uid, {
          ...curState,
          syncedAtMs: Date.now(),
        });
      }
      if (savedAny) {
        dispatchVaultUpdated(uid);
      }
    } finally {
      catchupInFlightByUid.delete(uid);
    }

    return { syncedMessages, syncedConvs, hadLogoutMarker };
  })();

  catchupInFlightByUid.set(uid, task);
  return task;
}

export function filterMessagesBySyncState(
  messages: ChatMessage[],
  syncState: DeviceSyncState | null,
  isMyDocument = false
): { visible: ChatMessage[]; hiddenOldCount: number } {
  if (isMyDocument || !syncState || syncState.status !== 'pending_sync') {
    return { visible: messages, hiddenOldCount: 0 };
  }
  const visible: ChatMessage[] = [];
  let hiddenOldCount = 0;
  for (const msg of messages) {
    // Always show optimistic pending messages and messages created at/after login
    if (msg.pending || !msg.createdAt) {
      visible.push(msg);
      continue;
    }
    const createdMs = toMillisSafe(msg.createdAt);
    if (createdMs >= syncState.anchorMs) {
      visible.push(msg);
    } else {
      hiddenOldCount += 1;
    }
  }
  return { visible, hiddenOldCount };
}

export function mergeMessagesWithLocalVault(
  liveMessages: ChatMessage[],
  vaultMessages: ChatMessage[]
): ChatMessage[] {
  if (!vaultMessages.length) return liveMessages;
  const byId = new Map<string, ChatMessage>();
  for (const m of vaultMessages) {
    if (m.id) byId.set(m.id, m);
  }
  // Live Firestore messages always win for reactions/edits/unsends/read receipts
  for (const m of liveMessages) {
    if (m.id) byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort(
    (a, b) => toMillisSafe(a.createdAt) - toMillisSafe(b.createdAt)
  );
}

// ---------------------------------------------------------------------------
// Signaling over owner-only users/{uid}/private/info -> settings.syncSignal
// (Zero firestore.rules changes needed; strictly private to owner!)
// ---------------------------------------------------------------------------
export function generatePairCode(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  const str = String(num);
  return `${str.slice(0, 3)}-${str.slice(3)}`;
}

export function subscribeSyncSignal(
  uid: string,
  onSignal: (signal: SyncSignalPayload | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid, 'private', 'info'),
    (snap) => {
      if (!snap.exists()) {
        onSignal(null);
        return;
      }
      const data = snap.data() as { settings?: { syncSignal?: SyncSignalPayload | null } };
      const sig = data?.settings?.syncSignal;
      if (!sig || typeof sig !== 'object' || !sig.requestId || !sig.status) {
        onSignal(null);
        return;
      }
      // Ignore expired signals older than 3 minutes
      if (Date.now() - (sig.updatedAtMs || sig.createdAtMs || 0) > 3 * 60 * 1000) {
        onSignal(null);
        return;
      }
      onSignal(sig);
    },
    () => {
      // Non-fatal: ignore transient permission/network glitches
    }
  );
}

export async function clearSyncSignal(uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      'settings.syncSignal': deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // ignore cleanup error
  }
}

export async function declineHistorySyncSignal(uid: string, signal: SyncSignalPayload): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      'settings.syncSignal': {
        ...signal,
        status: 'declined',
        offerSdp: '',
        answerSdp: '',
        updatedAtMs: Date.now(),
      },
      updatedAt: serverTimestamp(),
    });
  } catch {
    // ignore
  }
}

async function waitForIceGatheringComplete(pc: RTCPeerConnection, timeoutMs = ICE_GATHER_TIMEOUT_MS): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      window.clearTimeout(timer);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = window.setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
  });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sendChunkedPayload(
  dc: RTCDataChannel,
  kind: 'messages_batch' | 'media_item',
  payloadObj: unknown,
  onSent?: () => void
): Promise<void> {
  const json = JSON.stringify(payloadObj);
  const transferId = `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const totalChunks = Math.max(1, Math.ceil(json.length / CHUNK_CHAR_SIZE));

  for (let i = 0; i < totalChunks; i += 1) {
    // Respect WebRTC DataChannel backpressure across mobile networks
    while (dc.readyState === 'open' && dc.bufferedAmount > 512 * 1024) {
      await new Promise((r) => window.setTimeout(r, 40));
    }
    if (dc.readyState !== 'open') {
      throw new Error('Sync connection closed.');
    }
    const chunk = json.slice(i * CHUNK_CHAR_SIZE, (i + 1) * CHUNK_CHAR_SIZE);
    dc.send(
      JSON.stringify({
        t: 'chunk',
        id: transferId,
        k: kind,
        i,
        n: totalChunks,
        d: chunk,
      })
    );
  }
  onSent?.();
}

// ---------------------------------------------------------------------------
// New Device (Receiver): Start P2P Sync Request
// ---------------------------------------------------------------------------
export interface SyncSessionHandle {
  cancel: () => void;
  pairCode: string;
  requestId: string;
}

export async function startHistorySyncRequest(params: {
  uid: string;
  onProgress: (p: SyncProgress) => void;
}): Promise<SyncSessionHandle> {
  const { uid, onProgress } = params;
  const requestId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const pairCode = generatePairCode();
  const targetSessionId = getCurrentSessionId();
  const targetLabel = getDeviceLabel();

  let closed = false;
  let pc: RTCPeerConnection | null = null;
  let unsubSignal: Unsubscribe | null = null;
  let timeoutTimer: number | null = null;
  let receivedMessages = 0;
  let receivedMedia = 0;
  const seenConvs = new Set<string>();
  const pendingWrites: Promise<unknown>[] = [];
  const chunkBuffers = new Map<
    string,
    { kind: string; total: number; received: number; parts: Array<string | null> }
  >();

  // Keep Mobile/PC screen awake during transfer so WebRTC DataChannel isn't throttled
  let wakeLockSentinel: { release?: () => Promise<void> } | null = null;
  const requestWakeLock = () => {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request?: (t: string) => Promise<{ release?: () => Promise<void> }> } }).wakeLock;
      if (wl?.request) {
        wl.request('screen')
          .then((s) => {
            if (closed) {
              void s?.release?.().catch(() => {});
            } else {
              wakeLockSentinel = s;
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore unsupported wakeLock
    }
  };
  const releaseWakeLock = () => {
    try {
      void wakeLockSentinel?.release?.().catch(() => {});
    } catch {
      // ignore
    }
    wakeLockSentinel = null;
  };
  requestWakeLock();

  const cleanup = (alsoClearSignal = false) => {
    closed = true;
    releaseWakeLock();
    if (timeoutTimer !== null) {
      window.clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    unsubSignal?.();
    unsubSignal = null;
    try {
      pc?.close();
    } catch {
      // ignore
    }
    pc = null;
    if (alsoClearSignal) {
      void clearSyncSignal(uid);
    }
  };

  onProgress({ phase: 'creating_offer', percent: 5, messageCount: 0, mediaCount: 0, convCount: 0, pairCode });

  try {
    const iceServers = await fetchIceServers();
    if (closed) {
      return { cancel: () => {}, pairCode, requestId };
    }

    pc = new RTCPeerConnection({ iceServers });
    const dc = pc.createDataChannel('echatly-sync', { ordered: true });

    let answeredApplied = false;

    dc.onopen = () => {
      if (closed) return;
      onProgress({
        phase: 'transferring',
        percent: 25,
        messageCount: receivedMessages,
        mediaCount: receivedMedia,
        convCount: seenConvs.size,
        pairCode,
      });
    };

    dc.onmessage = (event) => {
      if (closed || typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data) as {
          t: string;
          id?: string;
          k?: string;
          i?: number;
          n?: number;
          d?: string;
          messageCount?: number;
          mediaCount?: number;
          convCount?: number;
          sourceLabel?: string;
          pct?: number;
        };

        if (msg.t === 'done') {
          const finalMsgCount = msg.messageCount ?? receivedMessages;
          const finalMediaCount = msg.mediaCount ?? receivedMedia;
          const finalConvCount = msg.convCount ?? seenConvs.size;
          const resolvedSourceLabel = msg.sourceLabel || undefined;
          // Wait for every in-flight disk/IndexedDB message & media write to finish before unlocking chat
          void Promise.allSettled(pendingWrites).then(() => {
            const existing = getStoredDeviceSyncState(uid);
            saveDeviceSyncState(uid, {
              status: 'synced',
              anchorMs: existing?.anchorMs || 0,
              syncedAtMs: Date.now(),
              syncedFromLabel: resolvedSourceLabel,
              dismissedPrompt: true,
            });
            dispatchVaultUpdated(uid);
            onProgress({
              phase: 'done',
              percent: 100,
              messageCount: finalMsgCount,
              mediaCount: finalMediaCount,
              convCount: finalConvCount,
              pairCode,
              sourceLabel: resolvedSourceLabel,
            });
            cleanup(true);
          });
          return;
        }

        if (msg.t === 'progress' && typeof msg.pct === 'number') {
          onProgress({
            phase: 'transferring',
            percent: Math.min(98, Math.max(25, Math.round(msg.pct))),
            messageCount: receivedMessages,
            mediaCount: receivedMedia,
            convCount: seenConvs.size,
            pairCode,
          });
          return;
        }

        if (msg.t === 'chunk' && msg.id && msg.k && typeof msg.i === 'number' && typeof msg.n === 'number' && typeof msg.d === 'string') {
          let buf = chunkBuffers.get(msg.id);
          if (!buf) {
            buf = { kind: msg.k, total: msg.n, received: 0, parts: new Array(msg.n).fill(null) };
            chunkBuffers.set(msg.id, buf);
          }
          if (buf.parts[msg.i] === null) {
            buf.received += 1;
          }
          buf.parts[msg.i] = msg.d;
          if (buf.received >= buf.total) {
            const joined = buf.parts.map((p) => p || '').join('');
            chunkBuffers.delete(msg.id);
            const parsed = JSON.parse(joined);

            if (buf.kind === 'messages_batch' && Array.isArray(parsed)) {
              const items = parsed as SerializedChatMessage[];
              for (const item of items) {
                if (item.conversationId) seenConvs.add(item.conversationId);
              }
              receivedMessages += items.length;
              pendingWrites.push(saveSerializedMessagesToLocalVault(uid, items));
              onProgress({
                phase: 'transferring',
                percent: Math.min(95, 25 + Math.round(Math.min(60, receivedMessages / 8))),
                messageCount: receivedMessages,
                mediaCount: receivedMedia,
                convCount: seenConvs.size,
                pairCode,
              });
            } else if (buf.kind === 'media_item' && parsed?.url && parsed?.b64) {
              const bytes = new Uint8Array(base64ToUint8(String(parsed.b64)));
              const mime = String(parsed.mimeType || 'application/octet-stream');
              const blob = new Blob([bytes], { type: mime });
              receivedMedia += 1;
              pendingWrites.push(saveBlobToLocalMedia(String(parsed.url), blob, mime));
              onProgress({
                phase: 'transferring',
                percent: Math.min(97, 70 + Math.round(Math.min(25, receivedMedia * 1.5))),
                messageCount: receivedMessages,
                mediaCount: receivedMedia,
                convCount: seenConvs.size,
                pairCode,
              });
            }
          }
        }
      } catch {
        // ignore malformed chunk
      }
    };

    dc.onerror = () => {
      if (closed) return;
      onProgress({
        phase: 'error',
        percent: 0,
        messageCount: receivedMessages,
        mediaCount: receivedMedia,
        convCount: seenConvs.size,
        error: 'Connection interrupted.',
        pairCode,
      });
      cleanup(true);
    };

    pc.onconnectionstatechange = () => {
      if (closed || !pc) return;
      if (pc.connectionState === 'failed') {
        onProgress({
          phase: 'error',
          percent: 0,
          messageCount: receivedMessages,
          mediaCount: receivedMedia,
          convCount: seenConvs.size,
          error: 'Could not establish peer-to-peer connection.',
          pairCode,
        });
        cleanup(true);
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGatheringComplete(pc);
    if (closed) {
      cleanup(false);
      return { cancel: () => {}, pairCode, requestId };
    }

    const offerSdp = pc.localDescription?.sdp || offer.sdp || '';
    const signal: SyncSignalPayload = {
      requestId,
      status: 'pending',
      targetSessionId,
      targetLabel,
      pairCode,
      offerSdp,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    };

    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      'settings.syncSignal': signal,
      updatedAt: serverTimestamp(),
    });

    onProgress({
      phase: 'waiting_approval',
      percent: 12,
      messageCount: 0,
      mediaCount: 0,
      convCount: 0,
      pairCode,
    });

    timeoutTimer = window.setTimeout(() => {
      if (closed) return;
      onProgress({
        phase: 'error',
        percent: 0,
        messageCount: receivedMessages,
        mediaCount: receivedMedia,
        convCount: seenConvs.size,
        error: 'Timed out waiting for your other device.',
        pairCode,
      });
      cleanup(true);
    }, REQUEST_TIMEOUT_MS);

    unsubSignal = subscribeSyncSignal(uid, async (nextSig) => {
      if (closed || !nextSig || nextSig.requestId !== requestId) return;
      if (nextSig.status === 'declined') {
        onProgress({
          phase: 'declined',
          percent: 0,
          messageCount: 0,
          mediaCount: 0,
          convCount: 0,
          pairCode,
        });
        cleanup(true);
        return;
      }
      if (nextSig.status === 'cancelled') {
        onProgress({
          phase: 'cancelled',
          percent: 0,
          messageCount: 0,
          mediaCount: 0,
          convCount: 0,
          pairCode,
        });
        cleanup(false);
        return;
      }
      if (nextSig.status === 'answered' && nextSig.answerSdp && !answeredApplied && pc) {
        answeredApplied = true;
        onProgress({
          phase: 'connecting',
          percent: 20,
          messageCount: 0,
          mediaCount: 0,
          convCount: 0,
          pairCode,
        });
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: nextSig.answerSdp });
        } catch {
          onProgress({
            phase: 'error',
            percent: 0,
            messageCount: 0,
            mediaCount: 0,
            convCount: 0,
            error: 'Handshake failed.',
            pairCode,
          });
          cleanup(true);
        }
      }
    });
  } catch (err) {
    onProgress({
      phase: 'error',
      percent: 0,
      messageCount: 0,
      mediaCount: 0,
      convCount: 0,
      error: (err as Error)?.message || 'Sync request failed.',
      pairCode,
    });
    cleanup(true);
  }

  return {
    pairCode,
    requestId,
    cancel: () => {
      onProgress({
        phase: 'cancelled',
        percent: 0,
        messageCount: receivedMessages,
        mediaCount: receivedMedia,
        convCount: seenConvs.size,
        pairCode,
      });
      cleanup(true);
    },
  };
}

// ---------------------------------------------------------------------------
// Old Trusted Device (Sender): Approve & Stream History + Local Media P2P
// ---------------------------------------------------------------------------
export async function approveAndStreamHistorySync(params: {
  uid: string;
  signal: SyncSignalPayload;
  conversations: Conversation[];
  onProgress: (p: SyncProgress) => void;
}): Promise<() => void> {
  const { uid, signal, conversations, onProgress } = params;
  let closed = false;
  let pc: RTCPeerConnection | null = null;
  let wakeLockSentinel: { release?: () => Promise<void> } | null = null;
  try {
    const wl = (navigator as unknown as { wakeLock?: { request?: (t: string) => Promise<{ release?: () => Promise<void> }> } }).wakeLock;
    if (wl?.request) {
      wl.request('screen')
        .then((s) => {
          if (closed) void s?.release?.().catch(() => {});
          else wakeLockSentinel = s;
        })
        .catch(() => {});
    }
  } catch {
    // ignore unsupported wakeLock
  }

  const cleanup = () => {
    closed = true;
    try {
      void wakeLockSentinel?.release?.().catch(() => {});
    } catch {
      // ignore
    }
    wakeLockSentinel = null;
    try {
      pc?.close();
    } catch {
      // ignore
    }
    pc = null;
  };

  onProgress({
    phase: 'connecting',
    percent: 10,
    messageCount: 0,
    mediaCount: 0,
    convCount: 0,
    pairCode: signal.pairCode,
  });

  try {
    const iceServers = await fetchIceServers();
    if (closed) return cleanup;

    pc = new RTCPeerConnection({ iceServers });

    pc.onconnectionstatechange = () => {
      if (closed || !pc) return;
      if (pc.connectionState === 'failed') {
        onProgress({
          phase: 'error',
          percent: 0,
          messageCount: 0,
          mediaCount: 0,
          convCount: 0,
          error: 'Could not establish peer-to-peer connection.',
          pairCode: signal.pairCode,
        });
        cleanup();
      }
    };

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      dc.onopen = async () => {
        if (closed) return;
        try {
          // 1. Gather messages from BOTH local vault AND Firestore recent conversations (skip My Document)
          const byKey = new Map<string, SerializedChatMessage>();
          const convIds = conversations
            .filter((c) => !c.directKey?.startsWith('mydoc_'))
            .slice(0, MAX_CONVS_TO_SYNC)
            .map((c) => c.id);

          const vaultItems = await loadAllMessagesFromLocalVault(uid);
          for (const item of vaultItems) {
            if (!item.conversationId || !item.id) continue;
            byKey.set(`${item.conversationId}:${item.id}`, item);
          }

          onProgress({
            phase: 'transferring',
            percent: 20,
            messageCount: byKey.size,
            mediaCount: 0,
            convCount: convIds.length,
            pairCode: signal.pairCode,
          });

          for (const convId of convIds) {
            if (closed) return;
            try {
              const snap = await getDocs(
                query(
                  collection(db, 'conversations', convId, 'messages'),
                  orderBy('createdAt', 'desc'),
                  limit(MAX_MSGS_PER_CONV_TO_SYNC)
                )
              );
              for (const d of snap.docs) {
                const msg = { ...(d.data() as Omit<ChatMessage, 'id'>), id: d.id };
                byKey.set(`${convId}:${d.id}`, serializeMessageForSync(msg));
              }
            } catch {
              // continue with vault items if one conv fails
            }
          }

          const allMessages = Array.from(byKey.values()).sort(
            (a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)
          );
          const sentConvIds = new Set(allMessages.map((m) => m.conversationId));

          // 2. Stream messages in small batches (50 msgs/batch)
          const BATCH_SIZE = 50;
          let sentMessages = 0;
          for (let i = 0; i < allMessages.length; i += BATCH_SIZE) {
            if (closed) return;
            const batch = allMessages.slice(i, i + BATCH_SIZE);
            await sendChunkedPayload(dc, 'messages_batch', batch);
            sentMessages += batch.length;
            const pct = 25 + Math.round((sentMessages / Math.max(1, allMessages.length)) * 45);
            dc.send(JSON.stringify({ t: 'progress', pct }));
            onProgress({
              phase: 'transferring',
              percent: pct,
              messageCount: sentMessages,
              mediaCount: 0,
              convCount: sentConvIds.size,
              pairCode: signal.pairCode,
            });
          }

          // 3. Stream recent cached local media blobs (newest first, <=2MB each, <=25MB total)
          //    so even files already expired on the 10 GB server transfer P2P to the new device!
          const candidateUrls: string[] = [];
          const seenUrl = new Set<string>();
          for (let i = allMessages.length - 1; i >= 0; i -= 1) {
            const msg = allMessages[i];
            if (!msg.attachments?.length) continue;
            for (const att of msg.attachments) {
              if (!att.url || seenUrl.has(att.url)) continue;
              if (!isLocalMediaCacheableUrl(att.url)) continue;
              if (att.url.startsWith('/api/storage/file/documents/')) continue; // My Doc exempt
              seenUrl.add(att.url);
              candidateUrls.push(att.url);
            }
          }

          let transferredMedia = 0;
          let transferredBytes = 0;
          for (const url of candidateUrls) {
            if (closed || transferredBytes >= MAX_TRANSFER_MEDIA_TOTAL_BYTES) break;
            try {
              const blob = await getBlobFromLocalMedia(url);
              if (!blob || blob.size <= 0 || blob.size > MAX_TRANSFER_MEDIA_ITEM_BYTES) continue;
              if (transferredBytes + blob.size > MAX_TRANSFER_MEDIA_TOTAL_BYTES) continue;
              const bytes = new Uint8Array(await blob.arrayBuffer());
              const b64 = uint8ToBase64(bytes);
              await sendChunkedPayload(dc, 'media_item', {
                url,
                mimeType: blob.type || 'application/octet-stream',
                b64,
              });
              transferredMedia += 1;
              transferredBytes += blob.size;
              const pct = 70 + Math.round((transferredBytes / MAX_TRANSFER_MEDIA_TOTAL_BYTES) * 25);
              onProgress({
                phase: 'transferring',
                percent: Math.min(96, pct),
                messageCount: sentMessages,
                mediaCount: transferredMedia,
                convCount: sentConvIds.size,
                pairCode: signal.pairCode,
              });
            } catch {
              // skip unreadable blob
            }
          }

          // 4. Signal completion
          dc.send(
            JSON.stringify({
              t: 'done',
              messageCount: sentMessages,
              mediaCount: transferredMedia,
              convCount: sentConvIds.size,
              sourceLabel: getDeviceLabel(),
            })
          );

          onProgress({
            phase: 'done',
            percent: 100,
            messageCount: sentMessages,
            mediaCount: transferredMedia,
            convCount: sentConvIds.size,
            pairCode: signal.pairCode,
          });

          // Give channel a moment to flush final frame before closing
          window.setTimeout(() => {
            cleanup();
          }, 800);
        } catch (err) {
          onProgress({
            phase: 'error',
            percent: 0,
            messageCount: 0,
            mediaCount: 0,
            convCount: 0,
            error: (err as Error)?.message || 'Failed to stream history.',
            pairCode: signal.pairCode,
          });
          cleanup();
        }
      };
    };

    await pc.setRemoteDescription({ type: 'offer', sdp: signal.offerSdp || '' });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGatheringComplete(pc);
    if (closed) {
      cleanup();
      return cleanup;
    }

    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      'settings.syncSignal': {
        ...signal,
        status: 'answered',
        sourceSessionId: getCurrentSessionId(),
        sourceLabel: getDeviceLabel(),
        answerSdp: pc.localDescription?.sdp || answer.sdp || '',
        updatedAtMs: Date.now(),
      },
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    onProgress({
      phase: 'error',
      percent: 0,
      messageCount: 0,
      mediaCount: 0,
      convCount: 0,
      error: (err as Error)?.message || 'Could not approve sync request.',
      pairCode: signal.pairCode,
    });
    cleanup();
  }

  return cleanup;
}
