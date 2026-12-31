import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { deleteB2DocumentFile } from '../storage/storageService';
import type { ChatMessage, MessageAttachment, MessageType } from '../../types/chatly';

export const MY_DOC_QUOTA_BYTES = 100 * 1024 * 1024; // 100 MB per user
export const MY_DOC_RETENTION_DAYS = 180;
export const MY_DOC_RETENTION_MS = MY_DOC_RETENTION_DAYS * 86_400_000;

export function getMyDocumentConvId(uid: string): string {
  return `mydoc_${uid}`;
}

export function isMyDocumentConversationId(conversationId?: string | null): boolean {
  return Boolean(conversationId && conversationId.startsWith('mydoc_'));
}

export function calculateUsedBytes(items: ChatMessage[], nowMs = Date.now()): number {
  let total = 0;
  for (const item of items) {
    if (item.unsent) continue;
    const expMs = item.expiresAt?.toMillis?.();
    if (typeof expMs === 'number' && expMs <= nowMs) continue;
    for (const att of item.attachments || []) {
      if (typeof att.size === 'number' && att.size > 0) {
        total += att.size;
      }
    }
  }
  return total;
}

export function getRemainingDays(item: ChatMessage, nowMs = Date.now()): number {
  const expMs = item.expiresAt?.toMillis?.();
  if (typeof expMs === 'number') {
    return Math.max(0, Math.ceil((expMs - nowMs) / 86_400_000));
  }
  const createdMs = item.createdAt?.toMillis?.() ?? nowMs;
  return Math.max(0, Math.ceil((createdMs + MY_DOC_RETENTION_MS - nowMs) / 86_400_000));
}

export function isDocumentExpired(item: ChatMessage, nowMs = Date.now()): boolean {
  const expMs = item.expiresAt?.toMillis?.();
  if (typeof expMs === 'number') {
    return expMs <= nowMs;
  }
  return false;
}

export async function ensureMyDocumentConversation(
  uid: string,
  ownerUid?: string
): Promise<string> {
  const convId = getMyDocumentConvId(uid);
  const convRef = doc(db, 'conversations', convId);

  let exists = false;
  try {
    const snap = await getDoc(convRef);
    exists = snap.exists();
  } catch {
    // Non-existent doc triggers permission-denied on allow get because resource.data is null
    exists = false;
  }

  if (!exists) {
    const ownerUids = ownerUid && ownerUid !== uid ? [uid, ownerUid] : [uid];
    await setDoc(convRef, {
      type: 'group',
      directKey: convId,
      participants: [uid],
      ownerUids,
      adminIds: [uid],
      groupName: 'My Document',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const memberRef = doc(db, 'conversations', convId, 'members', uid);
  let memberExists = false;
  try {
    const mSnap = await getDoc(memberRef);
    memberExists = mSnap.exists();
  } catch {
    memberExists = false;
  }

  if (!memberExists) {
    await setDoc(memberRef, {
      uid,
      role: 'admin',
      muted: true,
      unreadCount: 0,
      joinedAt: serverTimestamp(),
    }).catch(() => {});
  }

  return convId;
}

export function subscribeMyDocuments(
  uid: string,
  onData: (items: ChatMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const convId = getMyDocumentConvId(uid);
  const q = query(
    collection(db, 'conversations', convId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          ...(d.data() as Omit<ChatMessage, 'id'>),
          id: d.id,
        }))
        .filter((m) => !m.unsent);
      onData(items);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function addMyDocumentNote(params: {
  uid: string;
  displayName: string;
  content: string;
  ownerUid?: string;
}): Promise<string> {
  const cleanContent = params.content.trim().slice(0, 4000);
  if (!cleanContent) {
    throw new Error('Content cannot be empty.');
  }
  const convId = await ensureMyDocumentConversation(params.uid, params.ownerUid);
  const msgRef = doc(collection(db, 'conversations', convId, 'messages'));
  const expiresAt = Timestamp.fromMillis(Date.now() + MY_DOC_RETENTION_MS);

  await setDoc(msgRef, {
    conversationId: convId,
    senderId: params.uid,
    senderName: (params.displayName || 'Me').slice(0, 60),
    content: cleanContent,
    type: 'text' satisfies MessageType,
    readBy: [params.uid],
    deliveredTo: [params.uid],
    unsent: false,
    expiresAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return msgRef.id;
}

export async function addMyDocumentAttachment(params: {
  uid: string;
  displayName: string;
  attachment: MessageAttachment;
  caption?: string;
  ownerUid?: string;
}): Promise<string> {
  const convId = await ensureMyDocumentConversation(params.uid, params.ownerUid);
  const msgRef = doc(collection(db, 'conversations', convId, 'messages'));
  const expiresAt = Timestamp.fromMillis(Date.now() + MY_DOC_RETENTION_MS);
  const msgType: MessageType =
    params.attachment.kind === 'image'
      ? 'image'
      : params.attachment.kind === 'video'
        ? 'video'
        : params.attachment.kind === 'audio'
          ? 'audio'
          : 'file';

  await setDoc(msgRef, {
    conversationId: convId,
    senderId: params.uid,
    senderName: (params.displayName || 'Me').slice(0, 60),
    content: (params.caption || '').trim().slice(0, 4000),
    type: msgType,
    attachments: [params.attachment],
    readBy: [params.uid],
    deliveredTo: [params.uid],
    unsent: false,
    expiresAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return msgRef.id;
}

export async function deleteMyDocumentItem(params: {
  uid: string;
  item: ChatMessage;
}): Promise<void> {
  const convId = getMyDocumentConvId(params.uid);
  const attachments = params.item.attachments || [];

  // Delete backing Backblaze B2 objects (best-effort; never block removing the entry)
  await Promise.allSettled(
    attachments
      .filter((att) => att.url && att.url.startsWith('/api/storage/file/documents/'))
      .map((att) => deleteB2DocumentFile(att.url))
  );

  const msgRef = doc(db, 'conversations', convId, 'messages', params.item.id);
  try {
    await deleteDoc(msgRef);
  } catch {
    // Fallback if delete fails for any reason
    await updateDoc(msgRef, {
      content: '',
      unsent: true,
      updatedAt: serverTimestamp(),
    });
  }
}

export async function cleanupExpiredMyDocuments(
  uid: string,
  items: ChatMessage[]
): Promise<number> {
  const nowMs = Date.now();
  const expired = items.filter((item) => isDocumentExpired(item, nowMs));
  if (expired.length === 0) return 0;

  const removed = [];
  for (const item of expired.slice(0, 20)) {
    try {
      await deleteMyDocumentItem({ uid, item });
      removed.push(item.id);
    } catch {
      // Ignore individual cleanup failures and retry next session
    }
  }
  return removed.length;
}

export async function getMyDocumentUsedBytes(uid: string): Promise<number> {
  const convId = getMyDocumentConvId(uid);
  try {
    const snap = await getDocs(
      query(
        collection(db, 'conversations', convId, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(500)
      )
    );
    const items = snap.docs.map((d) => ({
      ...(d.data() as Omit<ChatMessage, 'id'>),
      id: d.id,
    }));
    return calculateUsedBytes(items);
  } catch {
    return 0;
  }
}

export async function saveMessageToMyDocument(params: {
  uid: string;
  displayName: string;
  ownerUid?: string;
  message: ChatMessage;
}): Promise<string> {
  const { uid, displayName, ownerUid, message } = params;
  await ensureMyDocumentConversation(uid, ownerUid);
  const att = message.attachments?.[0];

  if (att) {
    const used = await getMyDocumentUsedBytes(uid);
    if (used + (att.size || 0) > MY_DOC_QUOTA_BYTES) {
      throw new Error('MY_DOC_QUOTA_EXCEEDED');
    }
    return addMyDocumentAttachment({
      uid,
      displayName,
      attachment: att,
      caption: message.content || '',
      ownerUid,
    });
  }

  return addMyDocumentNote({
    uid,
    displayName,
    content: message.content || '',
    ownerUid,
  });
}
