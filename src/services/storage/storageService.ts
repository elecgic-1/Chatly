import {
  ref,
  uploadBytesResumable,
  getDownloadURL,
  type UploadTask,
} from 'firebase/storage';
import { auth, storage } from '../firebase/config';
import {
  ALLOWED_AUDIO_TYPES,
  ALLOWED_FILE_TYPES,
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  LIMITS,
  compressImageFile,
} from '../../utils/validation';
import { isPreviewableTextFile } from '../../utils/textFilePreview';
import {
  MAX_FIRESTORE_FILE_BYTES,
  uploadFileToFirestore,
  warmLocalMediaCache,
} from './firestoreFileStore';
import type { MessageAttachment } from '../../types/chatly';

// Fail fast if Firebase Storage bucket is unprovisioned on Spark plan
storage.maxUploadRetryTime = 2500;
storage.maxOperationRetryTime = 2500;

const STORAGE_UNAVAILABLE_KEY = 'chatly_fb_storage_unavailable';
let firebaseStorageUnavailable =
  typeof window !== 'undefined' && sessionStorage.getItem(STORAGE_UNAVAILABLE_KEY) === '1';

function markFirebaseStorageUnavailable() {
  firebaseStorageUnavailable = true;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(STORAGE_UNAVAILABLE_KEY, '1');
    } catch {
      // ignore storage quota errors
    }
  }
}

let b2CapabilityPromise: Promise<boolean> | null = null;
let b2RuntimeUnavailable = false;

async function isB2BackendAvailable(): Promise<boolean> {
  if (b2RuntimeUnavailable) return false;
  if (!b2CapabilityPromise) {
    b2CapabilityPromise = fetch('/api/system/capabilities', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { b2Configured?: boolean } | null) => Boolean(data?.b2Configured))
      .catch(() => false);
  }
  return b2CapabilityPromise;
}

function uploadFileToB2(params: {
  file: File;
  folder: 'conversations' | 'avatars' | 'groups' | 'documents';
  mimeType: string;
  onProgress?: (percent: number) => void;
}): { promise: Promise<{ url: string; storagePath: string; size: number; mimeType: string }>; cancel: () => void } {
  let xhr: XMLHttpRequest | null = null;
  let cancelled = false;

  const promise = (async () => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Authentication required to upload files.');
    }
    const idToken = await user.getIdToken();
    if (cancelled) {
      throw new Error('Upload cancelled.');
    }

    return new Promise<{ url: string; storagePath: string; size: number; mimeType: string }>(
      (resolve, reject) => {
        xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/storage/upload', true);
        xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
        xhr.setRequestHeader('X-Upload-Folder', params.folder);
        xhr.setRequestHeader('X-File-Name', encodeURIComponent(params.file.name || 'attachment'));
        xhr.setRequestHeader('X-File-Type', params.mimeType || 'application/octet-stream');

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            params.onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
          }
        };

        xhr.onload = () => {
          if (xhr && xhr.status >= 200 && xhr.status < 300) {
            try {
              const json = JSON.parse(xhr.responseText) as {
                url?: string;
                storagePath?: string;
                size?: number;
                mimeType?: string;
              };
              if (!json.url) {
                reject(new Error('Upload succeeded without a file URL.'));
                return;
              }
              params.onProgress?.(100);
              resolve({
                url: json.url,
                storagePath: json.storagePath || `b2:${params.folder}`,
                size: typeof json.size === 'number' ? json.size : params.file.size,
                mimeType: json.mimeType || params.mimeType,
              });
            } catch {
              reject(new Error('Invalid upload response from server.'));
            }
            return;
          }
          if (xhr?.status === 503) {
            b2RuntimeUnavailable = true;
          }
          let msg = `Upload failed (${xhr?.status || 0}).`;
          try {
            const errJson = JSON.parse(xhr?.responseText || '{}') as { message?: string };
            if (errJson?.message) msg = errJson.message;
          } catch {
            // keep default message
          }
          reject(Object.assign(new Error(msg), { status: xhr?.status || 0 }));
        };

        xhr.onerror = () => reject(new Error('Network error while uploading file.'));
        xhr.onabort = () => reject(new Error('Upload cancelled.'));
        xhr.send(params.file);
      }
    );
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      xhr?.abort();
    },
  };
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  weba: 'audio/webm',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  json: 'application/json',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
};

export function resolveAttachmentMimeType(file: File): string {
  const rawType = (file.type || '').split(';')[0].toLowerCase().trim();
  if (rawType === 'application/x-zip-compressed') {
    return 'application/zip';
  }
  if (rawType && ALLOWED_FILE_TYPES.includes(rawType)) {
    return rawType;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext && EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }
  if (isPreviewableTextFile(file.name, rawType)) {
    return 'text/plain';
  }
  return rawType;
}

export interface UploadHandle {
  promise: Promise<MessageAttachment>;
  cancel: () => void;
}

export function validateAttachmentFile(file: File): {
  kind: 'image' | 'video' | 'file' | 'audio';
  mimeType: string;
} {
  const mimeType = resolveAttachmentMimeType(file).split(';')[0].trim();
  if (!ALLOWED_FILE_TYPES.includes(mimeType)) {
    throw new Error(
      `Unsupported file type (${file.type || file.name.split('.').pop() || 'unknown'}). Allowed: Images, Videos, Audio, PDF, Office docs, Plain text & code files (TXT, PY, CPP, C, JS, TS, JSON, MD...), and Archives (ZIP, RAR, 7Z).`
    );
  }
  if (ALLOWED_IMAGE_TYPES.includes(mimeType)) {
    if (file.size > LIMITS.MAX_IMAGE_BYTES) {
      throw new Error('Images must be 10 MB or smaller.');
    }
    return { kind: 'image', mimeType };
  }
  if (ALLOWED_VIDEO_TYPES.includes(mimeType)) {
    if (file.size > LIMITS.MAX_VIDEO_BYTES) {
      throw new Error('Videos must be 20 MB or smaller.');
    }
    return { kind: 'video', mimeType };
  }
  if (ALLOWED_AUDIO_TYPES.includes(mimeType)) {
    if (file.size > LIMITS.MAX_AUDIO_BYTES) {
      throw new Error('Voice messages must be 15 MB or smaller.');
    }
    return { kind: 'audio', mimeType };
  }
  if (file.size > LIMITS.MAX_FILE_BYTES) {
    throw new Error('Files must be 20 MB or smaller.');
  }
  return { kind: 'file', mimeType };
}

function shouldFallbackToFirestore(error: unknown): boolean {
  const code = (error as { code?: string })?.code || '';
  if (code === 'storage/canceled') return false;
  if (code.startsWith('storage/')) return true;
  const message = ((error as Error)?.message || '').toLowerCase();
  return (
    message.includes('cors') ||
    message.includes('network') ||
    message.includes('unauthorized') ||
    message.includes('retry') ||
    message.includes('unknown')
  );
}

export function uploadChatAttachment(params: {
  conversationId: string;
  senderUid: string;
  file: File;
  durationSec?: number;
  onProgress?: (percent: number) => void;
}): UploadHandle {
  const { kind, mimeType } = validateAttachmentFile(params.file);
  let activeTask: UploadTask | null = null;
  let cancelB2: (() => void) | null = null;
  let cancelled = false;

  const promise = (async (): Promise<MessageAttachment> => {
    const preparedFile = kind === 'image' ? await compressImageFile(params.file) : params.file;
    const effectiveMime = kind === 'image' ? preparedFile.type || mimeType : mimeType;
    if (cancelled) {
      throw new Error('Upload cancelled.');
    }

    // 0. Prefer Backblaze B2 backend proxy when configured (free 10 GB, zero Firebase Storage cost)
    if (await isB2BackendAvailable()) {
      const b2Handle = uploadFileToB2({
        file: preparedFile,
        folder: 'conversations',
        mimeType: effectiveMime,
        onProgress: params.onProgress,
      });
      cancelB2 = b2Handle.cancel;
      try {
        const uploaded = await b2Handle.promise;
        warmLocalMediaCache(uploaded.url, preparedFile, uploaded.mimeType || effectiveMime);
        return {
          url: uploaded.url,
          name: params.file.name,
          size: uploaded.size,
          mimeType: uploaded.mimeType || effectiveMime,
          storagePath: uploaded.storagePath,
          kind,
          ...(typeof params.durationSec === 'number' ? { durationSec: params.durationSec } : {}),
        };
      } catch (err) {
        if (cancelled || (err as Error)?.message === 'Upload cancelled.') {
          throw err;
        }
        const status = (err as { status?: number })?.status || 0;
        if (status !== 503) {
          throw err;
        }
      } finally {
        cancelB2 = null;
      }
    }

    const safeName = preparedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `conversations/${params.conversationId}/${params.senderUid}/${Date.now()}_${safeName}`;

    // 1. Try Firebase Storage first if available
    if (!firebaseStorageUnavailable) {
      try {
        const storageRef = ref(storage, storagePath);
        const result = await new Promise<MessageAttachment>((resolve, reject) => {
          activeTask = uploadBytesResumable(storageRef, preparedFile, {
            contentType: effectiveMime,
          });

          activeTask.on(
            'state_changed',
            (snapshot) => {
              const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
              params.onProgress?.(pct);
            },
            (error) => reject(error),
            async () => {
              try {
                const url = await getDownloadURL(activeTask!.snapshot.ref);
                resolve({
                  url,
                  name: params.file.name,
                  size: preparedFile.size,
                  mimeType: effectiveMime,
                  storagePath,
                  kind,
                  ...(typeof params.durationSec === 'number' ? { durationSec: params.durationSec } : {}),
                });
              } catch (err) {
                reject(err);
              }
            }
          );
        });
        return result;
      } catch (err) {
        if (cancelled || (err as Error)?.message === 'Upload cancelled.') {
          throw err;
        }
        if (!shouldFallbackToFirestore(err)) {
          throw err;
        }
        markFirebaseStorageUnavailable();
      }
    }

    // 2. Durable Firestore chunked storage (survives Render sleep & restarts permanently!)
    const ownerUid = auth.currentUser?.uid || params.senderUid;
    if (preparedFile.size > MAX_FIRESTORE_FILE_BYTES) {
      throw new Error(
        `Files must be ${Math.round(MAX_FIRESTORE_FILE_BYTES / (1024 * 1024))} MB or smaller.`
      );
    }

    const uploaded = await uploadFileToFirestore({
      file: preparedFile,
      ownerUid,
      folder: 'conversations',
      conversationId: params.conversationId,
      mimeType: effectiveMime,
      onProgress: params.onProgress,
      isCancelled: () => cancelled,
    });

    return {
      url: uploaded.url,
      name: params.file.name,
      size: uploaded.size,
      mimeType: uploaded.mimeType || effectiveMime,
      storagePath: uploaded.storagePath,
      kind,
      ...(typeof params.durationSec === 'number' ? { durationSec: params.durationSec } : {}),
    };
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      cancelB2?.();
      activeTask?.cancel();
    },
  };
}

export async function uploadUserAvatar(
  uid: string,
  file: File,
  maxDimension = 512
): Promise<string> {
  const mimeType = resolveAttachmentMimeType(file);
  if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
    throw new Error('Avatar must be JPG, PNG, WEBP, or GIF.');
  }
  if (file.size > LIMITS.MAX_IMAGE_BYTES) {
    throw new Error('Avatar image must be 10 MB or smaller.');
  }
  const compressed = await compressImageFile(file, maxDimension, 0.86);
  const effectiveMime = compressed.type || mimeType;

  if (await isB2BackendAvailable()) {
    try {
      const uploaded = await uploadFileToB2({
        file: compressed,
        folder: 'avatars',
        mimeType: effectiveMime,
      }).promise;
      return uploaded.url;
    } catch (err) {
      if ((err as { status?: number })?.status !== 503) {
        throw err;
      }
    }
  }

  if (!firebaseStorageUnavailable) {
    try {
      const storageRef = ref(storage, `avatars/${uid}/avatar_${Date.now()}.webp`);
      const task = uploadBytesResumable(storageRef, compressed, { contentType: effectiveMime });
      await task;
      return getDownloadURL(task.snapshot.ref);
    } catch (err) {
      if (!shouldFallbackToFirestore(err)) {
        throw err;
      }
      markFirebaseStorageUnavailable();
    }
  }

  const uploaded = await uploadFileToFirestore({
    file: compressed,
    ownerUid: auth.currentUser?.uid || uid,
    folder: 'avatars',
    mimeType: effectiveMime,
  });
  return uploaded.url;
}

export async function uploadGroupAvatar(
  conversationId: string,
  file: File,
  maxDimension = 512
): Promise<string> {
  const mimeType = resolveAttachmentMimeType(file);
  if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
    throw new Error('Group photo must be JPG, PNG, WEBP, or GIF.');
  }
  if (file.size > LIMITS.MAX_IMAGE_BYTES) {
    throw new Error('Group photo must be 10 MB or smaller.');
  }
  const compressed = await compressImageFile(file, maxDimension, 0.86);
  const effectiveMime = compressed.type || mimeType;

  if (await isB2BackendAvailable()) {
    try {
      const uploaded = await uploadFileToB2({
        file: compressed,
        folder: 'groups',
        mimeType: effectiveMime,
      }).promise;
      return uploaded.url;
    } catch (err) {
      if ((err as { status?: number })?.status !== 503) {
        throw err;
      }
    }
  }

  if (!firebaseStorageUnavailable) {
    try {
      const storageRef = ref(storage, `groups/${conversationId}/group_${Date.now()}.webp`);
      const task = uploadBytesResumable(storageRef, compressed, { contentType: effectiveMime });
      await task;
      return getDownloadURL(task.snapshot.ref);
    } catch (err) {
      if (!shouldFallbackToFirestore(err)) {
        throw err;
      }
      markFirebaseStorageUnavailable();
    }
  }

  const uploaded = await uploadFileToFirestore({
    file: compressed,
    ownerUid: auth.currentUser?.uid || '',
    folder: 'groups',
    conversationId,
    mimeType: effectiveMime,
  });
  return uploaded.url;
}

export function uploadPersonalDocumentFile(params: {
  file: File;
  ownerUid: string;
  conversationId: string;
  onProgress?: (percent: number) => void;
}): UploadHandle {
  const { kind, mimeType } = validateAttachmentFile(params.file);
  let cancelB2: (() => void) | null = null;
  let cancelled = false;

  const promise = (async (): Promise<MessageAttachment> => {
    const preparedFile = kind === 'image' ? await compressImageFile(params.file, 1600, 0.86) : params.file;
    const effectiveMime = kind === 'image' ? preparedFile.type || mimeType : mimeType;
    if (cancelled) {
      throw new Error('Upload cancelled.');
    }

    if (await isB2BackendAvailable()) {
      const b2Handle = uploadFileToB2({
        file: preparedFile,
        folder: 'documents',
        mimeType: effectiveMime,
        onProgress: params.onProgress,
      });
      cancelB2 = b2Handle.cancel;
      try {
        const uploaded = await b2Handle.promise;
        warmLocalMediaCache(uploaded.url, preparedFile, uploaded.mimeType || effectiveMime);
        return {
          url: uploaded.url,
          name: params.file.name,
          size: uploaded.size,
          mimeType: uploaded.mimeType || effectiveMime,
          storagePath: uploaded.storagePath,
          kind,
        };
      } catch (err) {
        if (cancelled || (err as Error)?.message === 'Upload cancelled.') {
          throw err;
        }
        const status = (err as { status?: number })?.status || 0;
        if (status !== 503) {
          throw err;
        }
      } finally {
        cancelB2 = null;
      }
    }

    // Fallback to chunked Firestore storage only if B2 is unavailable
    const effectiveOwner = auth.currentUser?.uid || params.ownerUid;
    if (preparedFile.size > MAX_FIRESTORE_FILE_BYTES) {
      throw new Error(
        `Files must be ${Math.round(MAX_FIRESTORE_FILE_BYTES / (1024 * 1024))} MB or smaller when cloud storage is unavailable.`
      );
    }

    const uploaded = await uploadFileToFirestore({
      file: preparedFile,
      ownerUid: effectiveOwner,
      folder: 'conversations',
      conversationId: params.conversationId,
      mimeType: effectiveMime,
      onProgress: params.onProgress,
      isCancelled: () => cancelled,
    });

    return {
      url: uploaded.url,
      name: params.file.name,
      size: uploaded.size,
      mimeType: uploaded.mimeType || effectiveMime,
      storagePath: uploaded.storagePath,
      kind,
    };
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      cancelB2?.();
    },
  };
}

export async function deleteB2DocumentFile(url: string): Promise<boolean> {
  if (!url || !url.startsWith('/api/storage/file/documents/')) {
    return false;
  }
  const user = auth.currentUser;
  if (!user) return false;
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!resp.ok) return false;
    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}
