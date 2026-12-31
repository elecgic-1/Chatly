export interface QuickReplyItem {
  id: string;
  shortcut: string; // without leading '/'
  text: string;
}

const STORAGE_KEY_PREFIX = 'chatly_quick_replies_';

export const DEFAULT_QUICK_REPLIES_VI: QuickReplyItem[] = [
  { id: 'def_hi', shortcut: 'chao', text: 'Xin chào! Mình có thể giúp gì cho bạn?' },
  { id: 'def_ok', shortcut: 'ok', text: 'Ok, mình đã nhận được thông tin rồi nhé.' },
  { id: 'def_wait', shortcut: 'cho', text: 'Bạn chờ mình một chút nhé, mình đang kiểm tra.' },
  { id: 'def_thanks', shortcut: 'camon', text: 'Cảm ơn bạn rất nhiều!' },
];

export const DEFAULT_QUICK_REPLIES_EN: QuickReplyItem[] = [
  { id: 'def_hi', shortcut: 'hi', text: 'Hey! How can I help you?' },
  { id: 'def_ok', shortcut: 'ok', text: 'Got it, thanks for the update!' },
  { id: 'def_wait', shortcut: 'wait', text: 'One moment please, checking now.' },
  { id: 'def_thanks', shortcut: 'thanks', text: 'Thank you so much!' },
];

export function normalizeShortcut(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
}

export function loadQuickReplies(uid: string, language: 'en' | 'vi' = 'vi'): QuickReplyItem[] {
  if (typeof window === 'undefined') {
    return language === 'vi' ? DEFAULT_QUICK_REPLIES_VI : DEFAULT_QUICK_REPLIES_EN;
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${uid}`);
    if (!raw) {
      return language === 'vi' ? DEFAULT_QUICK_REPLIES_VI : DEFAULT_QUICK_REPLIES_EN;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return language === 'vi' ? DEFAULT_QUICK_REPLIES_VI : DEFAULT_QUICK_REPLIES_EN;
    }
    return parsed
      .filter(
        (x): x is QuickReplyItem =>
          Boolean(x) &&
          typeof (x as QuickReplyItem).id === 'string' &&
          typeof (x as QuickReplyItem).shortcut === 'string' &&
          typeof (x as QuickReplyItem).text === 'string'
      )
      .slice(0, 50);
  } catch {
    return language === 'vi' ? DEFAULT_QUICK_REPLIES_VI : DEFAULT_QUICK_REPLIES_EN;
  }
}

export function saveQuickReplies(uid: string, items: QuickReplyItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${uid}`, JSON.stringify(items.slice(0, 50)));
    window.dispatchEvent(new CustomEvent('chatly:quick-replies-updated', { detail: { uid } }));
  } catch {
    // ignore storage errors
  }
}

export const AUTO_DND_SCREEN_SHARE_KEY = 'chatly_auto_dnd_screen_share';
export const SIDEBAR_COLLAPSED_KEY = 'chatly_sidebar_collapsed';

export function getAutoDndOnScreenShare(): boolean {
  if (typeof window === 'undefined') return true;
  const val = window.localStorage.getItem(AUTO_DND_SCREEN_SHARE_KEY);
  return val === null ? true : val === '1';
}

export function setAutoDndOnScreenShare(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_DND_SCREEN_SHARE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function getStoredSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
}

export function setStoredSidebarCollapsed(collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // ignore
  }
}
