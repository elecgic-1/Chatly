import type { AppLanguage, CallType } from '../types/chatly';

const CALL_EVENT_PREFIX = 'CALL_EVENT::';

export type CallLogStatus = 'completed' | 'missed' | 'rejected' | 'cancelled';

export interface CallLogPayload {
  v: 1;
  callType: CallType;
  status: CallLogStatus;
  callerId: string;
  calleeId: string;
  durationSec: number;
}

export interface CallLogDisplay {
  title: string;
  subtitle: string;
  ctaLabel: string;
  isOutgoing: boolean;
  isMissed: boolean;
  isRejectedOrCancelled: boolean;
  callType: CallType;
  previewText: string;
}

export function encodeCallLog(payload: CallLogPayload): string {
  const safeDuration =
    Number.isFinite(payload.durationSec) && payload.durationSec > 0
      ? Math.round(payload.durationSec)
      : 0;
  return `${CALL_EVENT_PREFIX}${JSON.stringify({
    v: 1,
    callType: payload.callType === 'video' ? 'video' : 'voice',
    status: payload.status,
    callerId: payload.callerId,
    calleeId: payload.calleeId,
    durationSec: safeDuration,
  })}`;
}

export function parseCallLog(content?: string | null): CallLogPayload | null {
  if (!content || !content.startsWith(CALL_EVENT_PREFIX)) return null;
  try {
    const raw = JSON.parse(content.slice(CALL_EVENT_PREFIX.length)) as Partial<CallLogPayload>;
    if (raw.v !== 1) return null;
    if (raw.callType !== 'voice' && raw.callType !== 'video') return null;
    if (
      raw.status !== 'completed' &&
      raw.status !== 'missed' &&
      raw.status !== 'rejected' &&
      raw.status !== 'cancelled'
    ) {
      return null;
    }
    if (typeof raw.callerId !== 'string' || typeof raw.calleeId !== 'string') return null;
    const durationSec =
      typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) && raw.durationSec > 0
        ? Math.round(raw.durationSec)
        : 0;
    return {
      v: 1,
      callType: raw.callType,
      status: raw.status,
      callerId: raw.callerId,
      calleeId: raw.calleeId,
      durationSec,
    };
  } catch {
    return null;
  }
}

export function formatCallDurationShort(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(rem)}`;
  }
  return `${pad(mins)}:${pad(rem)}`;
}

export function getCallLogDisplay(
  payload: CallLogPayload,
  currentUid: string,
  language: AppLanguage
): CallLogDisplay {
  const isOutgoing = payload.callerId === currentUid;
  const isVideo = payload.callType === 'video';
  const isVi = language === 'vi';
  const hasDuration = payload.durationSec > 0;
  const durationText = hasDuration ? formatCallDurationShort(payload.durationSec) : '';

  let title: string;
  let subtitle: string;
  let isMissed = false;
  let isRejectedOrCancelled = false;

  if (payload.status === 'completed') {
    if (isVi) {
      title = isOutgoing
        ? isVideo
          ? 'Cuộc gọi video đi'
          : 'Cuộc gọi thoại đi'
        : isVideo
          ? 'Cuộc gọi video đến'
          : 'Cuộc gọi thoại đến';
      subtitle = durationText || 'Đã kết nối';
    } else {
      title = isOutgoing
        ? isVideo
          ? 'Outgoing video call'
          : 'Outgoing voice call'
        : isVideo
          ? 'Incoming video call'
          : 'Incoming voice call';
      subtitle = durationText || 'Connected';
    }
  } else if (payload.status === 'missed' || payload.status === 'cancelled') {
    if (isOutgoing) {
      isRejectedOrCancelled = true;
      if (isVi) {
        title = isVideo ? 'Cuộc gọi video đi' : 'Cuộc gọi thoại đi';
        subtitle =
          payload.status === 'cancelled'
            ? 'Bạn đã hủy cuộc gọi'
            : 'Người nhận không nghe máy';
      } else {
        title = isVideo ? 'Outgoing video call' : 'Outgoing voice call';
        subtitle = payload.status === 'cancelled' ? 'Cancelled' : 'No answer';
      }
    } else {
      isMissed = true;
      if (isVi) {
        title = 'Bạn bị nhỡ';
        subtitle = isVideo ? 'Cuộc gọi video' : 'Cuộc gọi thoại';
      } else {
        title = 'Missed call';
        subtitle = isVideo ? 'Video call' : 'Voice call';
      }
    }
  } else {
    // rejected
    isRejectedOrCancelled = true;
    if (isVi) {
      title = isOutgoing
        ? isVideo
          ? 'Cuộc gọi video đi'
          : 'Cuộc gọi thoại đi'
        : isVideo
          ? 'Cuộc gọi video đến'
          : 'Cuộc gọi thoại đến';
      subtitle = isOutgoing ? 'Người nhận đã từ chối' : 'Bạn đã từ chối';
    } else {
      title = isOutgoing
        ? isVideo
          ? 'Outgoing video call'
          : 'Outgoing voice call'
        : isVideo
          ? 'Incoming video call'
          : 'Incoming voice call';
      subtitle = isOutgoing ? 'Declined' : 'You declined';
    }
  }

  const previewText = isMissed
    ? isVi
      ? isVideo
        ? 'Bạn bị nhỡ cuộc gọi video'
        : 'Bạn bị nhỡ cuộc gọi thoại'
      : isVideo
        ? 'Missed video call'
        : 'Missed voice call'
    : durationText
      ? `${title} · ${durationText}`
      : title;

  return {
    title,
    subtitle,
    ctaLabel: isVi ? 'Gọi lại' : 'Call back',
    isOutgoing,
    isMissed,
    isRejectedOrCancelled,
    callType: payload.callType,
    previewText,
  };
}

export function getCallLogPreview(
  lastMessageText: string | undefined,
  lastMessageType: string | undefined,
  currentUid: string,
  language: AppLanguage
): { text: string; isMissed: boolean } | null {
  if (lastMessageType !== 'call' && !lastMessageText?.startsWith(CALL_EVENT_PREFIX)) {
    return null;
  }
  const parsed = parseCallLog(lastMessageText);
  if (!parsed) {
    return { text: lastMessageText || (language === 'vi' ? 'Cuộc gọi' : 'Call'), isMissed: false };
  }
  const info = getCallLogDisplay(parsed, currentUid, language);
  return { text: info.previewText, isMissed: info.isMissed };
}
