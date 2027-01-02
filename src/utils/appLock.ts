const STORAGE_KEY = 'chatly_app_lock_v1';
const LOCK_STATE_KEY = 'chatly_app_locked_state';
const EVENT_NAME = 'chatly-app-lock-change';

export type AutoLockMinutes = 0 | 1 | 5 | 15 | 30;

export interface AppLockPreferences {
  autoLockMinutes: AutoLockMinutes;
  lockOnSystemLock: boolean;
  hideNotificationsWhenLocked: boolean;
}

interface StoredAppLockConfig {
  salt: string;
  hash: string;
  autoLockMinutes: AutoLockMinutes;
  lockOnSystemLock: boolean;
  hideNotificationsWhenLocked: boolean;
}

const VALID_AUTO_LOCK_MINUTES = new Set<number>([0, 1, 5, 15, 30]);

function normalizeAutoLockMinutes(val: unknown): AutoLockMinutes {
  const num = typeof val === 'number' ? val : Number(val);
  return VALID_AUTO_LOCK_MINUTES.has(num) ? (num as AutoLockMinutes) : 0;
}

export function isAppLockSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(window.chatlyDesktop?.isDesktop);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function readConfig(): StoredAppLockConfig | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAppLockConfig>;
    if (
      typeof parsed.salt === 'string' &&
      parsed.salt.length >= 8 &&
      typeof parsed.hash === 'string' &&
      parsed.hash.length >= 32
    ) {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        autoLockMinutes: normalizeAutoLockMinutes(parsed.autoLockMinutes),
        lockOnSystemLock: parsed.lockOnSystemLock !== false,
        hideNotificationsWhenLocked: parsed.hideNotificationsWhenLocked !== false,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function syncAppLockStateToDesktop(): void {
  if (!isAppLockSupported()) return;
  try {
    const cfg = readConfig();
    const locked = Boolean(cfg) && window.localStorage.getItem(LOCK_STATE_KEY) === '1';
    const hideNotifications = cfg ? cfg.hideNotificationsWhenLocked : false;
    window.chatlyDesktop?.setAppLockState?.({ locked, hideNotifications });
  } catch {
    // ignore
  }
}

function emitChange(): void {
  syncAppLockStateToDesktop();
  try {
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  } catch {
    // ignore
  }
}

export function subscribeAppLockChange(listener: () => void): () => void {
  window.addEventListener(EVENT_NAME, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(EVENT_NAME, listener);
    window.removeEventListener('storage', listener);
  };
}

export function hasAppLockPin(): boolean {
  if (!isAppLockSupported()) return false;
  return Boolean(readConfig());
}

export function getAppLockPreferences(): AppLockPreferences {
  const cfg = readConfig();
  return {
    autoLockMinutes: cfg?.autoLockMinutes ?? 0,
    lockOnSystemLock: cfg?.lockOnSystemLock ?? true,
    hideNotificationsWhenLocked: cfg?.hideNotificationsWhenLocked ?? true,
  };
}

export function updateAppLockPreferences(
  patch: Partial<AppLockPreferences>
): AppLockPreferences {
  const cfg = readConfig();
  if (!cfg) {
    return {
      autoLockMinutes: 0,
      lockOnSystemLock: true,
      hideNotificationsWhenLocked: true,
    };
  }
  const next: StoredAppLockConfig = {
    ...cfg,
    autoLockMinutes:
      patch.autoLockMinutes !== undefined
        ? normalizeAutoLockMinutes(patch.autoLockMinutes)
        : cfg.autoLockMinutes,
    lockOnSystemLock:
      patch.lockOnSystemLock !== undefined
        ? Boolean(patch.lockOnSystemLock)
        : cfg.lockOnSystemLock,
    hideNotificationsWhenLocked:
      patch.hideNotificationsWhenLocked !== undefined
        ? Boolean(patch.hideNotificationsWhenLocked)
        : cfg.hideNotificationsWhenLocked,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    // ignore
  }
  return {
    autoLockMinutes: next.autoLockMinutes,
    lockOnSystemLock: next.lockOnSystemLock,
    hideNotificationsWhenLocked: next.hideNotificationsWhenLocked,
  };
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

export async function setAppLockPin(pin: string): Promise<void> {
  if (!isAppLockSupported()) {
    throw new Error('App Lock is only supported in the EChatly desktop app.');
  }
  if (!isValidPinFormat(pin)) {
    throw new Error('PIN must be 4 to 6 digits.');
  }
  const existing = readConfig();
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await hashPinWithSalt(pin, salt);
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      salt,
      hash,
      autoLockMinutes: existing?.autoLockMinutes ?? 0,
      lockOnSystemLock: existing?.lockOnSystemLock ?? true,
      hideNotificationsWhenLocked: existing?.hideNotificationsWhenLocked ?? true,
    })
  );
  setAppLocked(false);
  emitChange();
}

export async function verifyAppLockPin(pin: string): Promise<boolean> {
  const cfg = readConfig();
  if (!cfg) return true;
  if (!isValidPinFormat(pin)) return false;
  const computed = await hashPinWithSalt(pin, cfg.salt);
  return computed === cfg.hash;
}

export function removeAppLockPin(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LOCK_STATE_KEY);
    window.sessionStorage.removeItem(LOCK_STATE_KEY);
    emitChange();
  } catch {
    // ignore
  }
}

export function isAppLocked(): boolean {
  if (!isAppLockSupported() || !hasAppLockPin()) return false;
  try {
    return window.localStorage.getItem(LOCK_STATE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAppLocked(locked: boolean): void {
  try {
    if (locked && isAppLockSupported() && hasAppLockPin()) {
      window.localStorage.setItem(LOCK_STATE_KEY, '1');
    } else {
      window.localStorage.removeItem(LOCK_STATE_KEY);
      window.sessionStorage.removeItem(LOCK_STATE_KEY);
    }
    emitChange();
  } catch {
    // ignore
  }
}
