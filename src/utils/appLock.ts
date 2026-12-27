const STORAGE_KEY = 'chatly_app_lock_v1';
const LOCK_STATE_KEY = 'chatly_app_locked_state';
const EVENT_NAME = 'chatly-app-lock-change';

interface StoredAppLockConfig {
  salt: string;
  hash: string;
  autoLockMinutes: number; // kept for backward compatibility (unused)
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
        autoLockMinutes: 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function emitChange(): void {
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
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await hashPinWithSalt(pin, salt);
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ salt, hash, autoLockMinutes: 0 })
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
