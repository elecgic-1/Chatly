// Zalo-style persistent local media vault:
// - Desktop (Electron): stores files in userData/media-cache/ via safe IPC
// - Web (Browser): stores blobs persistently in IndexedDB (echatly_local_media_v1)
// Allows viewed & sent images/videos/files/voice notes to stay accessible on
// this device even after the 10 GB Backblaze B2 server auto-deletes old files.

const DB_NAME = 'echatly_local_media_v1';
const STORE_NAME = 'files';
const AUTO_SAVE_KEY = 'chatly_auto_save_local_media';
export const MAX_LOCAL_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB cap per cached item

interface LocalMediaRecord {
  key: string;
  blob: Blob;
  mimeType: string;
  size: number;
  savedAt: number;
}

export interface LocalMediaStats {
  bytes: number;
  count: number;
  backend: 'desktop' | 'web';
  dir?: string;
}

export function getAutoSaveLocalMedia(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_SAVE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true; // enabled by default (Zalo-style)
  } catch {
    return true;
  }
}

export function setAutoSaveLocalMedia(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_SAVE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function isLocalMediaCacheableUrl(url?: string | null): boolean {
  if (!url) return false;
  return (
    url.startsWith('/api/storage/file/conversations/') ||
    url.startsWith('/api/storage/file/documents/') ||
    url.startsWith('fsfile://')
  );
}

export function hasDesktopLocalMediaVault(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.chatlyDesktop?.localMediaSave === 'function' &&
    typeof window.chatlyDesktop?.localMediaGet === 'function'
  );
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => resolve(null);
      } catch {
        dbPromise = null;
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function saveBlobToLocalMedia(
  url: string,
  blob: Blob,
  mimeType?: string
): Promise<boolean> {
  if (!isLocalMediaCacheableUrl(url)) return false;
  if (!getAutoSaveLocalMedia()) return false;
  if (!blob || blob.size <= 0 || blob.size > MAX_LOCAL_MEDIA_BYTES) return false;

  const cleanMime = (mimeType || blob.type || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .slice(0, 120);

  if (hasDesktopLocalMediaVault()) {
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const ok = await window.chatlyDesktop!.localMediaSave!(url, buf, cleanMime);
      if (ok) return true;
    } catch {
      // fall through to IndexedDB if Desktop IPC fails
    }
  }

  const db = await openMediaDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: LocalMediaRecord = {
        key: url,
        blob,
        mimeType: cleanMime,
        size: blob.size,
        savedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getBlobFromLocalMedia(url: string): Promise<Blob | null> {
  if (!isLocalMediaCacheableUrl(url)) return null;

  if (hasDesktopLocalMediaVault()) {
    try {
      const rec = await window.chatlyDesktop!.localMediaGet!(url);
      if (rec && rec.bytes && rec.bytes.byteLength > 0) {
        const copy = new Uint8Array(rec.bytes);
        return new Blob([copy], { type: rec.mimeType || 'application/octet-stream' });
      }
    } catch {
      // fall through to IndexedDB
    }
  }

  const db = await openMediaDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(url);
      req.onsuccess = () => {
        const result = req.result as LocalMediaRecord | undefined;
        if (result?.blob && result.blob.size > 0) {
          resolve(result.blob);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getLocalMediaStats(): Promise<LocalMediaStats> {
  if (hasDesktopLocalMediaVault() && typeof window.chatlyDesktop?.localMediaStats === 'function') {
    try {
      const stats = await window.chatlyDesktop.localMediaStats();
      return {
        bytes: stats?.bytes || 0,
        count: stats?.count || 0,
        backend: 'desktop',
        dir: stats?.dir || undefined,
      };
    } catch {
      // fall through to IndexedDB
    }
  }

  const db = await openMediaDb();
  if (!db) {
    return { bytes: 0, count: 0, backend: 'web' };
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      let bytes = 0;
      let count = 0;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as Partial<LocalMediaRecord>;
          bytes += typeof val.size === 'number' ? val.size : val.blob?.size || 0;
          count += 1;
          cursor.continue();
        } else {
          resolve({ bytes, count, backend: 'web' });
        }
      };
      req.onerror = () => resolve({ bytes: 0, count: 0, backend: 'web' });
    } catch {
      resolve({ bytes: 0, count: 0, backend: 'web' });
    }
  });
}

export async function clearLocalMediaVault(): Promise<LocalMediaStats> {
  if (hasDesktopLocalMediaVault() && typeof window.chatlyDesktop?.localMediaClear === 'function') {
    try {
      await window.chatlyDesktop.localMediaClear();
    } catch {
      // continue to also clear IndexedDB fallback if anything was stored there
    }
  }

  const db = await openMediaDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return getLocalMediaStats();
}

export async function openLocalMediaFolder(): Promise<boolean> {
  if (typeof window !== 'undefined' && typeof window.chatlyDesktop?.localMediaOpenFolder === 'function') {
    try {
      return await window.chatlyDesktop.localMediaOpenFolder();
    } catch {
      return false;
    }
  }
  return false;
}
