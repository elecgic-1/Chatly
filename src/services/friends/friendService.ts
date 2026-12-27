import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../firebase/config';
import { resolveOwnerUid, resolveOwnerUids } from '../users/accountProfilesService';
import type {
  CallPrivacyScope,
  Conversation,
  FriendRecord,
  FriendRequestRecord,
  PrivacyScope,
  UserPublicProfile,
} from '../../types/chatly';

export type InteractionAction = 'message' | 'call' | 'friend_request';

export interface InteractionPermissionResult {
  allowed: boolean;
  reason?: 'blocked' | 'friends_only' | 'contacts_only';
}

export function getFriendPairId(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
}

export const ONLINE_STALE_MS = 3 * 60 * 1000;

export function isUserEffectivelyOnline(
  target: Pick<UserPublicProfile, 'isOnline' | 'lastSeen'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!target?.isOnline) return false;
  const lastSeenMs =
    target.lastSeen && typeof target.lastSeen.toMillis === 'function'
      ? target.lastSeen.toMillis()
      : 0;
  if (!lastSeenMs) return false;
  return nowMs - lastSeenMs <= ONLINE_STALE_MS;
}

export function canSeePresence(
  target: Pick<UserPublicProfile, 'privacyOnlineStatus' | 'isOnline' | 'lastSeen'> | null | undefined,
  isFriend: boolean
): boolean {
  if (!target) return false;
  const scope: PrivacyScope = target.privacyOnlineStatus || 'everyone';
  if ((scope === 'contacts' || scope === 'nobody') && !isFriend) return false;
  return isUserEffectivelyOnline(target);
}

export function canSeeLastSeen(
  target: Pick<UserPublicProfile, 'privacyLastSeen'> | null | undefined,
  isFriend: boolean
): boolean {
  if (!target) return false;
  const scope: PrivacyScope = target.privacyLastSeen || 'everyone';
  if ((scope === 'contacts' || scope === 'nobody') && !isFriend) return false;
  return true;
}

export function evaluateInteractionPermission(params: {
  action: InteractionAction;
  targetProfile?: Pick<
    UserPublicProfile,
    'privacyAllowMessages' | 'privacyAllowCalls' | 'privacyFriendRequests'
  > | null;
  isFriend: boolean;
  hasContacted?: boolean;
  isBlockedByMe: boolean;
  isBlockedByThem?: boolean;
}): InteractionPermissionResult {
  if (params.isBlockedByMe || params.isBlockedByThem) {
    return { allowed: false, reason: 'blocked' };
  }

  if (params.action === 'friend_request') {
    return { allowed: true };
  }

  if (params.action === 'call') {
    const scope: CallPrivacyScope = params.targetProfile?.privacyAllowCalls || 'everyone';
    if (scope === 'messaged') {
      if (!params.isFriend && !params.hasContacted) {
        return { allowed: false, reason: 'contacts_only' };
      }
      return { allowed: true };
    }
    if ((scope === 'contacts' || scope === 'nobody') && !params.isFriend) {
      return { allowed: false, reason: 'friends_only' };
    }
    return { allowed: true };
  }

  const scope: PrivacyScope = params.targetProfile?.privacyAllowMessages || 'everyone';
  if ((scope === 'contacts' || scope === 'nobody') && !params.isFriend) {
    return { allowed: false, reason: 'friends_only' };
  }
  return { allowed: true };
}

export async function hasDirectContact(uidA: string, uidB: string): Promise<boolean> {
  if (!uidA || !uidB || uidA === uidB) return false;
  const sorted = [uidA, uidB].sort();
  const convId = `dm_${sorted[0]}_${sorted[1]}`;
  try {
    const snap = await getDoc(doc(db, 'conversations', convId));
    if (!snap.exists()) return false;
    const data = snap.data() as Partial<Conversation>;
    return Boolean(data.lastMessageAt || (data.lastMessageText && data.lastMessageText.trim()));
  } catch {
    return false;
  }
}

export async function checkIsBlockedByTarget(
  currentUid: string,
  targetUid: string
): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'users', targetUid, 'blockedUsers', currentUid));
    return snap.exists();
  } catch {
    // Non-owner cannot read another user's blockedUsers directly — rules enforce blocking on write
    return false;
  }
}

export async function checkAreFriends(uidA: string, uidB: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'users', uidA, 'friends', uidB));
    return snap.exists();
  } catch {
    return false;
  }
}

export function subscribeFriends(
  uid: string,
  onData: (friends: FriendRecord[]) => void
): Unsubscribe {
  const q = query(collection(db, 'users', uid, 'friends'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FriendRecord)
        .sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/friends`)
  );
}

export function subscribeFriendRequests(
  uid: string,
  onData: (requests: FriendRequestRecord[]) => void,
  ownerUid?: string
): Unsubscribe {
  const isSub = Boolean(ownerUid && uid !== ownerUid);
  const q = isSub
    ? query(
        collection(db, 'friendRequests'),
        where('ownerUids', 'array-contains', ownerUid!),
        limit(100)
      )
    : query(
        collection(db, 'friendRequests'),
        where('participants', 'array-contains', uid),
        limit(100)
      );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({
          ...(d.data() as Omit<FriendRequestRecord, 'id'>),
          id: d.id,
        }))
        .filter((r) => r.participants.includes(uid))
        .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'friendRequests')
  );
}

export function getFriendRelationStatus(params: {
  targetUid: string;
  currentUid: string;
  friendIds: Set<string>;
  friendRequests: FriendRequestRecord[];
}): {
  status: 'friends' | 'incoming' | 'outgoing' | 'none';
  request: FriendRequestRecord | null;
} {
  if (params.friendIds.has(params.targetUid)) {
    return { status: 'friends', request: null };
  }
  const pairId = getFriendPairId(params.currentUid, params.targetUid);
  const req = params.friendRequests.find((r) => r.id === pairId && r.status === 'pending') || null;
  if (!req) {
    return { status: 'none', request: null };
  }
  return {
    status: req.toUid === params.currentUid ? 'incoming' : 'outgoing',
    request: req,
  };
}

export async function sendFriendRequest(params: {
  fromUser: Pick<UserPublicProfile, 'uid' | 'displayName' | 'username' | 'avatar'>;
  toUser: Pick<
    UserPublicProfile,
    'uid' | 'displayName' | 'username' | 'avatar' | 'privacyFriendRequests'
  >;
  existingRequest?: FriendRequestRecord | null;
}): Promise<string> {
  if (params.fromUser.uid === params.toUser.uid) {
    throw new Error('Cannot add yourself as a friend.');
  }

  const pairId = getFriendPairId(params.fromUser.uid, params.toUser.uid);
  const reqRef = doc(db, 'friendRequests', pairId);

  // If a previous declined/cancelled/stale request doc exists, remove it first so a fresh pending doc can be created
  if (params.existingRequest && params.existingRequest.status !== 'pending') {
    await deleteDoc(reqRef).catch(() => {});
  } else {
    try {
      const existingSnap = await getDoc(reqRef);
      if (existingSnap.exists()) {
        const data = existingSnap.data() as FriendRequestRecord;
        if (data.status === 'pending') {
          if (data.toUid === params.fromUser.uid) {
            await acceptFriendRequest(
              { ...data, id: existingSnap.id },
              params.fromUser.uid
            );
            return pairId;
          }
          return pairId;
        }
        await deleteDoc(reqRef).catch(() => {});
      }
    } catch {
      // Doc does not exist yet or unreadable — continue to create
    }
  }

  const now = serverTimestamp();
  const participants: [string, string] =
    params.fromUser.uid < params.toUser.uid
      ? [params.fromUser.uid, params.toUser.uid]
      : [params.toUser.uid, params.fromUser.uid];

  const ownerUids = await resolveOwnerUids([params.fromUser.uid, params.toUser.uid]);
  const recipientOwnerUid = await resolveOwnerUid(params.toUser.uid);

  const payload: Record<string, unknown> = {
    id: pairId,
    fromUid: params.fromUser.uid,
    toUid: params.toUser.uid,
    participants,
    ownerUids,
    fromDisplayName: params.fromUser.displayName.slice(0, 60),
    fromUsername: params.fromUser.username.slice(0, 24),
    toDisplayName: params.toUser.displayName.slice(0, 60),
    toUsername: params.toUser.username.slice(0, 24),
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  if (params.fromUser.avatar) {
    payload.fromAvatar = params.fromUser.avatar.slice(0, 1000);
  }
  if (params.toUser.avatar) {
    payload.toAvatar = params.toUser.avatar.slice(0, 1000);
  }

  const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const batch = writeBatch(db);
  batch.set(reqRef, payload);
  const notifPayload: Record<string, unknown> = {
    userId: params.toUser.uid,
    senderId: params.fromUser.uid,
    type: 'friend_request',
    title: (params.fromUser.displayName || params.fromUser.username || 'EChatly').slice(0, 120),
    content: `@${params.fromUser.username}`.slice(0, 400),
    isRead: false,
    createdAt: now,
  };
  if (recipientOwnerUid && recipientOwnerUid !== params.toUser.uid) {
    notifPayload.ownerUid = recipientOwnerUid;
  }
  batch.set(doc(db, 'notifications', notifId), notifPayload);

  try {
    await batch.commit();
    return pairId;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      throw new Error('FRIEND_REQUEST_BLOCKED');
    }
    handleFirestoreError(error, OperationType.WRITE, `friendRequests/${pairId}`);
  }
}

export async function acceptFriendRequest(
  request: FriendRequestRecord,
  currentUid: string
): Promise<void> {
  if (request.toUid !== currentUid) {
    throw new Error('Only the recipient can accept a friend request.');
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.update(doc(db, 'friendRequests', request.id), {
    status: 'accepted',
    updatedAt: now,
  });

  const fromFriendDoc: Record<string, unknown> = {
    uid: request.toUid,
    ownerUid: request.fromUid,
    displayName: request.toDisplayName.slice(0, 60),
    username: request.toUsername.slice(0, 24),
    createdAt: now,
  };
  if (request.toAvatar) {
    fromFriendDoc.avatar = request.toAvatar.slice(0, 1000);
  }

  const toFriendDoc: Record<string, unknown> = {
    uid: request.fromUid,
    ownerUid: request.toUid,
    displayName: request.fromDisplayName.slice(0, 60),
    username: request.fromUsername.slice(0, 24),
    createdAt: now,
  };
  if (request.fromAvatar) {
    toFriendDoc.avatar = request.fromAvatar.slice(0, 1000);
  }

  batch.set(doc(db, 'users', request.fromUid, 'friends', request.toUid), fromFriendDoc);
  batch.set(doc(db, 'users', request.toUid, 'friends', request.fromUid), toFriendDoc);

  const fromOwnerUid = await resolveOwnerUid(request.fromUid);
  const notifId = `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const notifPayload: Record<string, unknown> = {
    userId: request.fromUid,
    senderId: request.toUid,
    type: 'friend_accepted',
    title: (request.toDisplayName || request.toUsername || 'EChatly').slice(0, 120),
    content: `@${request.toUsername}`.slice(0, 400),
    isRead: false,
    createdAt: now,
  };
  if (fromOwnerUid && fromOwnerUid !== request.fromUid) {
    notifPayload.ownerUid = fromOwnerUid;
  }
  batch.set(doc(db, 'notifications', notifId), notifPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `friendRequests/${request.id}`);
  }
}

export async function declineFriendRequest(requestId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'friendRequests', requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `friendRequests/${requestId}`);
  }
}

export async function cancelFriendRequest(requestId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'friendRequests', requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `friendRequests/${requestId}`);
  }
}

export async function removeFriend(currentUid: string, friendUid: string): Promise<void> {
  const pairId = getFriendPairId(currentUid, friendUid);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'users', currentUid, 'friends', friendUid));
  batch.delete(doc(db, 'users', friendUid, 'friends', currentUid));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${currentUid}/friends/${friendUid}`);
  }

  await deleteDoc(doc(db, 'friendRequests', pairId)).catch(() => {});
}
