import type { Timestamp } from 'firebase/firestore';

export type ThemeMode = 'light' | 'dark' | 'system';
export type AppLanguage = 'en' | 'vi';
export type PrivacyScope = 'everyone' | 'contacts' | 'nobody';
export type CallPrivacyScope = 'everyone' | 'messaged' | 'contacts' | 'nobody';
export type FriendRequestScope = 'everyone' | 'nobody';
export type FriendRequestStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

export interface UserSettings {
  theme: ThemeMode;
  language?: AppLanguage;
  messageNotifications: boolean;
  groupNotifications: boolean;
  soundEnabled: boolean;
  pushNotifications: boolean;
  hiddenChatPinSalt?: string;
  hiddenChatPinHash?: string;
}

export type ChatThemeId = 'signal' | 'ocean' | 'coral' | 'violet' | 'mint' | 'obsidian';

export interface UserPublicProfile {
  uid: string;
  ownerUid?: string;
  displayName: string;
  displayNameLowercase: string;
  username: string;
  usernameLowercase: string;
  avatar?: string;
  bio?: string;
  statusNote?: string;
  statusNoteAt?: Timestamp | null;
  isOnline: boolean;
  lastSeen?: Timestamp | null;
  privacyOnlineStatus?: PrivacyScope;
  privacyLastSeen?: PrivacyScope;
  privacyReadReceipts?: boolean;
  privacyAllowMessages?: PrivacyScope;
  privacyAllowCalls?: CallPrivacyScope;
  privacyFriendRequests?: FriendRequestScope;
  displayNameChangedAt?: Timestamp | null;
  usernameChangedAt?: Timestamp | null;
  allowUnlimitedNameChange?: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserPrivateInfo {
  uid: string;
  ownerUid?: string;
  email: string;
  emailVerified: boolean;
  provider: 'password' | 'google.com';
  settings: UserSettings;
  fcmTokens?: string[];
  updatedAt: Timestamp;
}

export interface BlockedUserRecord {
  targetUid: string;
  blockedBy: string;
  displayName?: string;
  username?: string;
  createdAt: Timestamp;
}

export interface FriendRecord {
  uid: string;
  ownerUid: string;
  displayName: string;
  username: string;
  avatar?: string;
  createdAt: Timestamp;
}

export interface FriendRequestRecord {
  id: string;
  fromUid: string;
  toUid: string;
  participants: [string, string];
  ownerUids?: string[];
  fromDisplayName: string;
  fromUsername: string;
  fromAvatar?: string;
  toDisplayName: string;
  toUsername: string;
  toAvatar?: string;
  status: FriendRequestStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface DeviceSessionRecord {
  sessionId: string;
  uid: string;
  deviceLabel: string;
  revoked: boolean;
  lastActiveAt: Timestamp;
  createdAt: Timestamp;
}

export type ConversationLabel = '' | 'work' | 'family' | 'friends' | 'study' | 'important';
export type DisappearingDurationSec = 0 | 3600 | 86400 | 604800;

export interface Conversation {
  id: string;
  type: 'direct' | 'group';
  directKey?: string;
  participants: string[];
  ownerUids?: string[];
  adminIds: string[];
  bannedMemberIds?: string[];
  groupName?: string;
  groupAvatar?: string;
  inviteCode?: string;
  themeId?: ChatThemeId;
  quickEmoji?: string;
  nicknames?: Record<string, string>;
  disappearingDurationSec?: DisappearingDurationSec;
  createdBy: string;
  lastMessageText?: string;
  lastMessageType?: string;
  lastMessageSenderId?: string;
  lastMessageAt?: Timestamp | null;
  pinnedMessageId?: string;
  pinnedMessageText?: string;
  lastPurgedUid?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ConversationMember {
  uid: string;
  role: 'admin' | 'member';
  muted: boolean;
  pinned?: boolean;
  pinnedAt?: Timestamp | null;
  archived?: boolean;
  hidden?: boolean;
  label?: ConversationLabel;
  unreadCount: number;
  lastReadAt?: Timestamp | null;
  joinedAt: Timestamp;
}

export interface MessageAttachment {
  url: string;
  name: string;
  size: number;
  mimeType: string;
  storagePath: string;
  kind: 'image' | 'video' | 'file' | 'audio';
  durationSec?: number;
}

export interface PollOption {
  id: string;
  text: string;
  votes: string[];
}

export interface MessagePoll {
  question: string;
  options: PollOption[];
  allowMultiple: boolean;
}

export interface MessageReplyPreview {
  messageId: string;
  senderId: string;
  senderName: string;
  content: string;
  type: string;
}

export interface MessageEditEntry {
  content: string;
  editedAt: number;
}

export type MessageType = 'text' | 'image' | 'video' | 'file' | 'audio' | 'poll' | 'system' | 'call';

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName?: string;
  content: string;
  type: MessageType;
  attachments?: MessageAttachment[];
  poll?: MessagePoll;
  replyTo?: MessageReplyPreview;
  reactions?: Record<string, string[]>;
  mentions?: string[];
  readBy: string[];
  deliveredTo: string[];
  deletedFor?: string[];
  unsent: boolean;
  forwarded?: boolean;
  editedAt?: Timestamp | null;
  editHistory?: MessageEditEntry[];
  expiresAt?: Timestamp | null;
  viewOnce?: boolean;
  viewOnceOpenedBy?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  // Client-only optimistic flag
  pending?: boolean;
}

export type ScheduledMessageStatus = 'pending' | 'sent' | 'cancelled';

export interface ScheduledMessageRecord {
  id: string;
  conversationId: string;
  senderId: string;
  ownerUid?: string;
  senderName: string;
  content: string;
  sendAt: Timestamp;
  status: ScheduledMessageStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TypingState {
  uid: string;
  displayName: string;
  isTyping: boolean;
  updatedAt: Timestamp;
}

export type NotificationType =
  | 'message'
  | 'mention'
  | 'group_invite'
  | 'group_added'
  | 'incoming_call'
  | 'friend_request'
  | 'friend_accepted'
  | 'system';

export interface AppNotification {
  id: string;
  userId: string;
  ownerUid?: string;
  senderId: string;
  type: NotificationType;
  title: string;
  content: string;
  conversationId?: string;
  isRead: boolean;
  createdAt: Timestamp;
}

export type CallType = 'voice' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed';

export interface CallSession {
  id: string;
  conversationId: string;
  callerId: string;
  callerName?: string;
  callerAvatar?: string;
  calleeId: string;
  participantIds: string[];
  ownerUids?: string[];
  callType: CallType;
  status: CallStatus;
  offer?: { type: string; sdp: string };
  answer?: { type: string; sdp: string };
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PendingRegistrationData {
  displayName: string;
  email: string;
  username: string;
  password: string;
  maskedEmail: string;
}

export interface BannedUserRecord {
  uid: string;
  username?: string;
  displayName?: string;
  reason: string;
  bannedBy: string;
  bannedAt: Timestamp;
  durationHours?: number;
  durationSeconds?: number;
  expiresAt?: Timestamp | null;
}

export interface KickedUserRecord {
  uid: string;
  username?: string;
  displayName?: string;
  reason?: string;
  kickedBy: string;
  kickedAt: Timestamp;
}

export interface AdminAppConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  minDesktopVersion: string;
  desktopDownloadUrl: string;
  latestDesktopVersion?: string;
  updateTitle?: string;
  updateNotes?: string;
  updateNoticeId?: string;
  lockedFormatCodes?: string[];
  updatedBy: string;
  updatedAt?: Timestamp | null;
}

export interface DesktopBuildRecord {
  id: string;
  formatCode: string;
  version: string;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AdminAuditLog {
  id: string;
  actorUid: string;
  action: string;
  targetId?: string;
  targetLabel?: string;
  details?: string;
  createdAt: Timestamp;
}

export interface UploadedFileRecord {
  id: string;
  ownerUid: string;
  folder: 'avatars' | 'groups' | 'conversations';
  conversationId?: string;
  name: string;
  mimeType: string;
  size: number;
  chunkCount: number;
  createdAt: Timestamp;
}

export interface AccountDeletionRecord {
  uid: string;
  username?: string;
  displayName?: string;
  deletedBy: 'self' | 'admin';
  hasNotice?: boolean;
  reason?: string;
  requestedBy: string;
  requestedAt: Timestamp | null;
  scheduledDeleteAt: Timestamp;
  purged: boolean;
  purgedAt?: Timestamp | null;
}

export interface GroupInviteRecord {
  code: string;
  conversationId: string;
  groupName: string;
  groupAvatar?: string;
  memberCount: number;
  createdBy: string;
  enabled: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type UserReportCategory =
  | 'spam'
  | 'harassment'
  | 'inappropriate'
  | 'scam'
  | 'impersonation'
  | 'other';

export type UserReportStatus = 'pending' | 'reviewed' | 'resolved' | 'dismissed';

export interface UserReportRecord {
  id: string;
  reporterUid: string;
  reporterUsername: string;
  reporterDisplayName: string;
  reportedUid: string;
  reportedUsername: string;
  reportedDisplayName: string;
  conversationId?: string;
  category: UserReportCategory;
  reason: string;
  status: UserReportStatus;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AccountProfile {
  profileId: string;
  ownerUid: string;
  displayName: string;
  username: string;
  usernameLowercase: string;
  avatar?: string;
  isPrimary: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
