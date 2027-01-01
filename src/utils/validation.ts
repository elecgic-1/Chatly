import type { Timestamp } from 'firebase/firestore';

export const LIMITS = {
  DISPLAY_NAME_MIN: 1,
  DISPLAY_NAME_MAX: 60,
  USERNAME_MIN: 3,
  USERNAME_MAX: 24,
  BIO_MAX: 240,
  GROUP_NAME_MAX: 80,
  MESSAGE_MAX: 4000,
  MAX_IMAGE_BYTES: 10 * 1024 * 1024,
  MAX_FILE_BYTES: 20 * 1024 * 1024,
  MAX_VIDEO_BYTES: 20 * 1024 * 1024,
  MAX_AUDIO_BYTES: 15 * 1024 * 1024,
} as const;

export const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
export const ALLOWED_AUDIO_TYPES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-m4a',
];
export const ALLOWED_FILE_TYPES = [
  ...ALLOWED_IMAGE_TYPES,
  ...ALLOWED_VIDEO_TYPES,
  ...ALLOWED_AUDIO_TYPES,
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.rar',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
];

function getActiveLocale(): 'vi' | 'en' {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('chatly_language') === 'vi'
      ? 'vi'
      : 'en';
  } catch {
    return 'en';
  }
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  valid: boolean;
  requirements: {
    length: boolean;
    upper: boolean;
    lower: boolean;
    number: boolean;
    special: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  const requirements = {
    length: password.length >= 8,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    number: /\d/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };

  const passedCount = Object.values(requirements).filter(Boolean).length;
  const score = Math.min(4, Math.max(0, passedCount - 1)) as 0 | 1 | 2 | 3 | 4;
  const valid = requirements.length && requirements.upper && requirements.lower && requirements.number;
  const isVi = getActiveLocale() === 'vi';

  const labels: Record<0 | 1 | 2 | 3 | 4, string> = isVi
    ? {
        0: 'Quá yếu',
        1: 'Yếu',
        2: 'Trung bình',
        3: 'Mạnh',
        4: 'Rất mạnh',
      }
    : {
        0: 'Too weak',
        1: 'Weak',
        2: 'Fair',
        3: 'Strong',
        4: 'Very strong',
      };

  return { score, label: labels[score], valid, requirements };
}

export function validateUsername(username: string): string | null {
  const isVi = getActiveLocale() === 'vi';
  const trimmed = username.trim();
  if (!trimmed) return isVi ? 'Vui lòng nhập tên người dùng.' : 'Username is required.';
  if (/\s/.test(trimmed)) return isVi ? 'Tên người dùng không được chứa khoảng trắng.' : 'Username cannot contain spaces.';
  if (trimmed.length < LIMITS.USERNAME_MIN) {
    return isVi
      ? `Tên người dùng phải có ít nhất ${LIMITS.USERNAME_MIN} ký tự.`
      : `Username must be at least ${LIMITS.USERNAME_MIN} characters.`;
  }
  if (trimmed.length > LIMITS.USERNAME_MAX) {
    return isVi
      ? `Tên người dùng không được vượt quá ${LIMITS.USERNAME_MAX} ký tự.`
      : `Username cannot exceed ${LIMITS.USERNAME_MAX} characters.`;
  }
  if (!USERNAME_REGEX.test(trimmed)) {
    return isVi
      ? 'Tên người dùng chỉ được chứa chữ cái, số và dấu gạch dưới.'
      : 'Username can only contain letters, numbers, and underscores.';
  }
  return null;
}

export function validateDisplayName(displayName: string): string | null {
  const isVi = getActiveLocale() === 'vi';
  const trimmed = displayName.trim();
  if (!trimmed) return isVi ? 'Vui lòng nhập tên hiển thị.' : 'Display name is required.';
  if (trimmed.length > LIMITS.DISPLAY_NAME_MAX) {
    return isVi
      ? `Tên hiển thị không được vượt quá ${LIMITS.DISPLAY_NAME_MAX} ký tự.`
      : `Display name cannot exceed ${LIMITS.DISPLAY_NAME_MAX} characters.`;
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  const gb = safe / (1024 * 1024 * 1024);
  return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(2)} GB`;
}

export function formatMessageTime(ts?: Timestamp | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  const date = ts.toDate();
  const locale = getActiveLocale() === 'vi' ? 'vi-VN' : 'en-US';
  return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function formatConversationTime(ts?: Timestamp | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  const date = ts.toDate();
  const now = new Date();
  const locale = getActiveLocale() === 'vi' ? 'vi-VN' : 'en-US';
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0 && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  }
  if (diffDays < 7) {
    return date.toLocaleDateString(locale, { weekday: 'short' });
  }
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

export function formatDateDivider(ts?: Timestamp | null): string {
  const isVi = getActiveLocale() === 'vi';
  if (!ts || typeof ts.toDate !== 'function') return isVi ? 'Hôm nay' : 'Today';
  const date = ts.toDate();
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (date.toDateString() === now.toDateString()) return isVi ? 'Hôm nay' : 'Today';
  if (date.toDateString() === yesterday.toDateString()) return isVi ? 'Hôm qua' : 'Yesterday';
  return date.toLocaleDateString(isVi ? 'vi-VN' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatLastSeen(ts?: Timestamp | null): string {
  const isVi = getActiveLocale() === 'vi';
  if (!ts || typeof ts.toDate !== 'function') return isVi ? 'Ngoại tuyến' : 'Offline';
  const date = ts.toDate();
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return isVi ? 'Vừa truy cập' : 'Last seen just now';
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return isVi ? `Truy cập ${mins} phút trước` : `Last seen ${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return isVi ? `Truy cập ${hrs} giờ trước` : `Last seen ${hrs}h ago`;
  }
  const formatted = date.toLocaleDateString(isVi ? 'vi-VN' : 'en-US', {
    month: 'short',
    day: 'numeric',
  });
  return isVi ? `Truy cập ${formatted}` : `Last seen ${formatted}`;
}

export function getInitials(name?: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export async function compressImageFile(file: File, maxDimension = 1440, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width <= maxDimension && height <= maxDimension && file.size < 450 * 1024) {
        resolve(file);
        return;
      }
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      width = Math.round(width * scale);
      height = Math.round(height * scale);

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outType = file.type === 'image/png' ? 'image/png' : 'image/webp';
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const ext = outType === 'image/png' ? 'png' : 'webp';
          const newName = file.name.replace(/\.[^.]+$/, `.${ext}`);
          resolve(new File([blob], newName, { type: outType }));
        },
        outType,
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export interface ChatThemeConfig {
  id: 'signal' | 'ocean' | 'coral' | 'violet' | 'mint' | 'obsidian';
  name: string;
  swatch: string;
  bubbleBg: string;
  accentText: string;
  softBg: string;
}

export const CHAT_THEMES: Record<ChatThemeConfig['id'], ChatThemeConfig> = {
  signal: {
    id: 'signal',
    name: 'Signal Blue',
    swatch: '#2563EB',
    bubbleBg: 'bg-[#2563EB]',
    accentText: 'text-[#2563EB] dark:text-[#60A5FA]',
    softBg: 'bg-[#2563EB]/10 dark:bg-[#60A5FA]/15',
  },
  ocean: {
    id: 'ocean',
    name: 'Slate Petrol',
    swatch: '#2C5E6B',
    bubbleBg: 'bg-[#2C5E6B]',
    accentText: 'text-[#2C5E6B] dark:text-[#64A8B8]',
    softBg: 'bg-[#2C5E6B]/10 dark:bg-[#64A8B8]/15',
  },
  coral: {
    id: 'coral',
    name: 'Terracotta',
    swatch: '#B45309',
    bubbleBg: 'bg-[#B45309]',
    accentText: 'text-[#B45309] dark:text-[#F59E0B]',
    softBg: 'bg-[#B45309]/10 dark:bg-[#F59E0B]/15',
  },
  violet: {
    id: 'violet',
    name: 'Plum Dusk',
    swatch: '#6D3B5E',
    bubbleBg: 'bg-[#6D3B5E]',
    accentText: 'text-[#6D3B5E] dark:text-[#C08AB0]',
    softBg: 'bg-[#6D3B5E]/10 dark:bg-[#C08AB0]/15',
  },
  mint: {
    id: 'mint',
    name: 'Moss Green',
    swatch: '#2F6F4E',
    bubbleBg: 'bg-[#2F6F4E]',
    accentText: 'text-[#2F6F4E] dark:text-[#5FB588]',
    softBg: 'bg-[#2F6F4E]/10 dark:bg-[#5FB588]/15',
  },
  obsidian: {
    id: 'obsidian',
    name: 'Carbon Ink',
    swatch: '#272724',
    bubbleBg: 'bg-[#1F1F1C] dark:bg-[#3A3A35]',
    accentText: 'text-[#272724] dark:text-[#E5E4DE]',
    softBg: 'bg-[#141413]/8 dark:bg-[#F5F4F0]/10',
  },
};

export function getChatTheme(themeId?: string): ChatThemeConfig {
  if (themeId && themeId in CHAT_THEMES) {
    return CHAT_THEMES[themeId as ChatThemeConfig['id']];
  }
  return CHAT_THEMES.signal;
}

export function extractUrls(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"'`]+/gi);
  if (!matches) return [];
  return Array.from(new Set(matches.map((u) => u.replace(/[),.;!?]+$/, ''))));
}

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockRegistered = false;

function ensureAudioUnlock(): void {
  if (audioUnlockRegistered || typeof window === 'undefined') return;
  audioUnlockRegistered = true;
  const unlock = () => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      try {
        sharedAudioCtx = new AudioCtx();
      } catch {
        return;
      }
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

if (typeof window !== 'undefined') {
  ensureAudioUnlock();
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  ensureAudioUnlock();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playChimeSound(kind: 'message' | 'call' = 'message'): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'call') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.start(now);
      osc.stop(now + 0.4);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.2);
    }
  } catch {
    // Ignore autoplay restrictions before user interaction
  }
}

export function startCallRingtoneLoop(kind: 'incoming' | 'outgoing'): () => void {
  let stopped = false;
  const activeNodes = new Set<{ stop: () => void }>();

  const stopActiveNotes = () => {
    activeNodes.forEach((node) => {
      try {
        node.stop();
      } catch {
        // ignore
      }
    });
    activeNodes.clear();
  };

  const playBurst = () => {
    if (stopped) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const schedule = () => {
      if (stopped) return;
      try {
        const now = ctx.currentTime;
        if (kind === 'outgoing') {
          // Soft dual-tone telephone/Messenger ringback ("tút... tút...")
          const master = ctx.createGain();
          master.connect(ctx.destination);
          master.gain.setValueAtTime(0.0001, now);
          master.gain.linearRampToValueAtTime(0.08, now + 0.03);
          master.gain.setValueAtTime(0.08, now + 0.9);
          master.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);

          const oscA = ctx.createOscillator();
          const oscB = ctx.createOscillator();
          oscA.type = 'sine';
          oscB.type = 'sine';
          oscA.frequency.setValueAtTime(440, now);
          oscB.frequency.setValueAtTime(480, now);
          oscA.connect(master);
          oscB.connect(master);

          oscA.start(now);
          oscB.start(now);
          oscA.stop(now + 1.06);
          oscB.stop(now + 1.06);

          const cleaner = {
            stop: () => {
              try {
                master.gain.cancelScheduledValues(ctx.currentTime);
                master.gain.setValueAtTime(0.0001, ctx.currentTime);
                oscA.stop();
                oscB.stop();
              } catch {
                // ignore
              }
            },
          };
          activeNodes.add(cleaner);
          oscA.onended = () => activeNodes.delete(cleaner);
        } else {
          // Pleasant two-phrase melodic incoming ringtone
          const notes = [
            { freq: 587.33, offset: 0, dur: 0.18 },
            { freq: 739.99, offset: 0.11, dur: 0.18 },
            { freq: 880, offset: 0.22, dur: 0.24 },
            { freq: 1174.66, offset: 0.34, dur: 0.32 },
            { freq: 587.33, offset: 0.78, dur: 0.18 },
            { freq: 739.99, offset: 0.89, dur: 0.18 },
            { freq: 880, offset: 1.0, dur: 0.24 },
            { freq: 1174.66, offset: 1.12, dur: 0.34 },
          ];
          const master = ctx.createGain();
          master.connect(ctx.destination);
          master.gain.setValueAtTime(1, now);

          const oscs: OscillatorNode[] = [];
          for (const n of notes) {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(n.freq, now + n.offset);
            g.gain.setValueAtTime(0.0001, now + n.offset);
            g.gain.linearRampToValueAtTime(0.14, now + n.offset + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, now + n.offset + n.dur);
            osc.connect(g);
            g.connect(master);
            osc.start(now + n.offset);
            osc.stop(now + n.offset + n.dur + 0.02);
            oscs.push(osc);
          }

          const cleaner = {
            stop: () => {
              try {
                master.gain.cancelScheduledValues(ctx.currentTime);
                master.gain.setValueAtTime(0.0001, ctx.currentTime);
                oscs.forEach((o) => o.stop());
              } catch {
                // ignore
              }
            },
          };
          activeNodes.add(cleaner);
          const lastOsc = oscs[oscs.length - 1];
          if (lastOsc) {
            lastOsc.onended = () => activeNodes.delete(cleaner);
          }
        }
      } catch {
        // Ignore playback errors
      }
    };

    if (ctx.state === 'suspended') {
      ctx.resume().then(schedule).catch(() => {});
    } else {
      schedule();
    }
  };

  playBurst();
  const intervalMs = kind === 'outgoing' ? 3000 : 2400;
  const timer = window.setInterval(playBurst, intervalMs);

  return () => {
    stopped = true;
    window.clearInterval(timer);
    stopActiveNotes();
  };
}
