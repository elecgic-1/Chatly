import type { AppLanguage } from '../types/chatly';

export const STICKER_EVENT_PREFIX = 'STICKER_EVENT::';
export const CONTACT_CARD_PREFIX = 'CONTACT_CARD::';
export const REMINDER_EVENT_PREFIX = 'REMINDER_EVENT::';

export type StickerPackId = 'greetings' | 'moods' | 'actions' | 'celebrate';

export interface StickerDef {
  id: string;
  pack: StickerPackId;
  emoji: string;
  labelEn: string;
  labelVi: string;
  bgClass: string;
  borderClass: string;
  textClass: string;
}

export const STICKER_PACKS: Array<{ id: StickerPackId; labelEn: string; labelVi: string; icon: string }> = [
  { id: 'greetings', labelEn: 'Hi', labelVi: 'Chào', icon: '👋' },
  { id: 'moods', labelEn: 'Mood', labelVi: 'Cảm xúc', icon: '😂' },
  { id: 'actions', labelEn: 'Vibe', labelVi: 'Trạng thái', icon: '🚀' },
  { id: 'celebrate', labelEn: 'Party', labelVi: 'Chúc mừng', icon: '🎉' },
];

export const STICKER_CATALOG: StickerDef[] = [
  // Greetings
  { id: 'hi_wave', pack: 'greetings', emoji: '👋', labelEn: 'Hi!', labelVi: 'Chào!', bgClass: 'from-sky-50 to-blue-100 dark:from-sky-950/60 dark:to-blue-900/50', borderClass: 'border-blue-200 dark:border-blue-800/70', textClass: 'text-blue-700 dark:text-blue-300' },
  { id: 'hi_cute', pack: 'greetings', emoji: '😊', labelEn: 'Hello!', labelVi: 'Xin chào!', bgClass: 'from-amber-50 to-yellow-100 dark:from-amber-950/60 dark:to-yellow-900/40', borderClass: 'border-amber-200 dark:border-amber-800/70', textClass: 'text-amber-700 dark:text-amber-300' },
  { id: 'hi_morning', pack: 'greetings', emoji: '☀️', labelEn: 'Morning!', labelVi: 'Chào buổi sáng', bgClass: 'from-orange-50 to-amber-100 dark:from-orange-950/60 dark:to-amber-900/40', borderClass: 'border-orange-200 dark:border-orange-800/70', textClass: 'text-orange-700 dark:text-orange-300' },
  { id: 'hi_night', pack: 'greetings', emoji: '🌙', labelEn: 'Good night', labelVi: 'Ngủ ngon', bgClass: 'from-indigo-50 to-violet-100 dark:from-indigo-950/70 dark:to-violet-900/50', borderClass: 'border-indigo-200 dark:border-indigo-800/70', textClass: 'text-indigo-700 dark:text-indigo-300' },
  { id: 'hi_bye', pack: 'greetings', emoji: '🫶', labelEn: 'Bye bye!', labelVi: 'Tạm biệt!', bgClass: 'from-rose-50 to-pink-100 dark:from-rose-950/60 dark:to-pink-900/40', borderClass: 'border-rose-200 dark:border-rose-800/70', textClass: 'text-rose-700 dark:text-rose-300' },
  { id: 'hi_thanks', pack: 'greetings', emoji: '🙏', labelEn: 'Thanks!', labelVi: 'Cảm ơn nha', bgClass: 'from-emerald-50 to-teal-100 dark:from-emerald-950/60 dark:to-teal-900/40', borderClass: 'border-emerald-200 dark:border-emerald-800/70', textClass: 'text-emerald-700 dark:text-emerald-300' },
  { id: 'hi_sorry', pack: 'greetings', emoji: '🥺', labelEn: 'Sorry!', labelVi: 'Xin lỗi nha', bgClass: 'from-fuchsia-50 to-pink-100 dark:from-fuchsia-950/60 dark:to-pink-900/40', borderClass: 'border-fuchsia-200 dark:border-fuchsia-800/70', textClass: 'text-fuchsia-700 dark:text-fuchsia-300' },
  { id: 'hi_hug', pack: 'greetings', emoji: '🤗', labelEn: 'Big hug', labelVi: 'Ôm cái nào', bgClass: 'from-amber-50 to-rose-100 dark:from-amber-950/60 dark:to-rose-900/40', borderClass: 'border-rose-200 dark:border-rose-800/70', textClass: 'text-rose-700 dark:text-rose-300' },

  // Moods
  { id: 'mood_haha', pack: 'moods', emoji: '🤣', labelEn: 'HAHAHA', labelVi: 'Cười xỉu', bgClass: 'from-yellow-50 to-amber-100 dark:from-yellow-950/60 dark:to-amber-900/40', borderClass: 'border-yellow-300 dark:border-yellow-800/70', textClass: 'text-amber-800 dark:text-amber-300' },
  { id: 'mood_love', pack: 'moods', emoji: '😍', labelEn: 'Love it!', labelVi: 'Mê quá!', bgClass: 'from-rose-50 to-red-100 dark:from-rose-950/60 dark:to-red-900/40', borderClass: 'border-rose-200 dark:border-rose-800/70', textClass: 'text-rose-700 dark:text-rose-300' },
  { id: 'mood_omg', pack: 'moods', emoji: '🤯', labelEn: 'No way!', labelVi: 'Trời ơi!', bgClass: 'from-orange-50 to-red-100 dark:from-orange-950/60 dark:to-red-900/40', borderClass: 'border-orange-200 dark:border-orange-800/70', textClass: 'text-orange-700 dark:text-orange-300' },
  { id: 'mood_cry', pack: 'moods', emoji: '😭', labelEn: 'So sad', labelVi: 'Buồn quá', bgClass: 'from-sky-50 to-cyan-100 dark:from-sky-950/60 dark:to-cyan-900/40', borderClass: 'border-sky-200 dark:border-sky-800/70', textClass: 'text-sky-700 dark:text-sky-300' },
  { id: 'mood_cool', pack: 'moods', emoji: '😎', labelEn: 'Too cool', labelVi: 'Chất quá!', bgClass: 'from-slate-100 to-zinc-200 dark:from-zinc-800/80 dark:to-zinc-900', borderClass: 'border-zinc-300 dark:border-zinc-700', textClass: 'text-zinc-800 dark:text-zinc-200' },
  { id: 'mood_salute', pack: 'moods', emoji: '🫡', labelEn: 'Respect!', labelVi: 'Đã rõ sếp!', bgClass: 'from-emerald-50 to-lime-100 dark:from-emerald-950/60 dark:to-lime-900/40', borderClass: 'border-emerald-200 dark:border-emerald-800/70', textClass: 'text-emerald-700 dark:text-emerald-300' },
  { id: 'mood_think', pack: 'moods', emoji: '🤔', labelEn: 'Hmm...', labelVi: 'Để nghĩ xem', bgClass: 'from-violet-50 to-purple-100 dark:from-violet-950/60 dark:to-purple-900/40', borderClass: 'border-violet-200 dark:border-violet-800/70', textClass: 'text-violet-700 dark:text-violet-300' },
  { id: 'mood_sleep', pack: 'moods', emoji: '😴', labelEn: 'Sleepy...', labelVi: 'Buồn ngủ quá', bgClass: 'from-blue-50 to-indigo-100 dark:from-blue-950/60 dark:to-indigo-900/40', borderClass: 'border-blue-200 dark:border-blue-800/70', textClass: 'text-indigo-700 dark:text-indigo-300' },

  // Actions
  { id: 'act_ok', pack: 'actions', emoji: '👌', labelEn: 'OK!', labelVi: 'OK luôn!', bgClass: 'from-emerald-50 to-green-100 dark:from-emerald-950/60 dark:to-green-900/40', borderClass: 'border-emerald-200 dark:border-emerald-800/70', textClass: 'text-emerald-700 dark:text-emerald-300' },
  { id: 'act_deal', pack: 'actions', emoji: '🤝', labelEn: 'Deal!', labelVi: 'Chốt kèo!', bgClass: 'from-blue-50 to-indigo-100 dark:from-blue-950/60 dark:to-indigo-900/40', borderClass: 'border-blue-200 dark:border-blue-800/70', textClass: 'text-blue-700 dark:text-blue-300' },
  { id: 'act_omw', pack: 'actions', emoji: '🏃', labelEn: 'On my way!', labelVi: 'Đang tới nè', bgClass: 'from-cyan-50 to-sky-100 dark:from-cyan-950/60 dark:to-sky-900/40', borderClass: 'border-cyan-200 dark:border-cyan-800/70', textClass: 'text-cyan-700 dark:text-cyan-300' },
  { id: 'act_go', pack: 'actions', emoji: '🚀', labelEn: "Let's go!", labelVi: 'Triển thôi!', bgClass: 'from-violet-50 to-indigo-100 dark:from-violet-950/60 dark:to-indigo-900/40', borderClass: 'border-violet-200 dark:border-violet-800/70', textClass: 'text-violet-700 dark:text-violet-300' },
  { id: 'act_done', pack: 'actions', emoji: '✅', labelEn: 'All done!', labelVi: 'Xong rồi!', bgClass: 'from-green-50 to-emerald-100 dark:from-green-950/60 dark:to-emerald-900/40', borderClass: 'border-green-200 dark:border-green-800/70', textClass: 'text-green-700 dark:text-green-300' },
  { id: 'act_work', pack: 'actions', emoji: '💻', labelEn: 'Busy now', labelVi: 'Đang chạy deadline', bgClass: 'from-slate-100 to-blue-100 dark:from-slate-900/70 dark:to-blue-950/50', borderClass: 'border-slate-300 dark:border-slate-700', textClass: 'text-slate-700 dark:text-slate-300' },
  { id: 'act_coffee', pack: 'actions', emoji: '☕', labelEn: 'Coffee?', labelVi: 'Cà phê không?', bgClass: 'from-amber-50 to-orange-100 dark:from-amber-950/60 dark:to-orange-900/40', borderClass: 'border-amber-200 dark:border-amber-800/70', textClass: 'text-amber-800 dark:text-amber-300' },
  { id: 'act_call', pack: 'actions', emoji: '🤙', labelEn: 'Call me!', labelVi: 'Gọi tui nha', bgClass: 'from-teal-50 to-cyan-100 dark:from-teal-950/60 dark:to-cyan-900/40', borderClass: 'border-teal-200 dark:border-teal-800/70', textClass: 'text-teal-700 dark:text-teal-300' },

  // Celebrate
  { id: 'cel_party', pack: 'celebrate', emoji: '🎉', labelEn: 'Congrats!', labelVi: 'Chúc mừng!', bgClass: 'from-amber-50 to-pink-100 dark:from-amber-950/60 dark:to-pink-900/40', borderClass: 'border-amber-200 dark:border-amber-800/70', textClass: 'text-pink-700 dark:text-pink-300' },
  { id: 'cel_bday', pack: 'celebrate', emoji: '🎂', labelEn: 'Happy Bday!', labelVi: 'Sinh nhật vui vẻ', bgClass: 'from-pink-50 to-rose-100 dark:from-pink-950/60 dark:to-rose-900/40', borderClass: 'border-pink-200 dark:border-pink-800/70', textClass: 'text-rose-700 dark:text-rose-300' },
  { id: 'cel_gg', pack: 'celebrate', emoji: '🏆', labelEn: 'Champion!', labelVi: 'Đỉnh của chóp!', bgClass: 'from-yellow-50 to-orange-100 dark:from-yellow-950/60 dark:to-orange-900/40', borderClass: 'border-yellow-300 dark:border-yellow-800/70', textClass: 'text-amber-800 dark:text-amber-300' },
  { id: 'cel_fire', pack: 'celebrate', emoji: '🔥', labelEn: 'On fire!', labelVi: 'Quá cháy!', bgClass: 'from-orange-50 to-rose-100 dark:from-orange-950/60 dark:to-rose-900/40', borderClass: 'border-orange-300 dark:border-orange-800/70', textClass: 'text-orange-700 dark:text-orange-300' },
  { id: 'cel_100', pack: 'celebrate', emoji: '💯', labelEn: 'Perfect!', labelVi: 'Chuẩn 100 điểm', bgClass: 'from-red-50 to-rose-100 dark:from-red-950/60 dark:to-rose-900/40', borderClass: 'border-red-200 dark:border-red-800/70', textClass: 'text-red-700 dark:text-red-300' },
  { id: 'cel_star', pack: 'celebrate', emoji: '✨', labelEn: 'Awesome!', labelVi: 'Tuyệt vời!', bgClass: 'from-violet-50 to-fuchsia-100 dark:from-violet-950/60 dark:to-fuchsia-900/40', borderClass: 'border-violet-200 dark:border-violet-800/70', textClass: 'text-fuchsia-700 dark:text-fuchsia-300' },
  { id: 'cel_cheer', pack: 'celebrate', emoji: '💪', labelEn: 'You got this', labelVi: 'Cố lên nhé!', bgClass: 'from-sky-50 to-indigo-100 dark:from-sky-950/60 dark:to-indigo-900/40', borderClass: 'border-sky-200 dark:border-sky-800/70', textClass: 'text-blue-700 dark:text-blue-300' },
  { id: 'cel_clap', pack: 'celebrate', emoji: '👏', labelEn: 'Bravo!', labelVi: 'Quá đỉnh!', bgClass: 'from-lime-50 to-emerald-100 dark:from-lime-950/60 dark:to-emerald-900/40', borderClass: 'border-lime-200 dark:border-lime-800/70', textClass: 'text-emerald-700 dark:text-emerald-300' },
];

const STICKER_MAP = new Map<string, StickerDef>(STICKER_CATALOG.map((s) => [s.id, s]));

export function encodeSticker(stickerId: string): string {
  return `${STICKER_EVENT_PREFIX}${JSON.stringify({ v: 1, id: stickerId })}`;
}

export function parseSticker(content?: string | null): StickerDef | null {
  if (!content || !content.startsWith(STICKER_EVENT_PREFIX)) return null;
  try {
    const raw = JSON.parse(content.slice(STICKER_EVENT_PREFIX.length)) as { v?: number; id?: string };
    if (raw.v !== 1 || typeof raw.id !== 'string') return null;
    return STICKER_MAP.get(raw.id) || null;
  } catch {
    return null;
  }
}

export interface ContactCardPayload {
  v: 1;
  uid: string;
  displayName: string;
  username: string;
  avatar?: string;
}

function isSafeAvatarUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return (
    /^https?:\/\//i.test(raw) ||
    /^\/api\/storage\/file\/(avatars|groups|conversations)\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(raw)
  );
}

export function encodeContactCard(card: Omit<ContactCardPayload, 'v'>): string {
  const safeAvatar =
    card.avatar && isSafeAvatarUrl(card.avatar) && card.avatar.length <= 300
      ? card.avatar
      : undefined;
  const payload: ContactCardPayload = {
    v: 1,
    uid: card.uid.slice(0, 128),
    displayName: card.displayName.trim().slice(0, 60),
    username: card.username.trim().slice(0, 24),
    ...(safeAvatar ? { avatar: safeAvatar } : {}),
  };
  return `${CONTACT_CARD_PREFIX}${JSON.stringify(payload)}`;
}

export function parseContactCard(content?: string | null): ContactCardPayload | null {
  if (!content || !content.startsWith(CONTACT_CARD_PREFIX)) return null;
  try {
    const raw = JSON.parse(content.slice(CONTACT_CARD_PREFIX.length)) as Partial<ContactCardPayload>;
    if (
      raw.v !== 1 ||
      typeof raw.uid !== 'string' ||
      !raw.uid ||
      typeof raw.displayName !== 'string' ||
      typeof raw.username !== 'string'
    ) {
      return null;
    }
    return {
      v: 1,
      uid: raw.uid,
      displayName: raw.displayName,
      username: raw.username,
      avatar: isSafeAvatarUrl(raw.avatar) ? raw.avatar : undefined,
    };
  } catch {
    return null;
  }
}

export type ReminderRepeat = 'none' | 'daily' | 'weekly';

export interface ReminderPayload {
  v: 1;
  id: string;
  title: string;
  dueAt: number;
  note?: string;
  repeat: ReminderRepeat;
  creatorId: string;
}

export function encodeReminder(payload: Omit<ReminderPayload, 'v' | 'id'>): string {
  const clean: ReminderPayload = {
    v: 1,
    id: `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: payload.title.trim().slice(0, 80),
    dueAt: Math.round(payload.dueAt),
    note: payload.note?.trim().slice(0, 160) || undefined,
    repeat:
      payload.repeat === 'daily' || payload.repeat === 'weekly'
        ? payload.repeat
        : 'none',
    creatorId: payload.creatorId.slice(0, 128),
  };
  return `${REMINDER_EVENT_PREFIX}${JSON.stringify(clean)}`;
}

export function parseReminder(content?: string | null): ReminderPayload | null {
  if (!content || !content.startsWith(REMINDER_EVENT_PREFIX)) return null;
  try {
    const raw = JSON.parse(content.slice(REMINDER_EVENT_PREFIX.length)) as Partial<ReminderPayload>;
    if (
      raw.v !== 1 ||
      typeof raw.id !== 'string' ||
      typeof raw.title !== 'string' ||
      typeof raw.dueAt !== 'number' ||
      !Number.isFinite(raw.dueAt)
    ) {
      return null;
    }
    return {
      v: 1,
      id: raw.id,
      title: raw.title,
      dueAt: raw.dueAt,
      note: typeof raw.note === 'string' ? raw.note : undefined,
      repeat:
        raw.repeat === 'daily' || raw.repeat === 'weekly' ? raw.repeat : 'none',
      creatorId: typeof raw.creatorId === 'string' ? raw.creatorId : '',
    };
  } catch {
    return null;
  }
}

export function getNextReminderOccurrence(dueAt: number, repeat: ReminderRepeat, nowMs = Date.now()): number {
  if (repeat === 'none' || dueAt > nowMs) return dueAt;
  const step = repeat === 'daily' ? 86_400_000 : 7 * 86_400_000;
  const steps = Math.ceil((nowMs - dueAt) / step);
  return dueAt + Math.max(0, steps) * step;
}

export function formatReminderCountdown(
  dueAt: number,
  repeat: ReminderRepeat,
  language: AppLanguage,
  nowMs = Date.now()
): { label: string; state: 'upcoming' | 'due' | 'past'; effectiveDueAt: number } {
  const isVi = language === 'vi';
  const effectiveDueAt = getNextReminderOccurrence(dueAt, repeat, nowMs);
  const diffMs = effectiveDueAt - nowMs;

  if (diffMs < -5 * 60_000 && repeat === 'none') {
    return { label: isVi ? 'Đã qua' : 'Past', state: 'past', effectiveDueAt };
  }
  if (diffMs <= 60_000 && diffMs >= -5 * 60_000) {
    return { label: isVi ? 'Đã đến giờ!' : 'Due now!', state: 'due', effectiveDueAt };
  }

  const totalMin = Math.ceil(diffMs / 60_000);
  if (totalMin < 60) {
    return {
      label: isVi ? `Còn ${totalMin} phút` : `In ${totalMin}m`,
      state: 'upcoming',
      effectiveDueAt,
    };
  }
  const totalHrs = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHrs < 24) {
    return {
      label: isVi
        ? remMin > 0
          ? `Còn ${totalHrs}g ${remMin}p`
          : `Còn ${totalHrs} giờ`
        : remMin > 0
          ? `In ${totalHrs}h ${remMin}m`
          : `In ${totalHrs}h`,
      state: 'upcoming',
      effectiveDueAt,
    };
  }
  const days = Math.floor(totalHrs / 24);
  const remHrs = totalHrs % 24;
  return {
    label: isVi
      ? remHrs > 0
        ? `Còn ${days} ngày ${remHrs}g`
        : `Còn ${days} ngày`
      : remHrs > 0
        ? `In ${days}d ${remHrs}h`
        : `In ${days}d`,
    state: 'upcoming',
    effectiveDueAt,
  };
}

export function isSpecialMessageContent(content?: string | null): boolean {
  if (!content) return false;
  return (
    content.startsWith(STICKER_EVENT_PREFIX) ||
    content.startsWith(CONTACT_CARD_PREFIX) ||
    content.startsWith(REMINDER_EVENT_PREFIX)
  );
}

export function getSpecialMessagePreview(
  content: string | undefined | null,
  language: AppLanguage
): string | null {
  if (!content) return null;
  const isVi = language === 'vi';
  const sticker = parseSticker(content);
  if (sticker) {
    return `${sticker.emoji} [${isVi ? 'Sticker' : 'Sticker'}] ${isVi ? sticker.labelVi : sticker.labelEn}`;
  }
  const card = parseContactCard(content);
  if (card) {
    return `🪪 [${isVi ? 'Danh thiếp' : 'Contact'}] ${card.displayName}`;
  }
  const rem = parseReminder(content);
  if (rem) {
    return `⏰ [${isVi ? 'Nhắc hẹn' : 'Reminder'}] ${rem.title}`;
  }
  return null;
}

const MUTED_REMINDERS_KEY = 'echatly_muted_reminders_v1';
const FIRED_REMINDERS_KEY = 'echatly_fired_reminders_v1';

function readIdList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeIdList(key: string, ids: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids.slice(-200)));
  } catch {
    // ignore storage errors
  }
}

export function isReminderMutedLocal(reminderId: string): boolean {
  return readIdList(MUTED_REMINDERS_KEY).includes(reminderId);
}

export function toggleReminderMutedLocal(reminderId: string): boolean {
  const list = readIdList(MUTED_REMINDERS_KEY);
  const exists = list.includes(reminderId);
  const next = exists ? list.filter((id) => id !== reminderId) : [...list, reminderId];
  writeIdList(MUTED_REMINDERS_KEY, next);
  return !exists;
}

export function hasReminderFiredLocal(key: string): boolean {
  return readIdList(FIRED_REMINDERS_KEY).includes(key);
}

export function markReminderFiredLocal(key: string): void {
  const list = readIdList(FIRED_REMINDERS_KEY);
  if (!list.includes(key)) {
    writeIdList(FIRED_REMINDERS_KEY, [...list, key]);
  }
}
