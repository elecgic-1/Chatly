import {
  collection,
  doc,
  setDoc,
  updateDoc,
  getDoc,
  getDocs,
  runTransaction,
  query,
  orderBy,
  limit,
  startAfter,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Timestamp,
  arrayUnion,
  arrayRemove,
  increment,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../firebase/config';
import type {
  ChatMessage,
  MessageAttachment,
  MessageEditEntry,
  MessagePoll,
  MessageReplyPreview,
  MessageType,
  TypingState,
} from '../../types/chatly';
import { LIMITS } from '../../utils/validation';
import { resolveOwnerUid } from '../users/accountProfilesService';

export function subscribeMessages(
  conversationId: string,
  pageSize: number,
  onData: (messages: ChatMessage[], oldestSnap: QueryDocumentSnapshot | null, hasMore: boolean) => void
): Unsubscribe {
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(pageSize)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          ...(d.data() as Omit<ChatMessage, 'id'>),
          id: d.id,
        }))
        .reverse();
      const oldest = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      onData(items, oldest, snap.docs.length >= pageSize);
    },
    (error) =>
      handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/messages`)
  );
}

export async function loadOlderMessages(
  conversationId: string,
  cursor: QueryDocumentSnapshot,
  pageSize = 30
): Promise<{ messages: ChatMessage[]; oldestSnap: QueryDocumentSnapshot | null; hasMore: boolean }> {
  const path = `conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      startAfter(cursor),
      limit(pageSize)
    );
    const snap = await getDocs(q);
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as Omit<ChatMessage, 'id'>),
        id: d.id,
      }))
      .reverse();
    const oldest = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      messages: items,
      oldestSnap: oldest,
      hasMore: snap.docs.length >= pageSize,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function sendMessage(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  participants: string[];
  content: string;
  type?: MessageType;
  attachments?: MessageAttachment[];
  poll?: MessagePoll;
  replyTo?: MessageReplyPreview;
  forwarded?: boolean;
  conversationTitle?: string;
  mentions?: string[];
  disappearingDurationSec?: number;
  viewOnce?: boolean;
}): Promise<string> {
  const trimmed = params.content.trim().slice(0, LIMITS.MESSAGE_MAX);
  const type: MessageType =
    params.type || (params.poll ? 'poll' : params.attachments?.length ? params.attachments[0].kind : 'text');
  if (!trimmed && !params.poll && (!params.attachments || params.attachments.length === 0)) {
    throw new Error('Cannot send an empty message.');
  }

  const validMentions = Array.from(
    new Set(
      (params.mentions || []).filter(
        (uid) => typeof uid === 'string' && uid !== params.senderId && params.participants.includes(uid)
      )
    )
  ).slice(0, 25);

  const messageId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 22)}`;
  const msgRef = doc(db, 'conversations', params.conversationId, 'messages', messageId);
  const convRef = doc(db, 'conversations', params.conversationId);
  const now = serverTimestamp();

  const messagePayload: Record<string, unknown> = {
    conversationId: params.conversationId,
    senderId: params.senderId,
    senderName: params.senderName.slice(0, 60),
    content: trimmed || (params.poll ? params.poll.question : ''),
    type,
    readBy: [params.senderId],
    deliveredTo: [params.senderId],
    unsent: false,
    createdAt: now,
    updatedAt: now,
  };
  if (params.attachments?.length) {
    messagePayload.attachments = params.attachments.slice(0, 5);
  }
  if (params.poll) {
    messagePayload.poll = params.poll;
  }
  if (params.replyTo) {
    messagePayload.replyTo = params.replyTo;
  }
  if (params.forwarded) {
    messagePayload.forwarded = true;
  }
  if (validMentions.length > 0) {
    messagePayload.mentions = validMentions;
  }
  if (params.disappearingDurationSec && params.disappearingDurationSec > 0) {
    messagePayload.expiresAt = Timestamp.fromMillis(
      Date.now() + params.disappearingDurationSec * 1000
    );
  }
  const hasVisualMedia = Boolean(
    params.attachments?.length &&
      params.attachments.every((att) => att.kind === 'image' || att.kind === 'video')
  );
  const isViewOnce = Boolean(params.viewOnce && hasVisualMedia);
  if (isViewOnce) {
    messagePayload.viewOnce = true;
    messagePayload.viewOnceOpenedBy = [];
  }

  const previewText = isViewOnce
    ? type === 'video'
      ? 'Sent a view-once video'
      : 'Sent a view-once photo'
    : type === 'poll'
      ? `Poll: ${params.poll?.question || trimmed}`
      : trimmed ||
        (type === 'image'
          ? 'Sent a photo'
          : type === 'video'
            ? 'Sent a video'
            : type === 'audio'
              ? 'Sent a voice message'
              : type === 'file'
                ? `Sent a file: ${params.attachments?.[0]?.name || 'Attachment'}`
                : 'Sent a message');

  const batch = writeBatch(db);
  batch.set(msgRef, messagePayload);
  batch.update(convRef, {
    lastMessageText: previewText.slice(0, 500),
    lastMessageType: type,
    lastMessageSenderId: params.senderId,
    lastMessageAt: now,
    updatedAt: now,
  });

  for (const uid of params.participants) {
    if (uid !== params.senderId) {
      batch.update(doc(db, 'conversations', params.conversationId, 'members', uid), {
        unreadCount: increment(1),
      });
    }
  }

  if (validMentions.length > 0) {
    const mentionedOwners = await Promise.all(
      validMentions.map(async (mUid) => [mUid, await resolveOwnerUid(mUid)] as const)
    );
    for (const [mentionedUid, mentionedOwnerUid] of mentionedOwners) {
      const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const safeSender = params.senderName.trim().slice(0, 40) || 'EChatly';
      const groupLabel = params.conversationTitle?.trim().slice(0, 60);
      const title = groupLabel ? `${safeSender} • ${groupLabel}` : safeSender;
      const body = (previewText || '@mention').trim().slice(0, 300) || '@mention';
      const notifDoc: Record<string, unknown> = {
        userId: mentionedUid,
        senderId: params.senderId,
        type: 'mention',
        title: title.slice(0, 120),
        content: body,
        conversationId: params.conversationId,
        isRead: false,
        createdAt: now,
      };
      if (mentionedOwnerUid && mentionedOwnerUid !== mentionedUid) {
        notifDoc.ownerUid = mentionedOwnerUid;
      }
      batch.set(doc(db, 'notifications', notifId), notifDoc);
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${params.conversationId}/messages/${messageId}`);
  }

  // Clear typing status
  setTypingStatus(params.conversationId, params.senderId, params.senderName, false).catch(() => {});

  return messageId;
}

export async function markMessagesReadAndDelivered(params: {
  conversationId: string;
  currentUid: string;
  messages: ChatMessage[];
  sendReadReceipt: boolean;
  clearUnread?: boolean;
}): Promise<void> {
  const clearUnread = params.clearUnread !== false;
  const needsDelivery = params.messages.filter(
    (m) => !m.pending && m.senderId !== params.currentUid && !m.deliveredTo?.includes(params.currentUid)
  );
  const needsRead = params.sendReadReceipt
    ? params.messages.filter(
        (m) => !m.pending && m.senderId !== params.currentUid && !m.readBy?.includes(params.currentUid)
      )
    : [];

  if (needsDelivery.length === 0 && needsRead.length === 0) {
    if (!clearUnread) return;
    try {
      await updateDoc(doc(db, 'conversations', params.conversationId, 'members', params.currentUid), {
        unreadCount: 0,
        lastReadAt: serverTimestamp(),
      });
    } catch {
      // ignore if member doc not ready
    }
    return;
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  if (clearUnread) {
    batch.update(doc(db, 'conversations', params.conversationId, 'members', params.currentUid), {
      unreadCount: 0,
      lastReadAt: now,
    });
  }

  const touched = new Set<string>();
  for (const m of [...needsDelivery, ...needsRead]) {
    if (touched.has(m.id)) continue;
    touched.add(m.id);
    const msgRef = doc(db, 'conversations', params.conversationId, 'messages', m.id);
    const updateData: Record<string, unknown> = {
      deliveredTo: arrayUnion(params.currentUid),
      updatedAt: now,
    };
    if (params.sendReadReceipt) {
      updateData.readBy = arrayUnion(params.currentUid);
    }
    batch.update(msgRef, updateData);
  }

  try {
    await batch.commit();
  } catch {
    // Non-fatal background receipt sync
  }
}

export async function editMessageContent(
  conversationId: string,
  messageId: string,
  newContent: string
): Promise<void> {
  const clean = newContent.trim().slice(0, LIMITS.MESSAGE_MAX);
  if (!clean) throw new Error('Message cannot be empty.');
  const msgRef = doc(db, 'conversations', conversationId, 'messages', messageId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(msgRef);
      if (!snap.exists()) return;
      const existing = snap.data() as ChatMessage;
      const prevContent = (existing.content || '').slice(0, LIMITS.MESSAGE_MAX);
      if (prevContent === clean) return;

      const prevHistory: MessageEditEntry[] = Array.isArray(existing.editHistory)
        ? existing.editHistory
        : [];
      const entryTs =
        existing.editedAt?.toMillis?.() ??
        existing.createdAt?.toMillis?.() ??
        Date.now();
      const nextHistory = [
        ...prevHistory,
        { content: prevContent, editedAt: entryTs },
      ].slice(-20);

      const now = serverTimestamp();
      tx.update(msgRef, {
        content: clean,
        editHistory: nextHistory,
        editedAt: now,
        updatedAt: now,
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function unsendMessage(
  conversationId: string,
  messageId: string,
  isLatestMessage = false
): Promise<void> {
  const now = serverTimestamp();
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
      content: 'This message was unsent.',
      unsent: true,
      updatedAt: now,
    });
    if (isLatestMessage) {
      await updateDoc(doc(db, 'conversations', conversationId), {
        lastMessageText: 'Message unsent',
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function voteInPoll(params: {
  conversationId: string;
  messageId: string;
  optionId: string;
  uid: string;
}): Promise<void> {
  const msgRef = doc(db, 'conversations', params.conversationId, 'messages', params.messageId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(msgRef);
      if (!snap.exists()) return;
      const data = snap.data() as ChatMessage;
      const poll = data.poll;
      if (!poll || !Array.isArray(poll.options)) return;

      const targetOpt = poll.options.find((o) => o.id === params.optionId);
      if (!targetOpt) return;
      const alreadyVotedTarget = targetOpt.votes.includes(params.uid);

      const nextOptions = poll.options.map((opt) => {
        const currentVotes = Array.isArray(opt.votes) ? opt.votes : [];
        if (opt.id === params.optionId) {
          return {
            ...opt,
            votes: alreadyVotedTarget
              ? currentVotes.filter((v) => v !== params.uid)
              : Array.from(new Set([...currentVotes, params.uid])),
          };
        }
        if (!poll.allowMultiple && !alreadyVotedTarget) {
          return {
            ...opt,
            votes: currentVotes.filter((v) => v !== params.uid),
          };
        }
        return opt;
      });

      tx.update(msgRef, {
        poll: {
          ...poll,
          options: nextOptions,
        },
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `conversations/${params.conversationId}/messages/${params.messageId}`
    );
  }
}

export async function sendCallLogMessage(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  summary: string;
}): Promise<void> {
  try {
    const convSnap = await getDoc(doc(db, 'conversations', params.conversationId));
    if (!convSnap.exists()) return;
    const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 22)}`;
    const now = serverTimestamp();
    const batch = writeBatch(db);
    batch.set(doc(db, 'conversations', params.conversationId, 'messages', msgId), {
      conversationId: params.conversationId,
      senderId: params.senderId,
      senderName: params.senderName.slice(0, 60),
      content: params.summary.slice(0, 300),
      type: 'call',
      readBy: [params.senderId],
      deliveredTo: [params.senderId],
      unsent: false,
      createdAt: now,
      updatedAt: now,
    });
    batch.update(doc(db, 'conversations', params.conversationId), {
      lastMessageText: params.summary.slice(0, 300),
      lastMessageType: 'call',
      lastMessageSenderId: params.senderId,
      lastMessageAt: now,
      updatedAt: now,
    });
    await batch.commit();
  } catch {
    // Non-fatal call log
  }
}

export async function deleteMessageForMe(
  conversationId: string,
  messageId: string,
  uid: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
      deletedFor: arrayUnion(uid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function toggleMessageReaction(params: {
  conversationId: string;
  messageId: string;
  emoji: string;
  uid: string;
  currentReactions?: Record<string, string[]>;
}): Promise<void> {
  const existingUsers = params.currentReactions?.[params.emoji] || [];
  const hasReacted = existingUsers.includes(params.uid);
  const fieldPath = `reactions.${params.emoji}`;

  try {
    await updateDoc(doc(db, 'conversations', params.conversationId, 'messages', params.messageId), {
      [fieldPath]: hasReacted ? arrayRemove(params.uid) : arrayUnion(params.uid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `conversations/${params.conversationId}/messages/${params.messageId}`
    );
  }
}

export async function setTypingStatus(
  conversationId: string,
  uid: string,
  displayName: string,
  isTyping: boolean
): Promise<void> {
  try {
    await setDoc(doc(db, 'conversations', conversationId, 'typing', uid), {
      uid,
      displayName: displayName.slice(0, 60),
      isTyping,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal ephemeral indicator
  }
}

export function subscribeTypingStates(
  conversationId: string,
  currentUid: string,
  onData: (typingUsers: TypingState[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'conversations', conversationId, 'typing'), limit(20)),
    (snap) => {
      const nowMs = Date.now();
      const active = snap.docs
        .map((d) => d.data() as TypingState)
        .filter((t) => {
          if (t.uid === currentUid || !t.isTyping) return false;
          const tsMs = t.updatedAt?.toMillis?.() ?? nowMs;
          return nowMs - tsMs < 10000;
        });
      onData(active);
    },
    () => {
      onData([]);
    }
  );
}

export async function markViewOnceOpened(
  conversationId: string,
  messageId: string,
  uid: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
      viewOnceOpenedBy: arrayUnion(uid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `conversations/${conversationId}/messages/${messageId}`
    );
  }
}
