const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
} = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const zlib = require('zlib');

const APP_TITLE = 'EChatly';
const DEFAULT_APP_URL = 'https://echatly.devs.li';
const PROTOCOL_SCHEME = 'chatly';
const OAUTH_LOOPBACK_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_AUTH_BODY_BYTES = 32 * 1024;
const MIN_ZOOM_FACTOR = 0.5;
const MAX_ZOOM_FACTOR = 2.0;
const ZOOM_STEP = 0.1;
const APP_ICON_PATH = path.join(__dirname, 'icons', 'icon.png');
const APP_ICON_ICO_PATH = path.join(__dirname, 'icons', 'icon.ico');
const TRAY_ICON_PATH = path.join(__dirname, 'icons', 'tray.png');
const DEFAULT_CONFIG_PATH = path.join(__dirname, 'config.json');
const BUILD_INFO_PATH = path.join(__dirname, 'build-info.json');

const TRAY_STRINGS = {
  en: {
    open: 'Open EChatly',
    reload: 'Reload',
    zoomIn: 'Zoom In (Ctrl +)',
    zoomOut: 'Zoom Out (Ctrl -)',
    zoomReset: 'Actual Size (Ctrl 0)',
    fullscreen: 'Full Screen (F11)',
    screenshot: 'Capture Screen (Ctrl+Alt+A)',
    dnd: 'Do Not Disturb',
    dndOff: 'Off',
    dnd1h: 'For 1 hour',
    dnd8h: 'For 8 hours',
    dndForever: 'Until I turn it back on',
    dndBadge: 'DND',
    thumbarLock: 'Lock EChatly',
    thumbarCapture: 'Capture Screen',
    thumbarOpen: 'Open EChatly',
    lockNow: 'Lock EChatly (Ctrl+L)',
    newMsgMasked: 'You have a new message',
    jumpDocs: 'My Document',
    jumpDocsDesc: 'Open your saved notes and files',
    jumpNewChat: 'New chat',
    jumpNewChatDesc: 'Start a new conversation',
    jumpLock: 'Lock EChatly',
    jumpLockDesc: 'Lock app immediately with PIN',
    jumpDndOn: 'Enable Do Not Disturb (1h)',
    jumpDndOff: 'Disable Do Not Disturb',
    jumpDndDesc: 'Toggle Do Not Disturb notifications',
    language: 'Language',
    english: 'English',
    vietnamese: 'Tiếng Việt',
    quit: 'Quit EChatly',
    unreadTooltip: (count) => `${APP_TITLE} (${count} unread)`,
  },
  vi: {
    open: 'Mở EChatly',
    reload: 'Tải lại',
    zoomIn: 'Phóng to (Ctrl +)',
    zoomOut: 'Thu nhỏ (Ctrl -)',
    zoomReset: 'Kích thước mặc định (Ctrl 0)',
    fullscreen: 'Toàn màn hình (F11)',
    screenshot: 'Chụp màn hình (Ctrl+Alt+A)',
    dnd: 'Không làm phiền (DND)',
    dndOff: 'Tắt',
    dnd1h: 'Trong 1 giờ',
    dnd8h: 'Trong 8 giờ',
    dndForever: 'Đến khi bật lại',
    dndBadge: 'DND',
    thumbarLock: 'Khóa EChatly',
    thumbarCapture: 'Chụp màn hình',
    thumbarOpen: 'Mở EChatly',
    lockNow: 'Khóa EChatly (Ctrl+L)',
    newMsgMasked: 'Bạn có tin nhắn mới',
    jumpDocs: 'Tài liệu của tôi',
    jumpDocsDesc: 'Mở ghi chú và tệp đã lưu của bạn',
    jumpNewChat: 'Tạo chat mới',
    jumpNewChatDesc: 'Bắt đầu cuộc trò chuyện mới',
    jumpLock: 'Khóa EChatly',
    jumpLockDesc: 'Khóa ứng dụng ngay bằng mã PIN',
    jumpDndOn: 'Bật Không làm phiền (1 giờ)',
    jumpDndOff: 'Tắt Không làm phiền',
    jumpDndDesc: 'Bật hoặc tắt chế độ Không làm phiền',
    language: 'Ngôn ngữ',
    english: 'English',
    vietnamese: 'Tiếng Việt',
    quit: 'Thoát hoàn toàn',
    unreadTooltip: (count) => `${APP_TITLE} (${count} tin chưa đọc)`,
  },
};

const CONTEXT_MENU_STRINGS = {
  en: {
    addToDict: 'Add to dictionary',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
    copyImage: 'Copy image',
    saveImageAs: 'Save image as...',
    copyImageLink: 'Copy image link',
    openLink: 'Open link in browser',
    copyLink: 'Copy link',
    searchGoogle: (snippet) => `Search Google for "${snippet}"`,
  },
  vi: {
    addToDict: 'Thêm vào từ điển',
    undo: 'Hoàn tác',
    redo: 'Làm lại',
    cut: 'Cắt',
    copy: 'Sao chép',
    paste: 'Dán',
    selectAll: 'Chọn tất cả',
    copyImage: 'Sao chép ảnh',
    saveImageAs: 'Lưu ảnh...',
    copyImageLink: 'Sao chép link ảnh',
    openLink: 'Mở liên kết bằng trình duyệt',
    copyLink: 'Sao chép liên kết',
    searchGoogle: (snippet) => `Tìm "${snippet}" trên Google`,
  },
};

if (process.platform === 'win32') {
  app.setAppUserModelId('com.chatly.desktop');
}

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
const ALLOWED_PERMISSION_SET = new Set([
  'media',
  'mediaKeySystem',
  'display-capture',
  'notifications',
  'clipboard-sanitized-write',
  'fullscreen',
]);
const OAUTH_HOST_SUFFIXES = [
  'accounts.google.com',
  'firebaseapp.com',
  'web.app',
  'googleapis.com',
];

let mainWindow = null;
let callWindow = null;
let allowCallWindowClose = false;
let callCloseFallbackTimer = null;
let tray = null;
let isQuitting = false;
let unreadCount = 0;
let activeAuthSession = null;
let pendingDisplaySource = null;
let activeUpdateDownload = null;
let downloadedUpdatePath = '';
let updateDownloadRatio = -1;
let dndExpiryTimer = null;
let downloadCounter = 0;
let appLockState = { locked: false, hideNotifications: true };
let pendingTaskAction = '';
const activeNotifications = new Map();
const activeDownloads = new Map();

function getUserSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, value) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
  } catch {
    // ignore persistence errors on read-only environments
  }
}

function normalizeAppUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let candidate = raw.trim();
  if (!candidate) return '';
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    // Keep clean origin + optional path without trailing slash
    return parsed.href.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function formatDisplayVersion(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '');
  const m = clean.match(/^(\d+)\.(\d+)\.0$/);
  return m ? `${m[1]}.${m[2]}` : clean;
}

function getBuildInfo() {
  const raw = readJsonFile(BUILD_INFO_PATH, {});
  const buildCode =
    typeof raw.buildCode === 'string'
      ? raw.buildCode
          .trim()
          .replace(/\s+/g, '-')
          .replace(/[^a-zA-Z0-9._-]/g, '')
          .slice(0, 64)
      : '';
  const rawVersion =
    typeof raw.version === 'string' && raw.version.trim()
      ? raw.version.trim()
      : app.getVersion();
  return {
    version: formatDisplayVersion(rawVersion),
    buildCode,
  };
}

function getConfiguredAppUrl() {
  const envUrl = normalizeAppUrl(process.env.CHATLY_APP_URL);
  if (envUrl) return envUrl;

  const bundledConfig = readJsonFile(DEFAULT_CONFIG_PATH, {});
  const bundledUrl = normalizeAppUrl(bundledConfig.appUrl);
  if (bundledUrl) return bundledUrl;

  return DEFAULT_APP_URL;
}

function isTrustedAppOrigin(targetUrl) {
  const configured = getConfiguredAppUrl();
  if (!configured || !targetUrl) return false;
  try {
    return new URL(targetUrl).origin === new URL(configured).origin;
  } catch {
    return false;
  }
}

function isTrustedIpcSender(event) {
  try {
    const senderUrl = event?.sender?.getURL?.() || '';
    if (!senderUrl) return false;
    const parsed = new URL(senderUrl);
    return (
      isTrustedAppOrigin(senderUrl) ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function isOAuthPopupUrl(targetUrl) {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    return OAUTH_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function safeOpenExternal(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      shell.openExternal(parsed.href);
    }
  } catch {
    // ignore malformed URLs
  }
}

function clampZoomFactor(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1.0;
  return Math.round(Math.min(MAX_ZOOM_FACTOR, Math.max(MIN_ZOOM_FACTOR, num)) * 100) / 100;
}

function getSavedZoomFactor() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  return clampZoomFactor(settings.zoomFactor ?? 1.0);
}

function getSavedAlwaysOnTop() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  return Boolean(settings.alwaysOnTop);
}

function applyAlwaysOnTop(enabled) {
  const next = Boolean(enabled);
  const current = readJsonFile(getUserSettingsPath(), {});
  writeJsonFile(getUserSettingsPath(), { ...current, alwaysOnTop: next });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(next, 'floating');
    if (!mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('chatly:always-on-top-changed', next);
    }
  }
  return next;
}

function isSafeDownloadableMediaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:image/')) return true;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function setupContextMenu(webContents) {
  if (!webContents || webContents.isDestroyed()) return;
  webContents.on('context-menu', (_event, params) => {
    if (webContents.isDestroyed()) return;
    const s = CONTEXT_MENU_STRINGS[getSavedLanguage()] || CONTEXT_MENU_STRINGS.en;
    const template = [];
    const pushSep = () => {
      if (template.length > 0 && template[template.length - 1].type !== 'separator') {
        template.push({ type: 'separator' });
      }
    };

    // Spellcheck suggestions inside editable inputs
    if (params.isEditable && params.misspelledWord) {
      const suggestions = Array.isArray(params.dictionarySuggestions)
        ? params.dictionarySuggestions.slice(0, 5)
        : [];
      for (const word of suggestions) {
        template.push({
          label: word,
          click: () => {
            if (!webContents.isDestroyed()) webContents.replaceMisspelling(word);
          },
        });
      }
      if (suggestions.length > 0) pushSep();
      template.push({
        label: s.addToDict,
        click: () => {
          if (!webContents.isDestroyed()) {
            webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord);
          }
        },
      });
      pushSep();
    }

    // Image actions
    if (params.mediaType === 'image' && params.srcURL) {
      template.push({
        label: s.copyImage,
        click: () => {
          if (!webContents.isDestroyed()) webContents.copyImageAt(params.x, params.y);
        },
      });
      if (isSafeDownloadableMediaUrl(params.srcURL)) {
        template.push({
          label: s.saveImageAs,
          click: () => {
            if (!webContents.isDestroyed()) webContents.downloadURL(params.srcURL);
          },
        });
      }
      if (!params.srcURL.startsWith('data:') && !params.srcURL.startsWith('blob:')) {
        template.push({
          label: s.copyImageLink,
          click: () => clipboard.writeText(params.srcURL),
        });
      }
      pushSep();
    }

    // Link actions
    if (params.linkURL) {
      try {
        const parsed = new URL(params.linkURL);
        if (ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
          template.push({
            label: s.openLink,
            click: () => safeOpenExternal(parsed.href),
          });
        }
      } catch {
        // ignore invalid link URL
      }
      template.push({
        label: s.copyLink,
        click: () => clipboard.writeText(params.linkURL),
      });
      pushSep();
    }

    // Editable text controls
    if (params.isEditable) {
      template.push(
        { label: s.undo, role: 'undo', enabled: Boolean(params.editFlags?.canUndo) },
        { label: s.redo, role: 'redo', enabled: Boolean(params.editFlags?.canRedo) },
        { type: 'separator' },
        { label: s.cut, role: 'cut', enabled: Boolean(params.editFlags?.canCut) },
        { label: s.copy, role: 'copy', enabled: Boolean(params.editFlags?.canCopy) },
        { label: s.paste, role: 'paste', enabled: Boolean(params.editFlags?.canPaste) },
        { type: 'separator' },
        { label: s.selectAll, role: 'selectAll', enabled: Boolean(params.editFlags?.canSelectAll) }
      );
    } else if (params.selectionText && params.selectionText.trim()) {
      const selected = params.selectionText.trim();
      const snippet = selected.length > 26 ? `${selected.slice(0, 26)}…` : selected;
      template.push(
        { label: s.copy, role: 'copy' },
        {
          label: s.searchGoogle(snippet),
          click: () =>
            safeOpenExternal(`https://www.google.com/search?q=${encodeURIComponent(selected)}`),
        }
      );
    }

    while (template.length > 0 && template[template.length - 1].type === 'separator') {
      template.pop();
    }
    if (template.length === 0) return;

    const menu = Menu.buildFromTemplate(template);
    const parentWin = BrowserWindow.fromWebContents(webContents) || mainWindow || undefined;
    menu.popup({ window: parentWin });
  });
}

function setupPowerMonitor() {
  if (!powerMonitor) return;
  const emitPowerState = (state, shouldLock) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    mainWindow.webContents.send('chatly:power-state', state);
    if (shouldLock) {
      mainWindow.webContents.send('chatly:quick-lock');
    }
  };
  powerMonitor.on('lock-screen', () => emitPowerState('locked', false));
  powerMonitor.on('suspend', () => emitPowerState('suspended', false));
  powerMonitor.on('unlock-screen', () => emitPowerState('unlocked', false));
  powerMonitor.on('resume', () => emitPowerState('resumed', false));
}

function normalizeLanguage(value) {
  return value === 'vi' ? 'vi' : 'en';
}

function getSavedLanguage() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  return normalizeLanguage(settings.language);
}

function getOrCreateDeviceId() {
  const current = readJsonFile(getUserSettingsPath(), {});
  const existing = typeof current.deviceId === 'string' ? current.deviceId.trim() : '';
  if (/^sess_[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
    return existing;
  }
  const generated = `sess_app_${crypto.randomBytes(9).toString('hex')}`;
  writeJsonFile(getUserSettingsPath(), { ...current, deviceId: generated });
  return generated;
}

function applyLanguage(lang, notifyRenderer = false) {
  const next = normalizeLanguage(lang);
  const current = readJsonFile(getUserSettingsPath(), {});
  writeJsonFile(getUserSettingsPath(), { ...current, language: next });
  updateTrayMenu();
  updateJumpList();
  updateUnreadIndicator(unreadCount);
  setupThumbarButtons();
  if (notifyRenderer && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('chatly:language-changed', next);
  }
  return next;
}

// ---------------------------------------------------------------------------
// Pure-JS PNG generator (zero external deps) for Windows taskbar badge/icons
// ---------------------------------------------------------------------------
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createPngBuffer(width, height, pixelFn) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter byte: None
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelFn(x, y, width, height);
      const idx = rowStart + 1 + x * 4;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const PIXEL_FONT = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
};

function createUnreadBadgeImage(count) {
  const label = count > 9 ? '9+' : String(count);
  const scale = label.length === 1 ? 2 : 2;
  const charW = 5 * scale;
  const charGap = 1 * scale;
  const textW = label.length * charW + (label.length - 1) * charGap;
  const textH = 7 * scale;
  const size = 32;
  const startX = Math.floor((size - textW) / 2);
  const startY = Math.floor((size - textH) / 2);

  const buf = createPngBuffer(size, size, (x, y) => {
    const dx = x - (size - 1) / 2;
    const dy = y - (size - 1) / 2;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > 15.2) return [0, 0, 0, 0];
    // Thin white outer ring for contrast on both light and dark taskbars
    if (dist > 13.6) return [255, 255, 255, 255];

    const rx = x - startX;
    const ry = y - startY;
    if (rx >= 0 && ry >= 0 && rx < textW && ry < textH) {
      const charIdx = Math.floor(rx / (charW + charGap));
      const inCharX = rx - charIdx * (charW + charGap);
      if (inCharX < charW && charIdx < label.length) {
        const glyph = PIXEL_FONT[label[charIdx]];
        const gx = Math.floor(inCharX / scale);
        const gy = Math.floor(ry / scale);
        if (glyph && glyph[gy] && glyph[gy][gx] === '1') {
          return [255, 255, 255, 255];
        }
      }
    }
    return [220, 38, 38, 255]; // #DC2626
  });

  return nativeImage.createFromBuffer(buf);
}

const thumbarIconCache = {};
function getThumbarIcon(kind) {
  if (thumbarIconCache[kind]) return thumbarIconCache[kind];
  const size = 24;
  const buf = createPngBuffer(size, size, (x, y) => {
    const white = [245, 244, 240, 255];
    const bg = [30, 30, 28, 235];
    const border = [64, 64, 58, 255];
    // Rounded square tile
    const cx = Math.min(Math.max(x, 4), size - 5);
    const cy = Math.min(Math.max(y, 4), size - 5);
    const d = Math.hypot(x - cx, y - cy);
    if (d > 4.2) return [0, 0, 0, 0];
    if (d > 3.2) return border;

    if (kind === 'lock') {
      // Shackle arc
      const sd = Math.hypot(x - 11.5, y - 9.5);
      if (y <= 10 && sd >= 2.2 && sd <= 3.7) return white;
      if (y >= 9 && y <= 11 && ((x >= 8 && x <= 9) || (x >= 14 && x <= 15))) return white;
      // Lock body
      if (x >= 6 && x <= 17 && y >= 11 && y <= 18) {
        if (x >= 11 && x <= 12 && y >= 13 && y <= 16) return bg;
        return white;
      }
    } else if (kind === 'camera') {
      // Top bump
      if (x >= 9 && x <= 14 && y >= 6 && y <= 8) return white;
      // Camera body
      if (x >= 5 && x <= 18 && y >= 8 && y <= 17) {
        const ld = Math.hypot(x - 11.5, y - 12.5);
        if (ld <= 2.3) return white;
        if (ld <= 3.4) return bg;
        return white;
      }
    } else if (kind === 'open') {
      // Chat bubble icon
      const bd = Math.hypot((x - 11.5) * 0.9, (y - 11) * 1.1);
      if (bd <= 6.2) return white;
      if (x >= 7 && x <= 10 && y >= 15 && y <= 18 && y - x <= 11) return white;
    }
    return bg;
  });
  const img = nativeImage.createFromBuffer(buf);
  thumbarIconCache[kind] = img;
  return img;
}

function setupThumbarButtons() {
  if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return;
  const s = TRAY_STRINGS[getSavedLanguage()] || TRAY_STRINGS.en;
  try {
    mainWindow.setThumbarButtons([
      {
        tooltip: s.thumbarLock,
        icon: getThumbarIcon('lock'),
        click: () => {
          showAndFocusWindow();
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
            mainWindow.webContents.send('chatly:quick-lock');
          }
        },
      },
      {
        tooltip: s.thumbarCapture,
        icon: getThumbarIcon('camera'),
        click: () => {
          void triggerGlobalScreenshot();
        },
      },
      {
        tooltip: s.thumbarOpen,
        icon: getThumbarIcon('open'),
        click: () => showAndFocusWindow(),
      },
    ]);
  } catch {
    // ignore on platforms/states that don't support thumbnail toolbars
  }
}

function updateTaskbarProgress() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (updateDownloadRatio >= 0) {
    mainWindow.setProgressBar(Math.min(1, Math.max(0.02, updateDownloadRatio)));
    return;
  }
  let total = 0;
  let received = 0;
  let anyActive = false;
  let anyIndeterminate = false;
  for (const dl of activeDownloads.values()) {
    if (dl.state !== 'progressing') continue;
    anyActive = true;
    if (dl.totalBytes > 0) {
      total += dl.totalBytes;
      received += dl.receivedBytes;
    } else {
      anyIndeterminate = true;
    }
  }
  if (!anyActive) {
    mainWindow.setProgressBar(-1);
  } else if (total > 0) {
    mainWindow.setProgressBar(Math.min(1, Math.max(0.02, received / total)));
  } else if (anyIndeterminate) {
    mainWindow.setProgressBar(2); // indeterminate mode on Windows
  }
}

// ---------------------------------------------------------------------------
// Do Not Disturb (DND) mode persisted in userSettings
// ---------------------------------------------------------------------------
function getRawDndUntil() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  const val = Number(settings.dndUntil || 0);
  if (val === -1) return -1;
  if (Number.isFinite(val) && val > Date.now()) return val;
  return 0;
}

function isDndActive() {
  return getRawDndUntil() !== 0;
}

function getDndState() {
  const until = getRawDndUntil();
  return {
    active: until !== 0,
    until, // 0 = off, -1 = forever, >0 = epoch ms
    mode: until === -1 ? 'forever' : until > 0 ? 'timed' : 'off',
  };
}

function scheduleDndExpiry(until) {
  if (dndExpiryTimer) {
    clearTimeout(dndExpiryTimer);
    dndExpiryTimer = null;
  }
  if (until > Date.now()) {
    const delay = Math.min(until - Date.now() + 250, 2_147_483_000);
    dndExpiryTimer = setTimeout(() => {
      dndExpiryTimer = null;
      if (!isDndActive()) {
        const current = readJsonFile(getUserSettingsPath(), {});
        writeJsonFile(getUserSettingsPath(), { ...current, dndUntil: 0 });
        updateTrayMenu();
        updateUnreadIndicator(unreadCount);
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send('chatly:dnd-changed', getDndState());
        }
      }
    }, delay);
  }
}

function setDndMode(mode) {
  let until = 0;
  if (mode === '1h') until = Date.now() + 60 * 60 * 1000;
  else if (mode === '8h') until = Date.now() + 8 * 60 * 60 * 1000;
  else if (mode === 'forever') until = -1;
  else until = 0;

  const current = readJsonFile(getUserSettingsPath(), {});
  writeJsonFile(getUserSettingsPath(), { ...current, dndUntil: until });
  scheduleDndExpiry(until);
  updateTrayMenu();
  updateJumpList();
  updateUnreadIndicator(unreadCount);
  const state = getDndState();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('chatly:dnd-changed', state);
  }
  return state;
}

// ---------------------------------------------------------------------------
// Spellcheck language selector ('both' | 'vi' | 'en' | 'off')
// ---------------------------------------------------------------------------
function normalizeSpellcheckMode(mode) {
  if (mode === 'vi' || mode === 'en' || mode === 'off' || mode === 'both') return mode;
  return 'both';
}

function getSavedSpellcheckMode() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  return normalizeSpellcheckMode(settings.spellcheckMode);
}

function applySpellcheckMode(mode, persist = true) {
  const next = normalizeSpellcheckMode(mode);
  if (persist) {
    const current = readJsonFile(getUserSettingsPath(), {});
    writeJsonFile(getUserSettingsPath(), { ...current, spellcheckMode: next });
  }
  const langs =
    next === 'vi'
      ? ['vi']
      : next === 'en'
        ? ['en-US']
        : next === 'both'
          ? ['vi', 'en-US']
          : [];
  try {
    const ses = session.defaultSession;
    ses.setSpellCheckerEnabled(langs.length > 0);
    if (langs.length > 0) {
      ses.setSpellCheckerLanguages(langs);
    }
  } catch {
    // ignore unsupported dictionary locale errors
  }
  return next;
}

// ---------------------------------------------------------------------------
// Start Minimized to Tray
// ---------------------------------------------------------------------------
function getSavedStartMinimized() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  return Boolean(settings.startMinimized);
}

function setSavedStartMinimized(enabled) {
  const next = Boolean(enabled);
  const current = readJsonFile(getUserSettingsPath(), {});
  writeJsonFile(getUserSettingsPath(), { ...current, startMinimized: next });
  // Keep login item args in sync if auto-start is already enabled
  if (getAutoStartEnabled()) {
    setAutoStartEnabled(true);
  }
  return next;
}

function shouldLaunchHidden() {
  if (process.argv.includes('--hidden')) return true;
  if (!getSavedStartMinimized()) return false;
  try {
    const login = app.getLoginItemSettings();
    return Boolean(login && login.wasOpenedAtLogin);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Configurable Global Shortcuts
// ---------------------------------------------------------------------------
const DEFAULT_GLOBAL_SHORTCUTS = {
  toggleEnabled: false,
  toggleAccel: 'CommandOrControl+Shift+C',
  captureEnabled: true,
  captureAccel: 'CommandOrControl+Alt+A',
};

const ALLOWED_TOGGLE_ACCELS = [
  'CommandOrControl+Shift+C',
  'CommandOrControl+Shift+Space',
  'CommandOrControl+Alt+C',
  'Alt+Shift+C',
];

const ALLOWED_CAPTURE_ACCELS = [
  'CommandOrControl+Alt+A',
  'CommandOrControl+Shift+X',
  'CommandOrControl+Shift+S',
  'Alt+Shift+A',
];

function normalizeGlobalShortcuts(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const toggleAccel = ALLOWED_TOGGLE_ACCELS.includes(src.toggleAccel)
    ? src.toggleAccel
    : DEFAULT_GLOBAL_SHORTCUTS.toggleAccel;
  const captureAccel = ALLOWED_CAPTURE_ACCELS.includes(src.captureAccel)
    ? src.captureAccel
    : DEFAULT_GLOBAL_SHORTCUTS.captureAccel;
  return {
    toggleEnabled: Boolean(src.toggleEnabled),
    toggleAccel,
    captureEnabled: src.captureEnabled !== undefined ? Boolean(src.captureEnabled) : true,
    captureAccel,
  };
}

function getSavedGlobalShortcuts() {
  const settings = readJsonFile(getUserSettingsPath(), {});
  return normalizeGlobalShortcuts(settings.globalShortcuts);
}

function toggleMainWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    showAndFocusWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused() && !mainWindow.isMinimized()) {
    mainWindow.hide();
  } else {
    showAndFocusWindow();
  }
}

function applyGlobalShortcuts(nextConfig, persist = true) {
  const config = normalizeGlobalShortcuts(nextConfig);
  if (persist) {
    const current = readJsonFile(getUserSettingsPath(), {});
    writeJsonFile(getUserSettingsPath(), { ...current, globalShortcuts: config });
  }
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore
  }
  let toggleRegistered = true;
  let captureRegistered = true;
  if (config.toggleEnabled && config.toggleAccel) {
    try {
      toggleRegistered = Boolean(
        globalShortcut.register(config.toggleAccel, () => {
          toggleMainWindowVisibility();
        })
      );
    } catch {
      toggleRegistered = false;
    }
  }
  if (config.captureEnabled && config.captureAccel) {
    try {
      captureRegistered = Boolean(
        globalShortcut.register(config.captureAccel, () => {
          void triggerGlobalScreenshot();
        })
      );
    } catch {
      captureRegistered = false;
    }
  }
  return {
    ok: toggleRegistered && captureRegistered,
    toggleRegistered,
    captureRegistered,
    config,
  };
}

// ---------------------------------------------------------------------------
// Desktop Cache Inspection & Cleanup (preserves login/cookies/localStorage)
// ---------------------------------------------------------------------------
async function getDesktopCacheSizeBytes() {
  try {
    const size = await session.defaultSession.getCacheSize();
    return Number.isFinite(size) && size >= 0 ? size : 0;
  } catch {
    return 0;
  }
}

async function clearDesktopCache() {
  try {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearStorageData({
      storages: ['cachestorage', 'shadercache'],
    });
  } catch {
    // ignore partial cache clear errors
  }
  return getDesktopCacheSizeBytes();
}

// ---------------------------------------------------------------------------
// Zalo-style Persistent Local Media Vault (userData/media-cache)
// Stores sent & viewed chat attachments on disk so they remain available even
// after the 10 GB server deletes expired files via B2 lifecycle rules.
// ---------------------------------------------------------------------------
const MAX_LOCAL_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB safety cap per cached file

function getLocalMediaDir() {
  const dir = path.join(app.getPath('userData'), 'media-cache');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore mkdir errors
  }
  return dir;
}

function getLocalMediaHash(rawKey) {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (
    !trimmed.startsWith('/api/storage/file/') &&
    !trimmed.startsWith('fsfile://') &&
    !trimmed.startsWith('https://') &&
    !trimmed.startsWith('http://')
  ) {
    return null;
  }
  return crypto.createHash('sha256').update(trimmed).digest('hex');
}

function saveLocalMediaFile(rawKey, rawBytes, mimeType) {
  const hash = getLocalMediaHash(rawKey);
  if (!hash) return false;
  if (!rawBytes) return false;
  let buf;
  if (Buffer.isBuffer(rawBytes)) {
    buf = rawBytes;
  } else if (rawBytes instanceof Uint8Array || rawBytes instanceof ArrayBuffer) {
    buf = Buffer.from(rawBytes);
  } else if (ArrayBuffer.isView(rawBytes)) {
    buf = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  } else {
    return false;
  }
  if (buf.length <= 0 || buf.length > MAX_LOCAL_MEDIA_BYTES) return false;

  const dir = getLocalMediaDir();
  const dataPath = path.join(dir, `${hash}.bin`);
  const metaPath = path.join(dir, `${hash}.json`);
  const cleanMime =
    typeof mimeType === 'string' && mimeType.trim()
      ? mimeType.split(';')[0].trim().slice(0, 120)
      : 'application/octet-stream';
  try {
    fs.writeFileSync(dataPath, buf);
    fs.writeFileSync(
      metaPath,
      JSON.stringify({ mimeType: cleanMime, size: buf.length, savedAt: Date.now() }),
      'utf8'
    );
    return true;
  } catch {
    return false;
  }
}

function getLocalMediaFile(rawKey) {
  const hash = getLocalMediaHash(rawKey);
  if (!hash) return null;
  const dir = getLocalMediaDir();
  const dataPath = path.join(dir, `${hash}.bin`);
  const metaPath = path.join(dir, `${hash}.json`);
  try {
    if (!fs.existsSync(dataPath)) return null;
    const bytes = fs.readFileSync(dataPath);
    if (!bytes || bytes.length === 0) return null;
    let mimeType = 'application/octet-stream';
    if (fs.existsSync(metaPath)) {
      const meta = readJsonFile(metaPath, null);
      if (meta && typeof meta.mimeType === 'string' && meta.mimeType.trim()) {
        mimeType = meta.mimeType;
      }
    }
    return {
      bytes: new Uint8Array(bytes),
      mimeType,
      size: bytes.length,
    };
  } catch {
    return null;
  }
}

function getLocalMediaStats() {
  const dir = getLocalMediaDir();
  let bytes = 0;
  let count = 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.bin')) continue;
      try {
        const st = fs.statSync(path.join(dir, entry.name));
        bytes += st.size;
        count += 1;
      } catch {
        // ignore unreadable entry
      }
    }
  } catch {
    // ignore missing dir
  }
  return { bytes, count, dir };
}

function clearLocalMediaFiles() {
  const dir = getLocalMediaDir();
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.endsWith('.bin') || entry.name.endsWith('.json')) {
        try {
          fs.unlinkSync(path.join(dir, entry.name));
        } catch {
          // ignore locked files
        }
      }
    }
  } catch {
    // ignore
  }
  return getLocalMediaStats();
}

// ---------------------------------------------------------------------------
// Zalo-style Persistent Local Message Vault (userData/chat-vault/<uidHash>/)
// Stores chat history as real JSON files per conversation on disk so messages
// stay permanently on this PC even after the server cleans up old relay copies.
// ---------------------------------------------------------------------------
function getSafeVaultHash(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return null;
  return crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 40);
}

function getLocalMsgUserDir(uid) {
  const uidHash = getSafeVaultHash(uid);
  if (!uidHash) return null;
  const dir = path.join(app.getPath('userData'), 'chat-vault', uidHash);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore mkdir errors
  }
  return dir;
}

function saveLocalMsgBatch(uid, messages) {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  const dir = getLocalMsgUserDir(uid);
  if (!dir) return false;

  const grouped = new Map();
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const convId = typeof msg.conversationId === 'string' ? msg.conversationId.trim() : '';
    const msgId = typeof msg.id === 'string' ? msg.id.trim() : '';
    if (!convId || !msgId) continue;
    if (!grouped.has(convId)) grouped.set(convId, []);
    grouped.get(convId).push(msg);
  }
  if (grouped.size === 0) return false;

  try {
    for (const [convId, items] of grouped.entries()) {
      const convHash = getSafeVaultHash(convId);
      if (!convHash) continue;
      const filePath = path.join(dir, `${convHash}.json`);
      const existing = readJsonFile(filePath, {
        version: 1,
        uid,
        conversationId: convId,
        messages: {},
      });
      const map =
        existing && existing.messages && typeof existing.messages === 'object'
          ? existing.messages
          : {};
      for (const item of items) {
        map[item.id] = item;
      }
      writeJsonFile(filePath, {
        version: 1,
        uid,
        conversationId: convId,
        updatedAt: Date.now(),
        messages: map,
      });
    }
    return true;
  } catch {
    return false;
  }
}

function loadLocalMsgConv(uid, conversationId) {
  const dir = getLocalMsgUserDir(uid);
  const convHash = getSafeVaultHash(conversationId);
  if (!dir || !convHash) return [];
  const filePath = path.join(dir, `${convHash}.json`);
  try {
    if (!fs.existsSync(filePath)) return [];
    const data = readJsonFile(filePath, null);
    if (!data || !data.messages || typeof data.messages !== 'object') return [];
    const list = Object.values(data.messages).filter(
      (m) => m && typeof m === 'object' && typeof m.id === 'string'
    );
    list.sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0));
    return list;
  } catch {
    return [];
  }
}

function loadLocalMsgAll(uid) {
  const dir = getLocalMsgUserDir(uid);
  if (!dir) return [];
  const all = [];
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const data = readJsonFile(path.join(dir, entry.name), null);
      if (!data || !data.messages || typeof data.messages !== 'object') continue;
      for (const msg of Object.values(data.messages)) {
        if (msg && typeof msg === 'object' && typeof msg.id === 'string') {
          all.push(msg);
        }
      }
    }
    all.sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0));
  } catch {
    // ignore read errors
  }
  return all;
}

function getLocalMsgStats(uid) {
  const dir = getLocalMsgUserDir(uid);
  if (!dir) return { count: 0, convCount: 0, bytes: 0, dir: '' };
  let count = 0;
  let convCount = 0;
  let bytes = 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const fullPath = path.join(dir, entry.name);
      try {
        const st = fs.statSync(fullPath);
        bytes += st.size;
        const data = readJsonFile(fullPath, null);
        if (data && data.messages && typeof data.messages === 'object') {
          const n = Object.keys(data.messages).length;
          if (n > 0) {
            count += n;
            convCount += 1;
          }
        }
      } catch {
        // ignore unreadable file
      }
    }
  } catch {
    // ignore missing dir
  }
  return { count, convCount, bytes, dir };
}

function clearLocalMsgVault(uid) {
  const dir = getLocalMsgUserDir(uid);
  if (!dir) return { count: 0, convCount: 0, bytes: 0, dir: '' };
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        fs.unlinkSync(path.join(dir, entry.name));
      } catch {
        // ignore locked files
      }
    }
  } catch {
    // ignore
  }
  return getLocalMsgStats(uid);
}

// ---------------------------------------------------------------------------
// Native Desktop Download Manager
// ---------------------------------------------------------------------------
function getDefaultDownloadDir() {
  try {
    return app.getPath('downloads');
  } catch {
    return app.getPath('temp');
  }
}

function getSavedDownloadDirInfo() {
  const defaultDir = getDefaultDownloadDir();
  const settings = readJsonFile(getUserSettingsPath(), {});
  const custom = typeof settings.downloadDir === 'string' ? settings.downloadDir.trim() : '';
  if (custom && fs.existsSync(custom)) {
    return { dir: custom, defaultDir, isCustom: path.resolve(custom) !== path.resolve(defaultDir) };
  }
  return { dir: defaultDir, defaultDir, isCustom: false };
}

function getUniqueSavePath(dir, rawName) {
  const sanitized = String(rawName || 'download')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 180) || 'download';
  const ext = path.extname(sanitized);
  const base = path.basename(sanitized, ext) || 'file';
  let candidate = path.join(dir, sanitized);
  let i = 1;
  while (fs.existsSync(candidate) && i < 1000) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}

function emitDownloadEvent(record) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  try {
    mainWindow.webContents.send('chatly:download-event', {
      id: record.id,
      filename: record.filename,
      savePath: record.savePath,
      receivedBytes: record.receivedBytes,
      totalBytes: record.totalBytes,
      state: record.state,
    });
  } catch {
    // ignore closed window
  }
}

function setupDownloadManager() {
  session.defaultSession.on('will-download', (_event, item) => {
    downloadCounter += 1;
    const id = `dl_${Date.now()}_${downloadCounter}`;
    const { dir } = getSavedDownloadDirInfo();
    const rawName = item.getFilename() || 'download';
    const savePath = getUniqueSavePath(dir, rawName);
    const filename = path.basename(savePath);

    try {
      item.setSavePath(savePath);
    } catch {
      // fall back to Electron default save handling if target dir isn't writable
    }

    const record = {
      id,
      item,
      filename,
      savePath: item.getSavePath() || savePath,
      receivedBytes: 0,
      totalBytes: item.getTotalBytes() || 0,
      state: 'progressing',
    };
    activeDownloads.set(id, record);
    emitDownloadEvent(record);
    updateTaskbarProgress();

    let lastEmitAt = 0;
    item.on('updated', (_ev, state) => {
      record.receivedBytes = item.getReceivedBytes() || 0;
      record.totalBytes = item.getTotalBytes() || 0;
      record.savePath = item.getSavePath() || record.savePath;
      record.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      updateTaskbarProgress();
      const now = Date.now();
      if (now - lastEmitAt >= 120) {
        lastEmitAt = now;
        emitDownloadEvent(record);
      }
    });

    item.once('done', (_ev, state) => {
      record.receivedBytes = item.getReceivedBytes() || record.receivedBytes;
      record.totalBytes = item.getTotalBytes() || record.totalBytes || record.receivedBytes;
      record.savePath = item.getSavePath() || record.savePath;
      record.state =
        state === 'completed'
          ? 'completed'
          : state === 'cancelled'
            ? 'cancelled'
            : 'interrupted';
      emitDownloadEvent(record);
      activeDownloads.delete(id);
      updateTaskbarProgress();
    });
  });
}

function applyZoomFactor(factor) {
  const next = clampZoomFactor(factor);
  const current = readJsonFile(getUserSettingsPath(), {});
  writeJsonFile(getUserSettingsPath(), { ...current, zoomFactor: next });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(next);
  }
  return next;
}

function loadWindowState() {
  const defaults = { width: 1280, height: 820, isMaximized: false };
  const state = readJsonFile(getWindowStatePath(), defaults);
  return {
    width: Number.isFinite(state.width) && state.width >= 800 ? state.width : defaults.width,
    height: Number.isFinite(state.height) && state.height >= 560 ? state.height : defaults.height,
    x: Number.isFinite(state.x) ? state.x : undefined,
    y: Number.isFinite(state.y) ? state.y : undefined,
    isMaximized: Boolean(state.isMaximized),
  };
}

function persistWindowState(win) {
  if (!win || win.isDestroyed() || win.isFullScreen()) return;
  const isMaximized = win.isMaximized();
  const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
  writeJsonFile(getWindowStatePath(), { ...bounds, isMaximized });
}

function toggleFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
}

function getAutoStartEnabled() {
  try {
    return Boolean(app.getLoginItemSettings().openAtLogin);
  } catch {
    return false;
  }
}

function setAutoStartEnabled(enabled) {
  try {
    const startHidden = getSavedStartMinimized();
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: Boolean(enabled) && startHidden ? ['--hidden'] : [],
    });
  } catch {
    // unsupported on some Linux desktop environments
  }
  return getAutoStartEnabled();
}

function loadLocalPage(fileName, query) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const filePath = path.join(__dirname, fileName);
  mainWindow.loadFile(filePath, query ? { query } : undefined);
}

function loadTargetApp() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const appUrl = getConfiguredAppUrl();
  mainWindow.loadURL(appUrl).catch(() => {
    loadLocalPage('offline.html', { url: appUrl, lang: getSavedLanguage() });
  });
}

function showAndFocusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  if (process.platform === 'win32') {
    mainWindow.setAlwaysOnTop(true);
    mainWindow.focus();
    mainWindow.moveTop();
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const pinned = getSavedAlwaysOnTop();
        mainWindow.setAlwaysOnTop(pinned, pinned ? 'floating' : 'normal');
      }
    }, 150);
  } else {
    mainWindow.focus();
  }
  mainWindow.flashFrame(false);
}

function updateUnreadIndicator(count) {
  unreadCount = Math.max(0, Math.floor(Number(count) || 0));
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setBadge(unreadCount > 0 ? String(unreadCount) : '');
  }
  if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (unreadCount > 0) {
        const badge = createUnreadBadgeImage(unreadCount);
        mainWindow.setOverlayIcon(badge, `${unreadCount} unread`);
      } else {
        mainWindow.setOverlayIcon(null, '');
      }
    } catch {
      // ignore overlay errors
    }
  }
  if (tray) {
    const s = TRAY_STRINGS[getSavedLanguage()] || TRAY_STRINGS.en;
    const baseTip = unreadCount > 0 ? s.unreadTooltip(unreadCount) : APP_TITLE;
    tray.setToolTip(isDndActive() ? `${baseTip} · ${s.dndBadge}` : baseTip);
  }
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    unreadCount > 0 &&
    !mainWindow.isFocused() &&
    !isDndActive()
  ) {
    mainWindow.flashFrame(true);
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const lang = getSavedLanguage();
  const s = TRAY_STRINGS[lang] || TRAY_STRINGS.en;
  const dndState = getDndState();
  const menu = Menu.buildFromTemplate([
    {
      label: s.open,
      click: () => showAndFocusWindow(),
    },
    {
      label: s.reload,
      click: () => {
        showAndFocusWindow();
        loadTargetApp();
      },
    },
    {
      label: s.zoomIn,
      click: () => {
        const cur = mainWindow && !mainWindow.isDestroyed()
          ? mainWindow.webContents.getZoomFactor()
          : getSavedZoomFactor();
        applyZoomFactor(cur + ZOOM_STEP);
      },
    },
    {
      label: s.zoomOut,
      click: () => {
        const cur = mainWindow && !mainWindow.isDestroyed()
          ? mainWindow.webContents.getZoomFactor()
          : getSavedZoomFactor();
        applyZoomFactor(cur - ZOOM_STEP);
      },
    },
    {
      label: s.zoomReset,
      click: () => applyZoomFactor(1.0),
    },
    {
      label: s.fullscreen,
      click: () => {
        showAndFocusWindow();
        toggleFullscreen();
      },
    },
    {
      label: s.screenshot,
      click: () => {
        void triggerGlobalScreenshot();
      },
    },
    {
      label: s.lockNow,
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send('chatly:quick-lock');
        }
      },
    },
    { type: 'separator' },
    {
      label: s.dnd,
      submenu: [
        {
          label: s.dndOff,
          type: 'radio',
          checked: !dndState.active,
          click: () => setDndMode('off'),
        },
        {
          label: s.dnd1h,
          type: 'radio',
          checked: dndState.mode === 'timed' && dndState.until - Date.now() <= 2 * 60 * 60 * 1000,
          click: () => setDndMode('1h'),
        },
        {
          label: s.dnd8h,
          type: 'radio',
          checked: dndState.mode === 'timed' && dndState.until - Date.now() > 2 * 60 * 60 * 1000,
          click: () => setDndMode('8h'),
        },
        {
          label: s.dndForever,
          type: 'radio',
          checked: dndState.mode === 'forever',
          click: () => setDndMode('forever'),
        },
      ],
    },
    {
      label: s.language,
      submenu: [
        {
          label: s.english,
          type: 'radio',
          checked: lang === 'en',
          click: () => applyLanguage('en', true),
        },
        {
          label: s.vietnamese,
          type: 'radio',
          checked: lang === 'vi',
          click: () => applyLanguage('vi', true),
        },
      ],
    },
    { type: 'separator' },
    {
      label: s.quit,
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function findIconFile(fileName, devFallbackPath) {
  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'icons', fileName));
  }
  candidates.push(devFallbackPath);
  if (devFallbackPath.includes('app.asar') && !devFallbackPath.includes('app.asar.unpacked')) {
    candidates.push(devFallbackPath.replace('app.asar', 'app.asar.unpacked'));
  }
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getWindowIcon() {
  if (process.platform === 'win32') {
    const icoPath = findIconFile('icon.ico', APP_ICON_ICO_PATH);
    if (icoPath) {
      return icoPath;
    }
  }
  const pngPath = findIconFile('icon.png', APP_ICON_PATH);
  if (pngPath) {
    const png = nativeImage.createFromPath(pngPath);
    if (!png.isEmpty()) return png;
  }
  return undefined;
}

function createTray() {
  if (tray) return;
  let icon = nativeImage.createEmpty();
  const candidates =
    process.platform === 'win32'
      ? [
          findIconFile('tray.png', TRAY_ICON_PATH),
          findIconFile('icon.ico', APP_ICON_ICO_PATH),
          findIconFile('icon.png', APP_ICON_PATH),
        ]
      : [
          findIconFile('tray.png', TRAY_ICON_PATH),
          findIconFile('icon.png', APP_ICON_PATH),
        ];
  for (const file of candidates) {
    if (!file) continue;
    const loaded = nativeImage.createFromPath(file);
    if (!loaded.isEmpty()) {
      icon = loaded;
      break;
    }
  }

  tray = new Tray(icon);
  tray.setToolTip(APP_TITLE);
  tray.on('click', () => showAndFocusWindow());
  tray.on('double-click', () => showAndFocusWindow());
  updateTrayMenu();
}

function buildJumpListArgs(task) {
  const arg = `--task=${task}`;
  if (process.defaultApp && app.getAppPath()) {
    return `"${app.getAppPath()}" ${arg}`;
  }
  return arg;
}

function parseTaskFromArgv(argv) {
  if (!Array.isArray(argv)) return '';
  for (const raw of argv) {
    const str = String(raw || '').trim();
    if (str.startsWith('--task=')) {
      const task = str.slice('--task='.length).trim().toLowerCase();
      if (['saved', 'new-chat', 'lock', 'toggle-dnd'].includes(task)) {
        return task;
      }
    }
  }
  return '';
}

function updateJumpList() {
  if (process.platform !== 'win32' || typeof app.setUserTasks !== 'function') return;
  try {
    const lang = getSavedLanguage();
    const s = TRAY_STRINGS[lang] || TRAY_STRINGS.en;
    const dndActive = isDndActive();
    const iconPath = findIconFile('icon.ico', APP_ICON_ICO_PATH) || process.execPath;
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: buildJumpListArgs('saved'),
        iconPath,
        iconIndex: 0,
        title: s.jumpDocs,
        description: s.jumpDocsDesc,
      },
      {
        program: process.execPath,
        arguments: buildJumpListArgs('new-chat'),
        iconPath,
        iconIndex: 0,
        title: s.jumpNewChat,
        description: s.jumpNewChatDesc,
      },
      {
        program: process.execPath,
        arguments: buildJumpListArgs('lock'),
        iconPath,
        iconIndex: 0,
        title: s.jumpLock,
        description: s.jumpLockDesc,
      },
      {
        program: process.execPath,
        arguments: buildJumpListArgs('toggle-dnd'),
        iconPath,
        iconIndex: 0,
        title: dndActive ? s.jumpDndOff : s.jumpDndOn,
        description: s.jumpDndDesc,
      },
    ]);
  } catch {
    // ignore Windows Jump List registration errors
  }
}

function executeTaskAction(task) {
  if (!task) return;
  if (task === 'toggle-dnd') {
    setDndMode(isDndActive() ? 'off' : '1h');
    showAndFocusWindow();
    return;
  }
  showAndFocusWindow();
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    pendingTaskAction = task;
    return;
  }
  if (mainWindow.webContents.isLoading()) {
    pendingTaskAction = task;
    return;
  }
  if (task === 'lock') {
    mainWindow.webContents.send('chatly:quick-lock');
    return;
  }
  mainWindow.webContents.send('chatly:task-action', task);
}

function setupPermissions() {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestUrl = details?.requestingUrl || webContents?.getURL() || '';
    const allowed =
      ALLOWED_PERMISSION_SET.has(permission) ||
      permission === 'media' ||
      permission === 'camera' ||
      permission === 'microphone';
    if (allowed && (isTrustedAppOrigin(requestUrl) || isTrustedAppOrigin(webContents?.getURL()))) {
      callback(true);
      return;
    }
    callback(false);
  });

  defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const allowed =
      ALLOWED_PERMISSION_SET.has(permission) ||
      permission === 'media' ||
      permission === 'camera' ||
      permission === 'microphone';
    if (
      allowed &&
      (isTrustedAppOrigin(requestingOrigin) || isTrustedAppOrigin(webContents?.getURL()))
    ) {
      return true;
    }
    return false;
  });

  if (typeof defaultSession.setDevicePermissionHandler === 'function') {
    defaultSession.setDevicePermissionHandler((details) =>
      isTrustedAppOrigin(details?.origin || '')
    );
  }

  if (typeof defaultSession.setDisplayMediaRequestHandler === 'function') {
    defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      const requestUrl = request?.frame?.url || '';
      if (
        requestUrl &&
        !isTrustedAppOrigin(requestUrl) &&
        !requestUrl.startsWith('http://localhost') &&
        !requestUrl.startsWith('http://127.0.0.1')
      ) {
        callback({});
        return;
      }
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
          thumbnailSize: { width: 320, height: 180 },
        });
        if (sources && sources.length > 0) {
          let chosen = null;
          if (pendingDisplaySource && pendingDisplaySource.expiresAt > Date.now()) {
            chosen = sources.find((s) => s.id === pendingDisplaySource.id) || null;
          }
          pendingDisplaySource = null;
          callback({ video: chosen || sources[0] });
          return;
        }
      } catch {
        // Fall through to deny cleanly
      }
      pendingDisplaySource = null;
      callback({});
    });
  }
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendAuthResponse(res, statusCode, { ok, title, message }) {
  const accent = ok ? '#2563EB' : '#DC2626';
  const badge = ok ? '✓' : '!';
  const actionHtml = ok
    ? `<a class="btn" href="${PROTOCOL_SCHEME}://open">Return to EChatly</a>`
    : '';
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — EChatly</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#ECECE8;color:#141413;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
    .card{width:100%;max-width:420px;background:#fff;border:1px solid #DFDFDA;border-radius:20px;padding:32px 28px;text-align:center;box-shadow:0 8px 30px rgba(20,20,19,.06)}
    .icon{width:52px;height:52px;border-radius:16px;margin:0 auto 18px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:#fff;background:${accent}}
    h1{margin:0 0 8px;font-size:22px;letter-spacing:-.02em}
    p{margin:0 0 22px;font-size:14px;line-height:1.55;color:#575652}
    .btn{display:inline-block;padding:10px 20px;border-radius:12px;background:#2563EB;color:#fff;text-decoration:none;font-size:14px;font-weight:600}
    .hint{margin:14px 0 0;font-size:12px;color:#85847E}
    @media (prefers-color-scheme:dark){
      body{background:#090908;color:#F5F4F0}
      .card{background:#141413;border-color:#242421}
      p{color:#B4B3AC}
      .hint{color:#7F7E77}
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${badge}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    ${actionHtml}
    <div class="hint">You can safely close this browser tab.</div>
  </div>
</body>
</html>`;

  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
  res.end(html);
}

function cleanupAuthSession() {
  if (!activeAuthSession) return;
  const sessionToClose = activeAuthSession;
  activeAuthSession = null;
  if (sessionToClose.timer) {
    clearTimeout(sessionToClose.timer);
  }
  try {
    sessionToClose.server.close();
  } catch {
    // ignore close errors
  }
}

function emitGoogleAuthError(message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('chatly:google-auth-error', { message });
  }
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function startExternalGoogleAuth() {
  const appUrl = getConfiguredAppUrl();
  if (!appUrl) {
    throw new Error('EChatly server URL is not configured yet.');
  }
  const expectedOrigin = new URL(appUrl).origin;

  cleanupAuthSession();

  const state = crypto.randomBytes(24).toString('hex');

  const port = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (req.method !== 'POST' || reqPath !== '/auth/callback') {
        sendAuthResponse(res, 404, {
          ok: false,
          title: 'Invalid request',
          message: 'This sign-in callback endpoint only accepts EChatly sign-in responses.',
        });
        return;
      }

      const originHeader = req.headers.origin;
      // Browsers send Origin: "null" on cross-scheme HTTPS -> http://127.0.0.1 form POSTs.
      // Reject any other mismatched non-null origin; CSRF state (timingSafeEqual) remains mandatory.
      const isAllowedOrigin =
        !originHeader || originHeader === 'null' || originHeader === expectedOrigin;
      if (!isAllowedOrigin) {
        sendAuthResponse(res, 403, {
          ok: false,
          title: 'Sign-in blocked',
          message: 'The sign-in response came from an unexpected website origin.',
        });
        return;
      }

      const chunks = [];
      let totalBytes = 0;
      let aborted = false;

      req.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_AUTH_BODY_BYTES) {
          aborted = true;
          sendAuthResponse(res, 413, {
            ok: false,
            title: 'Response too large',
            message: 'Sign-in payload exceeded the allowed size.',
          });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (aborted) return;
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const params = new URLSearchParams(rawBody);
        const incomingState = params.get('state') || '';

        if (!timingSafeHexEqual(incomingState, state)) {
          sendAuthResponse(res, 403, {
            ok: false,
            title: 'Verification failed',
            message: 'This sign-in session expired or did not match. Please try again from EChatly.',
          });
          return;
        }

        const authError = (params.get('error') || '').trim();
        const idToken = (params.get('idToken') || '').trim();
        const accessToken = (params.get('accessToken') || '').trim();

        if (authError || (!idToken && !accessToken)) {
          sendAuthResponse(res, 400, {
            ok: false,
            title: 'Sign-in not completed',
            message: authError || 'Google did not return a sign-in credential.',
          });
          emitGoogleAuthError(authError || 'Google sign-in was cancelled or incomplete.');
          cleanupAuthSession();
          return;
        }

        sendAuthResponse(res, 200, {
          ok: true,
          title: 'Signed in to EChatly',
          message: 'Your Google account is connected. Returning you to the EChatly desktop app.',
        });

        showAndFocusWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('chatly:google-auth-result', {
            idToken: idToken || null,
            accessToken: accessToken || null,
          });
        }
        cleanupAuthSession();
      });

      req.on('error', () => {
        if (!aborted && !res.writableEnded) {
          sendAuthResponse(res, 400, {
            ok: false,
            title: 'Connection error',
            message: 'Could not read the sign-in response.',
          });
        }
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to start local sign-in listener.'));
        return;
      }

      const timer = setTimeout(() => {
        emitGoogleAuthError('Google sign-in timed out. Please try again.');
        cleanupAuthSession();
      }, OAUTH_LOOPBACK_TIMEOUT_MS);

      activeAuthSession = { server, timer, state, expectedOrigin };
      resolve(address.port);
    });
  });

  const authUrl = `${appUrl}/desktop-auth?port=${encodeURIComponent(
    String(port)
  )}&state=${encodeURIComponent(state)}`;
  await shell.openExternal(authUrl);
  return { started: true };
}

function registerCustomProtocol() {
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    } else {
      app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
    }
  } catch {
    // ignore registration errors in restricted environments
  }
}

function sendUpdateDownloadProgress(payload) {
  if (payload?.status === 'downloading') {
    updateDownloadRatio =
      typeof payload.percent === 'number' ? Math.max(0.02, Math.min(0.99, payload.percent / 100)) : 2;
  } else {
    updateDownloadRatio = -1;
  }
  updateTaskbarProgress();
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('chatly:update-download-progress', payload);
    } catch {
      // ignore closed window
    }
  }
}

function cancelActiveUpdateDownload() {
  if (!activeUpdateDownload) return false;
  const current = activeUpdateDownload;
  activeUpdateDownload = null;
  try {
    current.cancelled = true;
    current.req?.destroy();
  } catch {
    // ignore abort error
  }
  try {
    current.fileStream?.close();
  } catch {
    // ignore
  }
  try {
    if (current.tempPath && fs.existsSync(current.tempPath)) {
      fs.unlinkSync(current.tempPath);
    }
  } catch {
    // ignore cleanup error
  }
  sendUpdateDownloadProgress({ status: 'cancelled', percent: 0, receivedBytes: 0, totalBytes: 0 });
  return true;
}

function isAllowedUpdateUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function downloadUpdateInstaller(rawUrl) {
  if (!isAllowedUpdateUrl(rawUrl)) {
    return Promise.resolve({ ok: false, error: 'Download URL must use HTTPS.' });
  }

  const prevDownloaded = downloadedUpdatePath;
  cancelActiveUpdateDownload();
  downloadedUpdatePath = '';
  if (prevDownloaded && fs.existsSync(prevDownloaded)) {
    try {
      fs.unlinkSync(prevDownloaded);
    } catch {
      // ignore if previous installer is still running/locked
    }
  }

  const tempDir = app.getPath('temp');
  const destPath = path.join(tempDir, `Chatly-Setup-Update-${Date.now()}.exe`);

  const state = {
    cancelled: false,
    req: null,
    fileStream: null,
    tempPath: destPath,
  };
  activeUpdateDownload = state;

  return new Promise((resolve) => {
    let lastEmitAt = 0;

    const fail = (message) => {
      if (activeUpdateDownload === state) activeUpdateDownload = null;
      try {
        state.fileStream?.close();
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore
      }
      if (!state.cancelled) {
        sendUpdateDownloadProgress({
          status: 'error',
          percent: 0,
          receivedBytes: 0,
          totalBytes: 0,
          error: message,
        });
      }
      resolve({ ok: false, error: message });
    };

    const resolveGithubReleaseExeUrl = (releasePageUrl, cb) => {
      try {
        const parsedPage = new URL(releasePageUrl);
        if (parsedPage.hostname.toLowerCase() !== 'github.com') {
          cb('');
          return;
        }
        const parts = parsedPage.pathname.split('/').filter(Boolean);
        if (parts.length < 5 || parts[2] !== 'releases' || parts[3] !== 'tag') {
          cb('');
          return;
        }
        const owner = parts[0];
        const repo = parts[1];
        const tag = parts[4];
        const expandedUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(
          repo
        )}/releases/expanded_assets/${encodeURIComponent(tag)}`;
        const assetReq = https.get(
          expandedUrl,
          { headers: { 'User-Agent': `ChatlyDesktop/${app.getVersion()}` }, timeout: 10000 },
          (assetRes) => {
            if (assetRes.statusCode !== 200) {
              assetRes.resume();
              cb('');
              return;
            }
            let html = '';
            assetRes.on('data', (c) => {
              if (html.length < 256 * 1024) html += c.toString('utf8');
            });
            assetRes.on('end', () => {
              const m =
                html.match(
                  /href="(\/[^"]+\/releases\/download\/[^"]*build[^"]*_e?chatly_setup\.exe)"/i
                ) || html.match(/href="(\/[^"]+\/releases\/download\/[^"]+\.exe)"/i);
              cb(m?.[1] ? `https://github.com${m[1]}` : '');
            });
          }
        );
        assetReq.on('error', () => cb(''));
        assetReq.on('timeout', () => {
          assetReq.destroy();
          cb('');
        });
      } catch {
        cb('');
      }
    };

    const requestUrl = (targetUrl, redirectsLeft, triedGithubResolve = false) => {
      if (state.cancelled) {
        resolve({ ok: false, error: 'Cancelled' });
        return;
      }
      let parsed;
      try {
        parsed = new URL(targetUrl);
      } catch {
        fail('Invalid download URL.');
        return;
      }
      if (!isAllowedUpdateUrl(parsed.href)) {
        fail('Redirected URL is not HTTPS.');
        return;
      }

      const client = parsed.protocol === 'http:' ? http : https;
      const req = client.get(
        parsed.href,
        {
          headers: {
            'User-Agent': `ChatlyDesktop/${app.getVersion()}`,
            Accept: 'application/octet-stream, */*',
          },
          timeout: 30000,
        },
        (res) => {
          if (state.cancelled) {
            res.resume();
            return;
          }

          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            res.resume();
            if (redirectsLeft <= 0) {
              fail('Too many redirects while downloading update.');
              return;
            }
            const nextUrl = new URL(res.headers.location, parsed.href).href;
            requestUrl(nextUrl, redirectsLeft - 1, triedGithubResolve);
            return;
          }

          if (res.statusCode !== 200) {
            res.resume();
            fail(`Download failed (HTTP ${res.statusCode || 'error'}).`);
            return;
          }

          const contentType = String(res.headers['content-type'] || '').toLowerCase();
          if (contentType.includes('text/html')) {
            res.resume();
            if (!triedGithubResolve) {
              resolveGithubReleaseExeUrl(parsed.href, (exeUrl) => {
                if (exeUrl) {
                  requestUrl(exeUrl, redirectsLeft - 1, true);
                } else {
                  fail('The update link points to a web page instead of the .exe installer.');
                }
              });
              return;
            }
            fail('The update link points to a web page instead of the .exe installer.');
            return;
          }

          const totalBytes = Number(res.headers['content-length'] || 0) || 0;
          let receivedBytes = 0;
          const fileStream = fs.createWriteStream(destPath);
          state.fileStream = fileStream;

          sendUpdateDownloadProgress({
            status: 'downloading',
            percent: 0,
            receivedBytes: 0,
            totalBytes,
          });

          res.on('data', (chunk) => {
            if (state.cancelled) return;
            receivedBytes += chunk.length;
            const now = Date.now();
            if (now - lastEmitAt >= 120) {
              lastEmitAt = now;
              const percent =
                totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
              sendUpdateDownloadProgress({
                status: 'downloading',
                percent,
                receivedBytes,
                totalBytes,
              });
            }
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            fileStream.close(() => {
              if (state.cancelled) {
                try {
                  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
                } catch {
                  // ignore
                }
                resolve({ ok: false, error: 'Cancelled' });
                return;
              }
              try {
                const stat = fs.statSync(destPath);
                if (stat.size < 1024) {
                  fail('Downloaded installer file is incomplete.');
                  return;
                }
                // Verify Windows PE ("MZ") header so non-executable payloads are rejected
                if (process.platform === 'win32') {
                  const fd = fs.openSync(destPath, 'r');
                  const header = Buffer.alloc(2);
                  fs.readSync(fd, header, 0, 2, 0);
                  fs.closeSync(fd);
                  if (header[0] !== 0x4d || header[1] !== 0x5a) {
                    fail('Downloaded file is not a valid Windows .exe installer.');
                    return;
                  }
                }
                if (activeUpdateDownload === state) activeUpdateDownload = null;
                downloadedUpdatePath = destPath;
                sendUpdateDownloadProgress({
                  status: 'ready',
                  percent: 100,
                  receivedBytes: stat.size,
                  totalBytes: totalBytes || stat.size,
                  filePath: destPath,
                });
                resolve({ ok: true, filePath: destPath });
              } catch (err) {
                fail(err?.message || 'Failed to verify downloaded installer.');
              }
            });
          });

          fileStream.on('error', (err) => {
            fail(err?.message || 'Could not write installer to disk.');
          });

          res.on('error', (err) => {
            fail(err?.message || 'Connection interrupted while downloading.');
          });
        }
      );

      state.req = req;
      req.on('timeout', () => {
        req.destroy(new Error('Download timed out.'));
      });
      req.on('error', (err) => {
        if (!state.cancelled) {
          fail(err?.message || 'Network error while downloading update.');
        }
      });
    };

    requestUrl(rawUrl, 8);
  });
}

function launchSilentInstallerFallback(target, isWin) {
  const args = isWin ? ['--updated', '/S', '--force-run'] : [];
  try {
    const child = spawn(target, args, {
      cwd: path.dirname(target),
      detached: true,
      stdio: 'ignore',
      windowsHide: isWin,
    });
    child.unref();
  } catch {
    shell.openPath(target).catch(() => {});
  }
}

function appendUpdaterLauncherLog(message) {
  try {
    const logPath = path.join(app.getPath('temp'), 'chatly-updater.log');
    fs.appendFileSync(logPath, `${new Date().toISOString()} [main] ${message}\r\n`, 'utf8');
  } catch {
    // ignore log write errors
  }
}

function waitForStartedFlag(flagPath, child, timeoutMs) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (child) {
        child.removeListener('error', onError);
        child.removeListener('exit', onExit);
      }
      resolve(ok);
    };

    const onError = () => finish(false);
    const onExit = (code) => {
      if (code === 0 && fs.existsSync(flagPath)) {
        finish(true);
      } else {
        finish(false);
      }
    };

    if (child) {
      child.once('error', onError);
      child.once('exit', onExit);
    }

    const timer = setInterval(() => {
      if (fs.existsSync(flagPath)) {
        finish(true);
      } else if (Date.now() >= deadline) {
        finish(false);
      }
    }, 50);

    if (fs.existsSync(flagPath)) {
      finish(true);
    }
  });
}

async function launchDownloadedUpdateInstaller(options = {}) {
  const isWin = process.platform === 'win32';
  const tempRoot = path.resolve(app.getPath('temp'));
  const target = downloadedUpdatePath ? path.resolve(downloadedUpdatePath) : '';
  const targetInTemp = isWin
    ? target.toLowerCase().startsWith(tempRoot.toLowerCase())
    : target.startsWith(tempRoot);

  if (!target || !targetInTemp || !fs.existsSync(target)) {
    appendUpdaterLauncherLog(`Missing or invalid installer path: ${target || '(empty)'}`);
    return false;
  }

  let launchedWithUi = false;

  const quitForUpdate = () => {
    isQuitting = true;
    if (tray) {
      try {
        tray.destroy();
      } catch {
        // ignore tray cleanup errors
      }
      tray = null;
    }
    setTimeout(() => {
      app.quit();
    }, 150);
    setTimeout(() => {
      app.exit(0);
    }, 1200);
  };

  if (isWin) {
    try {
      const uiTempDir = path.join(tempRoot, 'chatly-update-ui');
      fs.mkdirSync(uiTempDir, { recursive: true });

      const startedFlagPath = path.join(uiTempDir, 'started.ok');
      try {
        if (fs.existsSync(startedFlagPath)) fs.unlinkSync(startedFlagPath);
      } catch {
        // ignore
      }

      const sourceIcon = findIconFile('icon.png', APP_ICON_PATH);
      let tempIconPath = '';
      if (sourceIcon && fs.existsSync(sourceIcon)) {
        tempIconPath = path.join(uiTempDir, 'icon.png');
        try {
          fs.copyFileSync(sourceIcon, tempIconPath);
        } catch {
          tempIconPath = '';
        }
      }

      const sourceWindowIcon = findIconFile('icon.ico', APP_ICON_ICO_PATH);
      let tempWindowIconPath = '';
      if (sourceWindowIcon && fs.existsSync(sourceWindowIcon)) {
        tempWindowIconPath = path.join(uiTempDir, 'app.ico');
        try {
          fs.copyFileSync(sourceWindowIcon, tempWindowIconPath);
        } catch {
          tempWindowIconPath = '';
        }
      }

      const rawLang =
        options?.language === 'vi' || options?.language === 'en'
          ? options.language
          : getSavedLanguage();
      const isVi = rawLang === 'vi';
      const isDark =
        options?.theme === 'dark'
          ? true
          : options?.theme === 'light'
            ? false
            : Boolean(nativeTheme?.shouldUseDarkColors);

      const cleanVer = (v) =>
        typeof v === 'string' ? v.trim().replace(/^v/i, '').slice(0, 32) : '';
      const curVer = cleanVer(options?.currentVersion || app.getVersion());
      const nextVer = cleanVer(options?.targetVersion);
      const subtitle =
        curVer && nextVer
          ? `v${curVer} → v${nextVer}`
          : nextVer
            ? `v${nextVer}`
            : '';

      const uiConfig = {
        installerPath: target,
        appExePath: process.execPath,
        oldPid: process.pid,
        iconPath: tempIconPath,
        windowIconPath: tempWindowIconPath,
        title: isVi ? 'Đang cập nhật EChatly' : 'Updating EChatly',
        subtitle,
        statusClosing: isVi ? 'Đang đóng ứng dụng...' : 'Closing EChatly...',
        statusInstalling: isVi ? 'Đang cài đặt phiên bản mới...' : 'Installing new version...',
        statusRelaunching: isVi ? 'Đang mở lại EChatly...' : 'Restarting EChatly...',
        statusError: isVi
          ? 'Không thể hoàn tất cập nhật.'
          : 'Update could not be completed.',
        footer: isVi
          ? 'Vui lòng đợi trong giây lát, ứng dụng sẽ tự mở lại.'
          : 'Please wait a moment. EChatly will reopen automatically.',
        retryText: isVi ? 'Thử lại' : 'Retry',
        closeText: isVi ? 'Đóng' : 'Close',
        isDark,
      };

      const configPath = path.join(uiTempDir, 'config.json');
      fs.writeFileSync(configPath, JSON.stringify(uiConfig), 'utf8');

      // 1. Primary path: standalone native Win32 GUI updater (ChatlyUpdater.exe)
      const resourceExePath = process.resourcesPath
        ? path.join(process.resourcesPath, 'ChatlyUpdater.exe')
        : '';
      const devExePath = path.join(__dirname, 'updater-bin', 'ChatlyUpdater.exe');
      const nativeSourceExe =
        resourceExePath && fs.existsSync(resourceExePath)
          ? resourceExePath
          : fs.existsSync(devExePath)
            ? devExePath
            : '';

      if (nativeSourceExe) {
        try {
          const tempUpdaterExe = path.join(uiTempDir, `ChatlyUpdater-${Date.now()}.exe`);
          fs.copyFileSync(nativeSourceExe, tempUpdaterExe);
          appendUpdaterLauncherLog(`Launching native updater: ${tempUpdaterExe}`);
          const nativeChild = spawn(tempUpdaterExe, ['--config', configPath], {
            cwd: uiTempDir,
            detached: true,
            stdio: 'ignore',
            windowsHide: false,
          });
          const ok = await waitForStartedFlag(startedFlagPath, nativeChild, 6000);
          if (ok) {
            nativeChild.unref();
            appendUpdaterLauncherLog('Native updater confirmed started.ok');
            launchedWithUi = true;
          } else {
            appendUpdaterLauncherLog('Native updater did not write started.ok in time');
            try {
              nativeChild.kill();
            } catch {
              // ignore cleanup errors
            }
          }
        } catch (err) {
          appendUpdaterLauncherLog(`Native updater launch error: ${err?.message || err}`);
        }
      }

      // 2. Secondary fallback: PowerShell WPF window
      if (!launchedWithUi) {
        const resourceScriptPath = process.resourcesPath
          ? path.join(process.resourcesPath, 'updater-window.ps1')
          : '';
        const scriptSourcePath =
          resourceScriptPath && fs.existsSync(resourceScriptPath)
            ? resourceScriptPath
            : path.join(__dirname, 'updater-window.ps1');

        if (fs.existsSync(scriptSourcePath)) {
          try {
            const tempScriptPath = path.join(uiTempDir, 'updater-window.ps1');
            const scriptContent = fs.readFileSync(scriptSourcePath, 'utf8').replace(/^\uFEFF/, '');
            fs.writeFileSync(tempScriptPath, `\uFEFF${scriptContent}`, 'utf8');

            const sysRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
            const psFullPath = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
            const psBin = fs.existsSync(psFullPath) ? psFullPath : 'powershell.exe';

            appendUpdaterLauncherLog(`Launching PowerShell updater fallback: ${psBin}`);
            const psChild = spawn(
              psBin,
              [
                '-NoProfile',
                '-STA',
                '-ExecutionPolicy',
                'Bypass',
                '-File',
                tempScriptPath,
                '-ConfigPath',
                configPath,
              ],
              {
                cwd: uiTempDir,
                detached: true,
                stdio: 'ignore',
                windowsHide: false,
              }
            );
            const ok = await waitForStartedFlag(startedFlagPath, psChild, 6000);
            if (ok) {
              psChild.unref();
              appendUpdaterLauncherLog('PowerShell updater confirmed started.ok');
              launchedWithUi = true;
            } else {
              appendUpdaterLauncherLog('PowerShell updater did not write started.ok in time');
              try {
                psChild.kill();
              } catch {
                // ignore cleanup errors
              }
            }
          } catch (err) {
            appendUpdaterLauncherLog(`PowerShell updater launch error: ${err?.message || err}`);
          }
        }
      }
    } catch (err) {
      appendUpdaterLauncherLog(`Updater setup error: ${err?.message || err}`);
      launchedWithUi = false;
    }
  }

  if (!launchedWithUi) {
    appendUpdaterLauncherLog('Falling back to direct silent installer');
    launchSilentInstallerFallback(target, isWin);
  }

  quitForUpdate();
  return true;
}

function cleanupStaleUpdateTempFiles() {
  try {
    const tempRoot = app.getPath('temp');
    const entries = fs.readdirSync(tempRoot);
    for (const name of entries) {
      if (/^Chatly-Setup-Update-.*\.exe$/i.test(name)) {
        const full = path.join(tempRoot, name);
        try {
          fs.unlinkSync(full);
        } catch {
          // ignore if currently running/locked
        }
      }
    }
    const uiDir = path.join(tempRoot, 'chatly-update-ui');
    if (fs.existsSync(uiDir)) {
      try {
        fs.rmSync(uiDir, { recursive: true, force: true });
      } catch {
        // ignore if updater is still finishing
      }
    }
    const logPath = path.join(tempRoot, 'chatly-updater.log');
    if (fs.existsSync(logPath)) {
      try {
        const stat = fs.statSync(logPath);
        if (Date.now() - stat.mtimeMs > 10 * 60 * 1000) {
          fs.unlinkSync(logPath);
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore temp scan errors
  }
}

async function captureScreenForCrop(options = {}) {
  const hideWindow = options?.hideWindow !== false;
  let hidMain = false;

  if (hideWindow && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    hidMain = true;
    mainWindow.hide();
    await new Promise((r) => setTimeout(r, 220));
  }

  try {
    const display =
      mainWindow && !mainWindow.isDestroyed()
        ? screen.getDisplayMatching(mainWindow.getBounds())
        : screen.getPrimaryDisplay();
    const scale = Math.min(2, display.scaleFactor || 1);
    const width = Math.max(640, Math.min(3840, Math.round(display.size.width * scale)));
    const height = Math.max(360, Math.min(2160, Math.round(display.size.height * scale)));

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width, height },
    });
    const chosen =
      sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];

    if (!chosen || chosen.thumbnail.isEmpty()) {
      return null;
    }

    const size = chosen.thumbnail.getSize();
    return {
      dataUrl: chosen.thumbnail.toDataURL(),
      width: size.width,
      height: size.height,
    };
  } finally {
    if (hidMain) {
      showAndFocusWindow();
    }
  }
}

async function triggerGlobalScreenshot() {
  try {
    const capture = await captureScreenForCrop({ hideWindow: true });
    showAndFocusWindow();
    if (capture && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chatly:screenshot-captured', capture);
    }
  } catch {
    showAndFocusWindow();
  }
}

function setupIpc() {
  ipcMain.handle('chatly:get-app-url', () => getConfiguredAppUrl());
  ipcMain.handle('chatly:get-app-version', () => app.getVersion());
  ipcMain.handle('chatly:get-build-code', () => getBuildInfo().buildCode);
  ipcMain.handle('chatly:get-build-info', () => getBuildInfo());
  ipcMain.handle('chatly:get-device-id', () => getOrCreateDeviceId());
  ipcMain.on('chatly:get-device-id-sync', (event) => {
    event.returnValue = getOrCreateDeviceId();
  });
  ipcMain.handle('chatly:open-external', (_event, targetUrl) => {
    if (typeof targetUrl !== 'string') return false;
    try {
      const parsed = new URL(targetUrl);
      if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) return false;
      safeOpenExternal(parsed.href);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle('chatly:retry-connection', () => loadTargetApp());
  ipcMain.handle('chatly:reload', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });
  ipcMain.on('chatly:focus-window', () => showAndFocusWindow());
  ipcMain.on('chatly:flash-window', () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      mainWindow.flashFrame(true);
    }
  });
  ipcMain.on('chatly:set-app-lock-state', (_event, state) => {
    if (!state || typeof state !== 'object') return;
    appLockState = {
      locked: Boolean(state.locked),
      hideNotifications: state.hideNotifications !== false,
    };
  });
  ipcMain.on('chatly:show-notification', (_event, payload) => {
    if (isDndActive()) return;
    if (!payload || typeof payload !== 'object') return;
    if (!Notification || !Notification.isSupported()) return;
    const lang = getSavedLanguage();
    const s = TRAY_STRINGS[lang] || TRAY_STRINGS.en;
    const shouldMask = appLockState.locked && appLockState.hideNotifications;
    const title = shouldMask
      ? APP_TITLE
      : String(payload.title || APP_TITLE).trim().slice(0, 120) || APP_TITLE;
    const body = shouldMask
      ? s.newMsgMasked
      : String(payload.body || '').trim().slice(0, 400);
    const rawRoute = typeof payload.routePath === 'string' ? payload.routePath.trim() : '';
    const routePath =
      rawRoute.startsWith('/') && !rawRoute.startsWith('//') && rawRoute.length <= 200
        ? rawRoute
        : '';
    const tag =
      typeof payload.tag === 'string' && payload.tag.trim()
        ? payload.tag.trim().slice(0, 120)
        : `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      const prev = activeNotifications.get(tag);
      if (prev) {
        try {
          prev.close();
        } catch {
          // ignore close error
        }
        activeNotifications.delete(tag);
      }

      const iconPath =
        process.platform === 'win32' && fs.existsSync(APP_ICON_ICO_PATH)
          ? APP_ICON_ICO_PATH
          : fs.existsSync(APP_ICON_PATH)
            ? APP_ICON_PATH
            : undefined;

      const notif = new Notification({
        title,
        body,
        icon: iconPath,
        silent: false,
      });

      activeNotifications.set(tag, notif);

      notif.on('click', () => {
        activeNotifications.delete(tag);
        showAndFocusWindow();
        if (routePath && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('chatly:notification-clicked', routePath);
        }
      });

      notif.on('close', () => {
        if (activeNotifications.get(tag) === notif) {
          activeNotifications.delete(tag);
        }
      });

      notif.show();
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
        mainWindow.flashFrame(true);
      }
    } catch {
      // ignore native notification errors
    }
  });
  ipcMain.on('chatly:set-unread', (_event, count) => updateUnreadIndicator(count));
  ipcMain.handle('chatly:get-zoom', () =>
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.webContents.getZoomFactor()
      : getSavedZoomFactor()
  );
  ipcMain.handle('chatly:set-zoom', (_event, factor) => applyZoomFactor(factor));
  ipcMain.handle('chatly:zoom-step', (_event, delta) => {
    const cur =
      mainWindow && !mainWindow.isDestroyed()
        ? mainWindow.webContents.getZoomFactor()
        : getSavedZoomFactor();
    const step = Number(delta) || 0;
    return applyZoomFactor(cur + (step > 0 ? ZOOM_STEP : -ZOOM_STEP));
  });
  ipcMain.handle('chatly:reset-zoom', () => applyZoomFactor(1.0));
  ipcMain.handle('chatly:get-auto-start', () => getAutoStartEnabled());
  ipcMain.handle('chatly:set-auto-start', (_event, enabled) => setAutoStartEnabled(enabled));
  ipcMain.handle('chatly:get-language', () => getSavedLanguage());
  ipcMain.handle('chatly:set-language', (_event, lang) => applyLanguage(lang, false));
  ipcMain.handle('chatly:start-google-auth', () => startExternalGoogleAuth());
  ipcMain.handle('chatly:cancel-google-auth', () => {
    cleanupAuthSession();
    return true;
  });
  ipcMain.handle('chatly:open-call-window', (event, routePath, callType) =>
    openCallWindow(event, routePath, callType)
  );
  ipcMain.handle('chatly:close-call-window', () => {
    closeCallWindowImmediately();
    return true;
  });
  ipcMain.handle('chatly:focus-call-window', () => {
    if (callWindow && !callWindow.isDestroyed()) {
      if (callWindow.isMinimized()) callWindow.restore();
      callWindow.show();
      callWindow.focus();
      return true;
    }
    return false;
  });
  ipcMain.handle('chatly:is-call-window-open', () =>
    Boolean(callWindow && !callWindow.isDestroyed())
  );

  // In-app updater IPC
  ipcMain.handle('chatly:download-update', (event, rawUrl) => {
    if (!isTrustedIpcSender(event)) {
      return { ok: false, error: 'Untrusted origin' };
    }
    return downloadUpdateInstaller(rawUrl);
  });
  ipcMain.handle('chatly:cancel-update-download', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    return cancelActiveUpdateDownload();
  });
  ipcMain.handle('chatly:install-update', (event, options) => {
    if (!isTrustedIpcSender(event)) return false;
    return launchDownloadedUpdateInstaller(options && typeof options === 'object' ? options : {});
  });

  // Screenshot & clipboard IPC
  ipcMain.handle('chatly:capture-screen', async (event, opts) => {
    if (!isTrustedIpcSender(event)) return null;
    return captureScreenForCrop(opts || {});
  });
  ipcMain.handle('chatly:copy-image-data-url', (event, dataUrl) => {
    if (!isTrustedIpcSender(event) || typeof dataUrl !== 'string') return false;
    if (!dataUrl.startsWith('data:image/')) return false;
    try {
      const img = nativeImage.createFromDataURL(dataUrl);
      if (img.isEmpty()) return false;
      clipboard.writeImage(img);
      return true;
    } catch {
      return false;
    }
  });

  // Screen/Window share picker IPC
  ipcMain.handle('chatly:get-screen-sources', async (event) => {
    if (!isTrustedIpcSender(event)) return [];
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 360, height: 220 },
        fetchWindowIcons: true,
      });
      return sources
        .filter((s) => s.thumbnail && !s.thumbnail.isEmpty())
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.id.startsWith('screen:') ? 'screen' : 'window',
          thumbnailDataUrl: s.thumbnail.toDataURL(),
          appIconDataUrl:
            s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        }));
    } catch {
      return [];
    }
  });
  ipcMain.handle('chatly:select-screen-source', (event, sourceId) => {
    if (!isTrustedIpcSender(event) || typeof sourceId !== 'string') return false;
    pendingDisplaySource = {
      id: sourceId,
      expiresAt: Date.now() + 20000,
    };
    return true;
  });

  // Custom titlebar window controls
  ipcMain.handle('chatly:window-minimize', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
      return true;
    }
    return false;
  });
  ipcMain.handle('chatly:window-maximize-toggle', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
      return mainWindow.isMaximized();
    }
    return false;
  });
  ipcMain.handle('chatly:window-close', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
      return true;
    }
    return false;
  });
  ipcMain.handle('chatly:is-window-maximized', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });
  ipcMain.handle('chatly:get-always-on-top', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isAlwaysOnTop());
  });
  ipcMain.handle('chatly:set-always-on-top', (event, enabled) => {
    if (!isTrustedIpcSender(event)) return false;
    return applyAlwaysOnTop(enabled);
  });

  // Do Not Disturb (DND) IPC
  ipcMain.handle('chatly:get-dnd-state', (event) => {
    if (!isTrustedIpcSender(event)) return { active: false, until: 0, mode: 'off' };
    return getDndState();
  });
  ipcMain.handle('chatly:set-dnd-mode', (event, mode) => {
    if (!isTrustedIpcSender(event)) return getDndState();
    return setDndMode(mode);
  });

  // Spellcheck language selector IPC
  ipcMain.handle('chatly:get-spellcheck-mode', (event) => {
    if (!isTrustedIpcSender(event)) return 'both';
    return getSavedSpellcheckMode();
  });
  ipcMain.handle('chatly:set-spellcheck-mode', (event, mode) => {
    if (!isTrustedIpcSender(event)) return getSavedSpellcheckMode();
    return applySpellcheckMode(mode, true);
  });

  // Start Minimized to Tray IPC
  ipcMain.handle('chatly:get-start-minimized', (event) => {
    if (!isTrustedIpcSender(event)) return false;
    return getSavedStartMinimized();
  });
  ipcMain.handle('chatly:set-start-minimized', (event, enabled) => {
    if (!isTrustedIpcSender(event)) return getSavedStartMinimized();
    return setSavedStartMinimized(enabled);
  });

  // Configurable Global Shortcuts IPC
  ipcMain.handle('chatly:get-global-shortcuts', (event) => {
    if (!isTrustedIpcSender(event)) {
      return {
        ok: true,
        toggleRegistered: true,
        captureRegistered: true,
        config: DEFAULT_GLOBAL_SHORTCUTS,
      };
    }
    const config = getSavedGlobalShortcuts();
    return {
      ok: true,
      toggleRegistered: !config.toggleEnabled || globalShortcut.isRegistered(config.toggleAccel),
      captureRegistered:
        !config.captureEnabled || globalShortcut.isRegistered(config.captureAccel),
      config,
    };
  });
  ipcMain.handle('chatly:set-global-shortcuts', (event, nextConfig) => {
    if (!isTrustedIpcSender(event)) {
      return {
        ok: false,
        toggleRegistered: false,
        captureRegistered: false,
        config: getSavedGlobalShortcuts(),
      };
    }
    return applyGlobalShortcuts(nextConfig, true);
  });

  // Cache Size & Clear Cache IPC
  ipcMain.handle('chatly:get-cache-size', async (event) => {
    if (!isTrustedIpcSender(event)) return 0;
    return getDesktopCacheSizeBytes();
  });
  ipcMain.handle('chatly:clear-cache', async (event) => {
    if (!isTrustedIpcSender(event)) return 0;
    return clearDesktopCache();
  });

  // Zalo-style Persistent Local Media Vault IPC
  ipcMain.handle('chatly:local-media-save', (event, rawKey, bytes, mimeType) => {
    if (!isTrustedIpcSender(event)) return false;
    return saveLocalMediaFile(rawKey, bytes, mimeType);
  });
  ipcMain.handle('chatly:local-media-get', (event, rawKey) => {
    if (!isTrustedIpcSender(event)) return null;
    return getLocalMediaFile(rawKey);
  });
  ipcMain.handle('chatly:local-media-stats', (event) => {
    if (!isTrustedIpcSender(event)) return { bytes: 0, count: 0, dir: '' };
    return getLocalMediaStats();
  });
  ipcMain.handle('chatly:local-media-clear', (event) => {
    if (!isTrustedIpcSender(event)) return { bytes: 0, count: 0, dir: '' };
    return clearLocalMediaFiles();
  });
  ipcMain.handle('chatly:local-media-open-folder', async (event) => {
    if (!isTrustedIpcSender(event)) return false;
    try {
      const dir = getLocalMediaDir();
      const err = await shell.openPath(dir);
      return !err;
    } catch {
      return false;
    }
  });

  // Zalo-style Persistent Local Message Vault IPC
  ipcMain.handle('chatly:local-msg-save-batch', (event, uid, messages) => {
    if (!isTrustedIpcSender(event)) return false;
    return saveLocalMsgBatch(uid, messages);
  });
  ipcMain.handle('chatly:local-msg-load-conv', (event, uid, conversationId) => {
    if (!isTrustedIpcSender(event)) return [];
    return loadLocalMsgConv(uid, conversationId);
  });
  ipcMain.handle('chatly:local-msg-load-all', (event, uid) => {
    if (!isTrustedIpcSender(event)) return [];
    return loadLocalMsgAll(uid);
  });
  ipcMain.handle('chatly:local-msg-stats', (event, uid) => {
    if (!isTrustedIpcSender(event)) return { count: 0, convCount: 0, bytes: 0, dir: '' };
    return getLocalMsgStats(uid);
  });
  ipcMain.handle('chatly:local-msg-clear', (event, uid) => {
    if (!isTrustedIpcSender(event)) return { count: 0, convCount: 0, bytes: 0, dir: '' };
    return clearLocalMsgVault(uid);
  });
  ipcMain.handle('chatly:local-msg-open-folder', async (event, uid) => {
    if (!isTrustedIpcSender(event)) return false;
    try {
      const dir = getLocalMsgUserDir(uid);
      if (!dir) return false;
      const err = await shell.openPath(dir);
      return !err;
    } catch {
      return false;
    }
  });

  // Native Download Manager IPC
  ipcMain.handle('chatly:get-download-dir', (event) => {
    if (!isTrustedIpcSender(event)) return { dir: '', defaultDir: '', isCustom: false };
    return getSavedDownloadDirInfo();
  });
  ipcMain.handle('chatly:choose-download-dir', async (event) => {
    if (!isTrustedIpcSender(event)) return getSavedDownloadDirInfo();
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      properties: ['openDirectory', 'createDirectory'],
    });
    if (!res.canceled && res.filePaths?.[0]) {
      const chosen = res.filePaths[0];
      const current = readJsonFile(getUserSettingsPath(), {});
      writeJsonFile(getUserSettingsPath(), { ...current, downloadDir: chosen });
    }
    return getSavedDownloadDirInfo();
  });
  ipcMain.handle('chatly:reset-download-dir', (event) => {
    if (!isTrustedIpcSender(event)) return getSavedDownloadDirInfo();
    const current = readJsonFile(getUserSettingsPath(), {});
    writeJsonFile(getUserSettingsPath(), { ...current, downloadDir: '' });
    return getSavedDownloadDirInfo();
  });
  ipcMain.handle('chatly:open-downloaded-file', async (event, filePath) => {
    if (!isTrustedIpcSender(event) || typeof filePath !== 'string' || !filePath) return false;
    try {
      if (!fs.existsSync(filePath)) return false;
      const err = await shell.openPath(filePath);
      return !err;
    } catch {
      return false;
    }
  });
  ipcMain.handle('chatly:show-downloaded-in-folder', (event, filePath) => {
    if (!isTrustedIpcSender(event) || typeof filePath !== 'string' || !filePath) return false;
    try {
      if (!fs.existsSync(filePath)) return false;
      shell.showItemInFolder(filePath);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle('chatly:cancel-download', (event, downloadId) => {
    if (!isTrustedIpcSender(event) || typeof downloadId !== 'string') return false;
    const rec = activeDownloads.get(downloadId);
    if (!rec?.item) return false;
    try {
      rec.item.cancel();
      return true;
    } catch {
      return false;
    }
  });
}

function resolveCallWindowUrl(event, routePath) {
  const safePath = typeof routePath === 'string' && routePath.startsWith('/call') ? routePath : '/call';
  try {
    const senderUrl = event?.sender?.getURL?.() || '';
    if (senderUrl) {
      const parsed = new URL(senderUrl);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        (isTrustedAppOrigin(senderUrl) || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return `${parsed.origin}${safePath}`;
      }
    }
  } catch {
    // fall back to configured URL
  }
  return `${getConfiguredAppUrl()}${safePath}`;
}

function closeCallWindowImmediately() {
  if (callCloseFallbackTimer) {
    clearTimeout(callCloseFallbackTimer);
    callCloseFallbackTimer = null;
  }
  allowCallWindowClose = true;
  if (callWindow && !callWindow.isDestroyed()) {
    callWindow.close();
  }
}

function openCallWindow(event, routePath, callType) {
  const targetUrl = resolveCallWindowUrl(event, routePath);
  const isVideo = callType === 'video';
  const width = isVideo ? 820 : 440;
  const height = isVideo ? 600 : 560;

  if (callWindow && !callWindow.isDestroyed()) {
    if (callWindow.isMinimized()) callWindow.restore();
    callWindow.show();
    callWindow.focus();
    return true;
  }

  allowCallWindowClose = false;
  const icon = getWindowIcon();

  callWindow = new BrowserWindow({
    title: `${APP_TITLE} Call`,
    width,
    height,
    minWidth: isVideo ? 440 : 360,
    minHeight: 460,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#111110',
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  if (icon && typeof callWindow.setIcon === 'function') {
    callWindow.setIcon(icon);
  }

  callWindow.once('ready-to-show', () => {
    if (!callWindow || callWindow.isDestroyed()) return;
    // Do not call setZoomFactor(1.0) here: Chromium stores zoom per origin per session,
    // so resetting callWindow zoom also resets mainWindow back to 100%.
    callWindow.show();
    callWindow.focus();
  });

  callWindow.on('close', (closeEvent) => {
    if (isQuitting || allowCallWindowClose) {
      return;
    }
    closeEvent.preventDefault();
    if (callWindow && !callWindow.isDestroyed()) {
      try {
        callWindow.webContents.send('chatly:call-hangup-requested');
      } catch {
        // ignore send errors
      }
    }
    if (!callCloseFallbackTimer) {
      callCloseFallbackTimer = setTimeout(() => {
        closeCallWindowImmediately();
      }, 500);
    }
  });

  callWindow.on('closed', () => {
    if (callCloseFallbackTimer) {
      clearTimeout(callCloseFallbackTimer);
      callCloseFallbackTimer = null;
    }
    allowCallWindowClose = false;
    callWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chatly:call-window-closed');
    }
  });

  callWindow.webContents.setWindowOpenHandler(({ url }) => {
    safeOpenExternal(url);
    return { action: 'deny' };
  });

  callWindow.webContents.on('will-navigate', (navEvent, url) => {
    if (isTrustedAppOrigin(url) || url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1')) {
      return;
    }
    navEvent.preventDefault();
    safeOpenExternal(url);
  });

  callWindow.loadURL(targetUrl).catch(() => {
    closeCallWindowImmediately();
  });

  return true;
}

function createMainWindow() {
  const state = loadWindowState();
  const icon = getWindowIcon();

  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 820,
    minHeight: 560,
    show: false,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#111110',
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (icon && typeof mainWindow.setIcon === 'function') {
    mainWindow.setIcon(icon);
  }

  if (state.isMaximized) {
    mainWindow.maximize();
  }

  if (getSavedAlwaysOnTop()) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  setupContextMenu(mainWindow.webContents);

  mainWindow.once('ready-to-show', () => {
    mainWindow.webContents.setZoomFactor(getSavedZoomFactor());
    if (!shouldLaunchHidden()) {
      mainWindow.show();
    }
    setupThumbarButtons();
    updateUnreadIndicator(unreadCount);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.setZoomFactor(getSavedZoomFactor());
  });

  // Browser-like shortcuts: F11 fullscreen, Ctrl/Cmd + (+ / = / - / 0) zoom, Ctrl/Cmd + L lock
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    if (input.key === 'F11' || input.code === 'F11') {
      event.preventDefault();
      if (!input.isAutoRepeat) {
        toggleFullscreen();
      }
      return;
    }

    const isMod = input.control || input.meta;
    if (!isMod) return;

    if (!input.shift && !input.alt && input.key.toLowerCase() === 'l') {
      event.preventDefault();
      if (!input.isAutoRepeat && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('chatly:quick-lock');
      }
      return;
    }

    const cur = mainWindow.webContents.getZoomFactor();
    if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') {
      event.preventDefault();
      applyZoomFactor(cur + ZOOM_STEP);
    } else if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') {
      event.preventDefault();
      applyZoomFactor(cur - ZOOM_STEP);
    } else if (input.key === '0' || input.code === 'Numpad0') {
      event.preventDefault();
      applyZoomFactor(1.0);
    }
  });

  // Lock on window close and hide to System Tray (Zalo PC behavior) unless explicitly quitting
  mainWindow.on('close', (event) => {
    persistWindowState(mainWindow);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('chatly:quick-lock');
    }
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chatly:window-maximized-changed', true);
    }
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chatly:window-maximized-changed', false);
    }
  });
  mainWindow.on('resize', () => persistWindowState(mainWindow));
  mainWindow.on('move', () => persistWindowState(mainWindow));
  mainWindow.on('focus', () => mainWindow.flashFrame(false));

  // Parse unread count from page title like "(3) Chatly"
  mainWindow.on('page-title-updated', (_event, title) => {
    const match = title.match(/\((\d+)\)/);
    if (match) {
      updateUnreadIndicator(parseInt(match[1], 10));
    } else if (unreadCount > 0) {
      updateUnreadIndicator(0);
    }
  });

  // Handle network errors cleanly (e.g., Render sleeping or offline)
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDesc, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    // Ignore aborted navigations (-3)
    if (errorCode === -3) return;
    if (validatedURL && !validatedURL.startsWith('file://')) {
      loadLocalPage('offline.html', {
        url: validatedURL,
        reason: errorDesc || '',
        lang: getSavedLanguage(),
      });
    }
  });

  // Allow OAuth popups (Google Sign-In) and standalone /call windows; open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedAppOrigin(url)) {
      let isCallRoute = false;
      let isVideoCall = false;
      try {
        const parsed = new URL(url);
        isCallRoute = parsed.pathname.startsWith('/call');
        isVideoCall = parsed.searchParams.get('callType') === 'video';
      } catch {
        // ignore URL parse error
      }
      if (isCallRoute) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            title: `${APP_TITLE} Call`,
            autoHideMenuBar: true,
            width: isVideoCall ? 820 : 440,
            height: isVideoCall ? 600 : 560,
            minWidth: isVideoCall ? 440 : 360,
            minHeight: 460,
            backgroundColor: '#111110',
            icon: getWindowIcon(),
            webPreferences: {
              preload: path.join(__dirname, 'preload.cjs'),
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              backgroundThrottling: false,
            },
          },
        };
      }
    }
    if (isTrustedAppOrigin(url) || isOAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          width: 520,
          height: 680,
          parent: mainWindow,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    safeOpenExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (
      url.startsWith('file://') ||
      isTrustedAppOrigin(url) ||
      isOAuthPopupUrl(url)
    ) {
      return;
    }
    event.preventDefault();
    safeOpenExternal(url);
  });

  // Clean application menu
  Menu.setApplicationMenu(null);

  loadTargetApp();
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const task = parseTaskFromArgv(argv);
    if (task) {
      executeTaskAction(task);
      return;
    }
    showAndFocusWindow();
  });
  app.on('open-url', (event) => {
    event.preventDefault();
    showAndFocusWindow();
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.chatly.desktop');
    }
    const baseUa = app.userAgentFallback || '';
    if (!baseUa.includes('EChatlyDesktop/')) {
      app.userAgentFallback = `${baseUa} EChatlyDesktop/${formatDisplayVersion(app.getVersion())}`.trim();
    }
    registerCustomProtocol();
    setupPermissions();
    applySpellcheckMode(getSavedSpellcheckMode(), false);
    setupDownloadManager();
    scheduleDndExpiry(getRawDndUntil());
    setupIpc();
    createTray();
    updateJumpList();
    createMainWindow();
    setupPowerMonitor();
    cleanupStaleUpdateTempFiles();

    const startupTask = parseTaskFromArgv(process.argv);
    if (startupTask) {
      pendingTaskAction = startupTask;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.on('did-finish-load', () => {
        if (pendingTaskAction) {
          const taskToRun = pendingTaskAction;
          pendingTaskAction = '';
          setTimeout(() => executeTaskAction(taskToRun), 400);
        }
      });
    }

    applyGlobalShortcuts(getSavedGlobalShortcuts(), false);

    app.on('activate', () => showAndFocusWindow());
  });

  app.on('will-quit', () => {
    try {
      globalShortcut.unregisterAll();
    } catch {
      // ignore
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    allowCallWindowClose = true;
    cancelActiveUpdateDownload();
    if (callWindow && !callWindow.isDestroyed()) {
      callWindow.destroy();
    }
    cleanupAuthSession();
  });

  app.on('window-all-closed', () => {
    // Keep app running in tray on Windows/Linux too until user explicitly quits
    if (isQuitting) {
      app.quit();
    }
  });
}
