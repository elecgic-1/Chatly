import {
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../firebase/config';
import type {
  ChatThemeId,
  Conversation,
  ConversationLabel,
  ConversationMember,
  DisappearingDurationSec,
  GroupInviteRecord,
} from '../../types/chatly';
import { LIMITS } from '../../utils/validation';
import { checkAreFriends } from '../friends/friendService';
import { resolveOwnerUid, resolveOwnerUids } from '../users/accountProfilesService';

export async function getOrCreateDirectConversation(
  currentUid: string,
  targetUid: string
): Promise<string> {
  if (currentUid === targetUid) {
    throw new Error('Cannot start a direct chat with yourself.');
  }
  const sorted = [currentUid, targetUid].sort();
  const directKey = `${sorted[0]}_${sorted[1]}`;
  const conversationId = `dm_${directKey}`;
  const convRef = doc(db, 'conversations', conversationId);

  try {
    const existing = await getDoc(convRef);
    if (existing.exists()) {
      return conversationId;
    }
  } catch {
    // Doc might not exist yet -> proceed to create
  }

  const now = serverTimestamp();
  const ownerUids = await resolveOwnerUids(sorted);
  try {
    await setDoc(convRef, {
      type: 'direct',
      directKey,
      participants: sorted,
      ownerUids,
      adminIds: sorted,
      createdBy: currentUid,
      lastMessageText: '',
      lastMessageType: 'text',
      lastMessageSenderId: '',
      createdAt: now,
      updatedAt: now,
    });

    const batch = writeBatch(db);
    for (const uid of sorted) {
      batch.set(doc(db, 'conversations', conversationId, 'members', uid), {
        uid,
        role: 'admin',
        muted: false,
        unreadCount: 0,
        joinedAt: now,
      });
    }
    await batch.commit();
    return conversationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${conversationId}`);
  }
}

export async function createGroupConversation(params: {
  creatorUid: string;
  creatorName: string;
  groupName: string;
  memberUids: string[];
  groupAvatar?: string;
}): Promise<string> {
  const cleanName = params.groupName.trim().slice(0, LIMITS.GROUP_NAME_MAX);
  if (!cleanName) {
    throw new Error('Group name is required.');
  }

  const uniqueParticipants = Array.from(new Set([params.creatorUid, ...params.memberUids])).slice(0, 50);
  if (uniqueParticipants.length < 2) {
    throw new Error('Please select at least 1 other member for a group chat.');
  }

  const otherUids = uniqueParticipants.filter((uid) => uid !== params.creatorUid);
  const friendChecks = await Promise.all(
    otherUids.map((uid) => checkAreFriends(params.creatorUid, uid))
  );
  if (friendChecks.some((ok) => !ok)) {
    throw new Error('NOT_FRIENDS_GROUP_ADD');
  }

  const conversationId = `grp_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const convRef = doc(db, 'conversations', conversationId);
  const now = serverTimestamp();
  const ownerUids = await resolveOwnerUids(uniqueParticipants);

  const payload: Record<string, unknown> = {
    type: 'group',
    participants: uniqueParticipants,
    ownerUids,
    adminIds: [params.creatorUid],
    groupName: cleanName,
    createdBy: params.creatorUid,
    lastMessageText: `${params.creatorName} created the group "${cleanName}"`,
    lastMessageType: 'system',
    lastMessageSenderId: params.creatorUid,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  };
  if (params.groupAvatar) {
    payload.groupAvatar = params.groupAvatar.slice(0, 1000);
  }

  try {
    await setDoc(convRef, payload);

    const batch = writeBatch(db);
    for (const uid of uniqueParticipants) {
      batch.set(doc(db, 'conversations', conversationId, 'members', uid), {
        uid,
        role: uid === params.creatorUid ? 'admin' : 'member',
        muted: false,
        unreadCount: uid === params.creatorUid ? 0 : 1,
        joinedAt: now,
      });
    }

    const sysMsgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    batch.set(doc(db, 'conversations', conversationId, 'messages', sysMsgId), {
      conversationId,
      senderId: params.creatorUid,
      senderName: params.creatorName,
      content: `${params.creatorName} created the group "${cleanName}"`,
      type: 'system',
      readBy: [params.creatorUid],
      deliveredTo: [params.creatorUid],
      unsent: false,
      createdAt: now,
      updatedAt: now,
    });

    await batch.commit();

    return conversationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${conversationId}`);
  }
}

export function subscribeUserConversations(
  uid: string,
  onData: (conversations: Conversation[]) => void,
  ownerUid?: string
): Unsubscribe {
  const isSub = Boolean(ownerUid && uid !== ownerUid);
  const q = isSub
    ? query(
        collection(db, 'conversations'),
        where('ownerUids', 'array-contains', ownerUid!),
        limit(100)
      )
    : query(
        collection(db, 'conversations'),
        where('participants', 'array-contains', uid),
        limit(100)
      );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          ...(d.data() as Omit<Conversation, 'id'>),
          id: d.id,
        }))
        .filter(
          (c) =>
            c.participants.includes(uid) &&
            !c.id.startsWith('mydoc_') &&
            !(c.directKey && c.directKey.startsWith('mydoc_'))
        );
      list.sort((a, b) => {
        const bMs = b.lastMessageAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
        const aMs = a.lastMessageAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'conversations')
  );
}

export function subscribeConversationMembers(
  conversationId: string,
  onData: (members: ConversationMember[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'conversations', conversationId, 'members'), limit(50)),
    (snap) => {
      onData(snap.docs.map((d) => d.data() as ConversationMember));
    },
    (error) =>
      handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/members`)
  );
}

export async function updateGroupDetails(params: {
  conversationId: string;
  groupName?: string;
  groupAvatar?: string;
}): Promise<void> {
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof params.groupName === 'string') {
    updates.groupName = params.groupName.trim().slice(0, LIMITS.GROUP_NAME_MAX);
  }
  if (typeof params.groupAvatar === 'string') {
    updates.groupAvatar = params.groupAvatar.slice(0, 1000);
  }
  try {
    await updateDoc(doc(db, 'conversations', params.conversationId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

async function postGroupSystemMessage(
  conversationId: string,
  senderId: string,
  senderName: string,
  content: string
): Promise<void> {
  const now = serverTimestamp();
  const cleanName = senderName.trim().slice(0, 60) || 'Member';
  const cleanContent = content.trim().slice(0, 500);
  const sysMsgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await setDoc(doc(db, 'conversations', conversationId, 'messages', sysMsgId), {
    conversationId,
    senderId,
    senderName: cleanName,
    content: cleanContent,
    type: 'system',
    readBy: [senderId],
    deliveredTo: [senderId],
    unsent: false,
    createdAt: now,
    updatedAt: now,
  }).catch(() => {});
  await updateDoc(doc(db, 'conversations', conversationId), {
    lastMessageText: cleanContent,
    lastMessageType: 'system',
    lastMessageSenderId: senderId,
    lastMessageAt: now,
    updatedAt: now,
  }).catch(() => {});
}

export async function addGroupMember(params: {
  conversationId: string;
  actorUid: string;
  actorName: string;
  targetUid: string;
  groupName: string;
}): Promise<void> {
  const convRef = doc(db, 'conversations', params.conversationId);
  try {
    const isFriend = await checkAreFriends(params.actorUid, params.targetUid);
    if (!isFriend) {
      throw new Error('NOT_FRIENDS_GROUP_ADD');
    }

    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if ((conv.bannedMemberIds || []).includes(params.targetUid)) {
      throw new Error('This user is banned from the group.');
    }

    const now = serverTimestamp();
    const targetOwnerUid = await resolveOwnerUid(params.targetUid);
    const addPayload: Record<string, unknown> = {
      participants: arrayUnion(params.targetUid),
      updatedAt: now,
    };
    if (targetOwnerUid) {
      addPayload.ownerUids = arrayUnion(targetOwnerUid);
    }
    await updateDoc(convRef, addPayload);
    await setDoc(doc(db, 'conversations', params.conversationId, 'members', params.targetUid), {
      uid: params.targetUid,
      role: 'member',
      muted: false,
      unreadCount: 1,
      joinedAt: now,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('banned') || error.message === 'NOT_FRIENDS_GROUP_ADD')
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

export async function kickGroupMember(params: {
  conversationId: string;
  actorUid: string;
  actorName: string;
  targetUid: string;
  targetName: string;
}): Promise<void> {
  const convRef = doc(db, 'conversations', params.conversationId);
  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if (conv.type !== 'group') return;

    const isGroupOwner = conv.createdBy === params.actorUid;
    const isGroupAdmin = (conv.adminIds || []).includes(params.actorUid);
    if (!isGroupOwner && !isGroupAdmin) {
      throw new Error('Only group owners or admins can remove members.');
    }
    if (params.targetUid === conv.createdBy) {
      throw new Error('Cannot remove the group owner.');
    }
    if (!isGroupOwner && (conv.adminIds || []).includes(params.targetUid)) {
      throw new Error('Group admins cannot remove other admins.');
    }

    const cleanActor = params.actorName.trim().slice(0, 60) || 'Admin';
    const cleanTarget = params.targetName.trim().slice(0, 60) || 'member';
    await postGroupSystemMessage(
      params.conversationId,
      params.actorUid,
      cleanActor,
      `${cleanActor} removed ${cleanTarget}`
    );

    const cleanGroupName = (conv.groupName || 'group chat').trim().slice(0, 80) || 'group chat';
    await addDoc(collection(db, 'notifications'), {
      userId: params.targetUid,
      senderId: params.actorUid,
      type: 'system',
      title: `Removed from ${cleanGroupName}`.slice(0, 120),
      content: `${cleanActor} removed you from ${cleanGroupName}.`.slice(0, 400),
      conversationId: params.conversationId,
      isRead: false,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    const remaining = (conv.participants || []).filter((id) => id !== params.targetUid);
    const updatePayload: Record<string, unknown> = {
      participants: remaining,
      updatedAt: serverTimestamp(),
    };
    if (isGroupOwner && (conv.adminIds || []).includes(params.targetUid)) {
      updatePayload.adminIds = (conv.adminIds || []).filter((id) => id !== params.targetUid);
    }

    await updateDoc(convRef, updatePayload);
    await deleteDoc(doc(db, 'conversations', params.conversationId, 'members', params.targetUid)).catch(
      () => {}
    );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('group owner') ||
        error.message.includes('other admins') ||
        error.message.includes('Only group owners'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

export async function banGroupMember(params: {
  conversationId: string;
  actorUid: string;
  actorName: string;
  targetUid: string;
  targetName: string;
}): Promise<void> {
  const convRef = doc(db, 'conversations', params.conversationId);
  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if (conv.type !== 'group') return;

    const isGroupOwner = conv.createdBy === params.actorUid;
    const isGroupAdmin = (conv.adminIds || []).includes(params.actorUid);
    if (!isGroupOwner && !isGroupAdmin) {
      throw new Error('Only group owners or admins can ban members.');
    }
    if (params.targetUid === conv.createdBy) {
      throw new Error('Cannot ban the group owner.');
    }
    if (!isGroupOwner && (conv.adminIds || []).includes(params.targetUid)) {
      throw new Error('Group admins cannot ban other admins.');
    }

    const cleanActor = params.actorName.trim().slice(0, 60) || 'Admin';
    const cleanTarget = params.targetName.trim().slice(0, 60) || 'member';
    await postGroupSystemMessage(
      params.conversationId,
      params.actorUid,
      cleanActor,
      `${cleanActor} banned ${cleanTarget} from the group`
    );

    const cleanGroupName = (conv.groupName || 'group chat').trim().slice(0, 80) || 'group chat';
    await addDoc(collection(db, 'notifications'), {
      userId: params.targetUid,
      senderId: params.actorUid,
      type: 'system',
      title: `Banned from ${cleanGroupName}`.slice(0, 120),
      content: `${cleanActor} banned you from ${cleanGroupName}.`.slice(0, 400),
      conversationId: params.conversationId,
      isRead: false,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    const remaining = (conv.participants || []).filter((id) => id !== params.targetUid);
    const nextBanned = Array.from(new Set([...(conv.bannedMemberIds || []), params.targetUid])).slice(0, 50);
    const updatePayload: Record<string, unknown> = {
      participants: remaining,
      bannedMemberIds: nextBanned,
      updatedAt: serverTimestamp(),
    };
    if (isGroupOwner && (conv.adminIds || []).includes(params.targetUid)) {
      updatePayload.adminIds = (conv.adminIds || []).filter((id) => id !== params.targetUid);
    }

    await updateDoc(convRef, updatePayload);
    await deleteDoc(doc(db, 'conversations', params.conversationId, 'members', params.targetUid)).catch(
      () => {}
    );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('group owner') ||
        error.message.includes('other admins') ||
        error.message.includes('Only group owners'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

export async function unbanGroupMember(params: {
  conversationId: string;
  actorUid: string;
  actorName: string;
  targetUid: string;
  targetName: string;
}): Promise<void> {
  const convRef = doc(db, 'conversations', params.conversationId);
  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if (conv.type !== 'group') return;

    const isGroupOwner = conv.createdBy === params.actorUid;
    const isGroupAdmin = (conv.adminIds || []).includes(params.actorUid);
    if (!isGroupOwner && !isGroupAdmin) {
      throw new Error('Only group owners or admins can unban users.');
    }

    const nextBanned = (conv.bannedMemberIds || []).filter((id) => id !== params.targetUid);
    await updateDoc(convRef, {
      bannedMemberIds: nextBanned,
      updatedAt: serverTimestamp(),
    });

    const cleanActor = params.actorName.trim().slice(0, 60) || 'Admin';
    const cleanTarget = params.targetName.trim().slice(0, 60) || 'user';
    await postGroupSystemMessage(
      params.conversationId,
      params.actorUid,
      cleanActor,
      `${cleanActor} unbanned ${cleanTarget}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

export async function transferGroupOwnership(params: {
  conversationId: string;
  currentOwnerUid: string;
  currentOwnerName: string;
  newOwnerUid: string;
  newOwnerName: string;
}): Promise<void> {
  const convRef = doc(db, 'conversations', params.conversationId);
  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if (conv.type !== 'group') return;
    if (conv.createdBy !== params.currentOwnerUid) {
      throw new Error('Only the group owner can transfer ownership.');
    }
    if (
      params.newOwnerUid === params.currentOwnerUid ||
      !(conv.participants || []).includes(params.newOwnerUid)
    ) {
      throw new Error('Selected member is not eligible to become the group owner.');
    }

    await updateDoc(doc(db, 'conversations', params.conversationId, 'members', params.newOwnerUid), {
      role: 'admin',
    }).catch(() => {});

    const cleanOwner = params.currentOwnerName.trim().slice(0, 60) || 'Owner';
    const cleanNewOwner = params.newOwnerName.trim().slice(0, 60) || 'member';
    await postGroupSystemMessage(
      params.conversationId,
      params.currentOwnerUid,
      cleanOwner,
      `${cleanOwner} transferred group ownership to ${cleanNewOwner}`
    );

    const nextAdmins = Array.from(new Set([...(conv.adminIds || []), params.newOwnerUid])).slice(0, 20);
    await updateDoc(convRef, {
      createdBy: params.newOwnerUid,
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('group owner') || error.message.includes('not eligible'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

export async function leaveGroup(
  conversationId: string,
  currentUid: string,
  actorName?: string,
  transferToUid?: string,
  transferToName?: string
): Promise<void> {
  try {
    const convRef = doc(db, 'conversations', conversationId);
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if (conv.type !== 'group') return;

    const remaining = (conv.participants || []).filter((id) => id !== currentUid);
    if (remaining.length === 0) {
      await deleteDoc(convRef);
      return;
    }

    const cleanName = (actorName || '').trim().slice(0, 60) || 'Member';
    const isOwner = conv.createdBy === currentUid;

    if (isOwner) {
      if (!transferToUid || !remaining.includes(transferToUid)) {
        throw new Error('Please select a new group owner before leaving.');
      }
      await updateDoc(doc(db, 'conversations', conversationId, 'members', transferToUid), {
        role: 'admin',
      }).catch(() => {});

      const cleanSuccessor = (transferToName || '').trim().slice(0, 60) || 'member';
      await postGroupSystemMessage(
        conversationId,
        currentUid,
        cleanName,
        `${cleanName} transferred ownership to ${cleanSuccessor} and left the group`
      );

      const nextAdmins = Array.from(
        new Set([...(conv.adminIds || []).filter((id) => id !== currentUid), transferToUid])
      ).slice(0, 20);

      await updateDoc(convRef, {
        createdBy: transferToUid,
        participants: remaining,
        adminIds: nextAdmins,
        updatedAt: serverTimestamp(),
      });
      await deleteDoc(doc(db, 'conversations', conversationId, 'members', currentUid)).catch(() => {});
      return;
    }

    await postGroupSystemMessage(
      conversationId,
      currentUid,
      cleanName,
      `${cleanName} left the group`
    );

    let remainingAdmins = (conv.adminIds || []).filter((id) => id !== currentUid);
    if (remainingAdmins.length === 0) {
      const fallback = conv.createdBy && remaining.includes(conv.createdBy) ? conv.createdBy : remaining[0];
      remainingAdmins = [fallback];
    }

    await updateDoc(convRef, {
      participants: remaining,
      adminIds: remainingAdmins,
      updatedAt: serverTimestamp(),
    });
    await deleteDoc(doc(db, 'conversations', conversationId, 'members', currentUid)).catch(() => {});
  } catch (error) {
    if (error instanceof Error && error.message.includes('new group owner')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function setGroupAdminRole(
  conversationId: string,
  targetUid: string,
  makeAdmin: boolean
): Promise<void> {
  const convRef = doc(db, 'conversations', conversationId);
  try {
    const snap = await getDoc(convRef);
    if (!snap.exists()) return;
    const conv = snap.data() as Omit<Conversation, 'id'>;
    if (conv.createdBy === targetUid && !makeAdmin) {
      throw new Error('Cannot remove admin role from the group owner.');
    }
    await updateDoc(convRef, {
      adminIds: makeAdmin ? arrayUnion(targetUid) : arrayRemove(targetUid),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'conversations', conversationId, 'members', targetUid), {
      role: makeAdmin ? 'admin' : 'member',
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('group owner')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function toggleMuteConversation(
  conversationId: string,
  uid: string,
  muted: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', uid), {
      muted,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
  }
}

export async function pinConversationMessage(
  conversationId: string,
  messageId: string,
  messageText: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      pinnedMessageId: messageId,
      pinnedMessageText: messageText.slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function unpinConversationMessage(conversationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      pinnedMessageId: '',
      pinnedMessageText: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function updateConversationCustomization(params: {
  conversationId: string;
  themeId?: ChatThemeId;
  quickEmoji?: string;
  nicknames?: Record<string, string>;
}): Promise<void> {
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (params.themeId) {
    updates.themeId = params.themeId;
  }
  if (typeof params.quickEmoji === 'string' && params.quickEmoji.trim()) {
    updates.quickEmoji = params.quickEmoji.trim().slice(0, 16);
  }
  if (params.nicknames) {
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(params.nicknames)) {
      const trimmed = v.trim().slice(0, 40);
      if (trimmed) {
        cleaned[k] = trimmed;
      }
    }
    updates.nicknames = cleaned;
  }
  try {
    await updateDoc(doc(db, 'conversations', params.conversationId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${params.conversationId}`);
  }
}

export async function togglePinConversation(
  conversationId: string,
  uid: string,
  pinned: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', uid), {
      pinned,
      pinnedAt: pinned ? serverTimestamp() : null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
  }
}

export async function toggleArchiveConversation(
  conversationId: string,
  uid: string,
  archived: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', uid), {
      archived,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
  }
}

export async function toggleHideConversation(
  conversationId: string,
  uid: string,
  hidden: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', uid), {
      hidden,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
  }
}

export async function unhideAllHiddenConversations(uid: string, ownerUid?: string): Promise<number> {
  try {
    const isSub = Boolean(ownerUid && uid !== ownerUid);
    const q = isSub
      ? query(collection(db, 'conversations'), where('ownerUids', 'array-contains', ownerUid!))
      : query(collection(db, 'conversations'), where('participants', 'array-contains', uid));
    const snap = await getDocs(q);
    let restored = 0;
    await Promise.all(
      snap.docs
        .filter((d) => ((d.data() as Partial<Conversation>).participants || []).includes(uid))
        .map(async (convDoc) => {
        const memberRef = doc(db, 'conversations', convDoc.id, 'members', uid);
        const memberSnap = await getDoc(memberRef);
        if (memberSnap.exists() && memberSnap.data()?.hidden === true) {
          await updateDoc(memberRef, { hidden: false });
          restored += 1;
        }
      })
    );
    return restored;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'conversations');
    return 0;
  }
}

export async function updateConversationLabel(
  conversationId: string,
  uid: string,
  label: ConversationLabel
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', uid), {
      label,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
  }
}

export async function updateConversationDisappearingTimer(
  conversationId: string,
  disappearingDurationSec: DisappearingDurationSec
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      disappearingDurationSec,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function generateInviteCode(length = 12): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

export async function createOrRotateGroupInvite(params: {
  conversationId: string;
  actorUid: string;
  groupName: string;
  groupAvatar?: string;
  memberCount: number;
  previousCode?: string;
}): Promise<string> {
  const nextCode = generateInviteCode(12);
  const now = serverTimestamp();

  const invitePayload: Record<string, unknown> = {
    code: nextCode,
    conversationId: params.conversationId,
    groupName: params.groupName.trim().slice(0, LIMITS.GROUP_NAME_MAX) || 'Group',
    memberCount: Math.max(1, Math.min(params.memberCount, 50)),
    createdBy: params.actorUid,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  if (params.groupAvatar) {
    invitePayload.groupAvatar = params.groupAvatar.slice(0, 1000);
  }

  try {
    if (params.previousCode) {
      await deleteDoc(doc(db, 'groupInvites', params.previousCode)).catch(() => {});
    }
    await setDoc(doc(db, 'groupInvites', nextCode), invitePayload);
    await updateDoc(doc(db, 'conversations', params.conversationId), {
      inviteCode: nextCode,
      updatedAt: now,
    });
    return nextCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groupInvites/${nextCode}`);
  }
}

export async function revokeGroupInvite(
  conversationId: string,
  inviteCode?: string
): Promise<void> {
  try {
    if (inviteCode) {
      await deleteDoc(doc(db, 'groupInvites', inviteCode)).catch(() => {});
    }
    await updateDoc(doc(db, 'conversations', conversationId), {
      inviteCode: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function fetchGroupInvitePreview(
  inviteCode: string
): Promise<GroupInviteRecord | null> {
  const cleanCode = inviteCode.trim();
  if (!cleanCode || cleanCode.length < 6 || cleanCode.length > 40) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'groupInvites', cleanCode));
    if (!snap.exists()) return null;
    const data = snap.data() as GroupInviteRecord;
    if (!data.enabled) return null;
    return data;
  } catch {
    return null;
  }
}

export async function joinGroupByInviteCode(params: {
  inviteCode: string;
  uid: string;
  displayName: string;
}): Promise<string> {
  const cleanCode = params.inviteCode.trim();
  const inviteSnap = await getDoc(doc(db, 'groupInvites', cleanCode));
  if (!inviteSnap.exists()) {
    throw new Error('INVITE_INVALID');
  }
  const invite = inviteSnap.data() as GroupInviteRecord;
  if (!invite.enabled || !invite.conversationId) {
    throw new Error('INVITE_INVALID');
  }

  const convRef = doc(db, 'conversations', invite.conversationId);
  let convData: Omit<Conversation, 'id'> | null = null;
  try {
    const convSnap = await getDoc(convRef);
    if (convSnap.exists()) {
      convData = convSnap.data() as Omit<Conversation, 'id'>;
    }
  } catch {
    // Non-members cannot read /conversations/{id} directly before joining; rely on invite doc & rule checks
  }

  if (convData && (convData.participants || []).includes(params.uid)) {
    return invite.conversationId;
  }
  if (convData && (convData.bannedMemberIds || []).includes(params.uid)) {
    throw new Error('INVITE_BANNED');
  }

  const now = serverTimestamp();
  const joinerOwnerUid = await resolveOwnerUid(params.uid);
  try {
    const joinPayload: Record<string, unknown> = {
      participants: arrayUnion(params.uid),
      updatedAt: now,
    };
    if (joinerOwnerUid) {
      joinPayload.ownerUids = arrayUnion(joinerOwnerUid);
    }
    await updateDoc(convRef, joinPayload);
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      throw new Error('INVITE_BLOCKED_OR_INVALID');
    }
    throw error;
  }

  await setDoc(doc(db, 'conversations', invite.conversationId, 'members', params.uid), {
    uid: params.uid,
    role: 'member',
    muted: false,
    unreadCount: 0,
    pinned: false,
    pinnedAt: null,
    archived: false,
    joinedAt: now,
  });

  const cleanName = params.displayName.trim().slice(0, 60) || 'Member';
  await postGroupSystemMessage(
    invite.conversationId,
    params.uid,
    cleanName,
    `${cleanName} joined via invite link`
  );

  return invite.conversationId;
}

export async function deleteConversation(conversationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'conversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `conversations/${conversationId}`);
  }
}
