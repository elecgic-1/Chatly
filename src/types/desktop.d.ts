export interface ChatlyGoogleAuthResult {
  idToken: string | null;
  accessToken: string | null;
}

export interface ChatlyGoogleAuthError {
  message?: string;
}

export interface ChatlyDesktopBridge {
  isDesktop?: boolean;
  platform?: string;
  deviceId?: string;
  getDeviceId?: () => Promise<string>;
  getAppUrl?: () => Promise<string>;
  getAppVersion?: () => Promise<string>;
  getBuildCode?: () => Promise<string>;
  getBuildInfo?: () => Promise<{ version: string; buildCode: string }>;
  openExternal?: (url: string) => Promise<boolean>;
  retryConnection?: () => Promise<void>;
  reload?: () => Promise<void>;
  focusWindow?: () => void;
  flashWindow?: () => void;
  showNotification?: (payload: {
    title: string;
    body: string;
    tag?: string;
    routePath?: string;
  }) => void;
  onNotificationClicked?: (callback: (routePath: string) => void) => () => void;
  setUnreadCount?: (count: number) => void;
  getZoomFactor?: () => Promise<number>;
  setZoomFactor?: (factor: number) => Promise<number>;
  zoomStep?: (delta: number) => Promise<number>;
  resetZoom?: () => Promise<number>;
  getAutoStart?: () => Promise<boolean>;
  setAutoStart?: (enabled: boolean) => Promise<boolean>;
  getLanguage?: () => Promise<'en' | 'vi'>;
  setLanguage?: (lang: 'en' | 'vi') => Promise<'en' | 'vi'>;
  onLanguageChanged?: (callback: (lang: 'en' | 'vi') => void) => () => void;
  startGoogleAuth?: () => Promise<{ started: boolean }>;
  cancelGoogleAuth?: () => Promise<boolean>;
  onGoogleAuthResult?: (callback: (payload: ChatlyGoogleAuthResult) => void) => () => void;
  onGoogleAuthError?: (callback: (payload: ChatlyGoogleAuthError) => void) => () => void;
  openCallWindow?: (routePath: string, callType: 'voice' | 'video') => Promise<boolean>;
  closeCallWindow?: () => Promise<boolean>;
  focusCallWindow?: () => Promise<boolean>;
  isCallWindowOpen?: () => Promise<boolean>;
  onCallWindowClosed?: (callback: () => void) => () => void;
  onCallHangupRequested?: (callback: () => void) => () => void;
  downloadUpdate?: (
    url: string
  ) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  cancelUpdateDownload?: () => Promise<boolean>;
  installUpdate?: (options?: {
    currentVersion?: string;
    targetVersion?: string;
    language?: 'en' | 'vi';
    theme?: 'light' | 'dark';
  }) => Promise<boolean>;
  onUpdateDownloadProgress?: (
    callback: (payload: {
      status: 'downloading' | 'ready' | 'error' | 'cancelled';
      percent: number;
      receivedBytes: number;
      totalBytes: number;
      filePath?: string;
      error?: string;
    }) => void
  ) => () => void;
  captureScreen?: (opts?: {
    hideWindow?: boolean;
  }) => Promise<{ dataUrl: string; width: number; height: number } | null>;
  onScreenshotCaptured?: (
    callback: (payload: { dataUrl: string; width: number; height: number }) => void
  ) => () => void;
  copyImageDataUrl?: (dataUrl: string) => Promise<boolean>;
  getScreenSources?: () => Promise<
    Array<{
      id: string;
      name: string;
      kind: 'screen' | 'window';
      thumbnailDataUrl: string;
      appIconDataUrl: string | null;
    }>
  >;
  selectScreenSource?: (sourceId: string) => Promise<boolean>;
  windowMinimize?: () => Promise<boolean>;
  windowMaximizeToggle?: () => Promise<boolean>;
  windowClose?: () => Promise<boolean>;
  isWindowMaximized?: () => Promise<boolean>;
  onWindowMaximizedChange?: (callback: (maximized: boolean) => void) => () => void;
  getAlwaysOnTop?: () => Promise<boolean>;
  setAlwaysOnTop?: (enabled: boolean) => Promise<boolean>;
  onAlwaysOnTopChange?: (callback: (enabled: boolean) => void) => () => void;
  onPowerStateChange?: (
    callback: (state: 'locked' | 'suspended' | 'unlocked' | 'resumed') => void
  ) => () => void;
  onQuickLock?: (callback: () => void) => () => void;
  setAppLockState?: (state: { locked: boolean; hideNotifications: boolean }) => void;
  onTaskAction?: (callback: (task: string) => void) => () => void;
  getDndState?: () => Promise<{ active: boolean; until: number; mode: 'off' | 'timed' | 'forever' }>;
  setDndMode?: (
    mode: 'off' | '1h' | '8h' | 'forever'
  ) => Promise<{ active: boolean; until: number; mode: 'off' | 'timed' | 'forever' }>;
  onDndChange?: (
    callback: (state: { active: boolean; until: number; mode: 'off' | 'timed' | 'forever' }) => void
  ) => () => void;
  getSpellcheckMode?: () => Promise<'both' | 'vi' | 'en' | 'off'>;
  setSpellcheckMode?: (mode: 'both' | 'vi' | 'en' | 'off') => Promise<'both' | 'vi' | 'en' | 'off'>;
  getDownloadDir?: () => Promise<{ dir: string; defaultDir: string; isCustom: boolean }>;
  chooseDownloadDir?: () => Promise<{ dir: string; defaultDir: string; isCustom: boolean }>;
  resetDownloadDir?: () => Promise<{ dir: string; defaultDir: string; isCustom: boolean }>;
  openDownloadedFile?: (filePath: string) => Promise<boolean>;
  showDownloadedInFolder?: (filePath: string) => Promise<boolean>;
  cancelDownload?: (downloadId: string) => Promise<boolean>;
  onDownloadEvent?: (
    callback: (payload: {
      id: string;
      filename: string;
      savePath: string;
      receivedBytes: number;
      totalBytes: number;
      state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
    }) => void
  ) => () => void;
  getStartMinimized?: () => Promise<boolean>;
  setStartMinimized?: (enabled: boolean) => Promise<boolean>;
  getGlobalShortcuts?: () => Promise<{
    ok: boolean;
    toggleRegistered: boolean;
    captureRegistered: boolean;
    config: {
      toggleEnabled: boolean;
      toggleAccel: string;
      captureEnabled: boolean;
      captureAccel: string;
    };
  }>;
  setGlobalShortcuts?: (config: {
    toggleEnabled: boolean;
    toggleAccel: string;
    captureEnabled: boolean;
    captureAccel: string;
  }) => Promise<{
    ok: boolean;
    toggleRegistered: boolean;
    captureRegistered: boolean;
    config: {
      toggleEnabled: boolean;
      toggleAccel: string;
      captureEnabled: boolean;
      captureAccel: string;
    };
  }>;
  getCacheSize?: () => Promise<number>;
  clearCache?: () => Promise<number>;
  localMediaSave?: (key: string, bytes: Uint8Array, mimeType: string) => Promise<boolean>;
  localMediaGet?: (
    key: string
  ) => Promise<{ bytes: Uint8Array; mimeType: string; size: number } | null>;
  localMediaStats?: () => Promise<{ bytes: number; count: number; dir: string }>;
  localMediaClear?: () => Promise<{ bytes: number; count: number; dir: string }>;
  localMediaOpenFolder?: () => Promise<boolean>;
  localMsgSaveBatch?: (uid: string, messages: unknown[]) => Promise<boolean>;
  localMsgLoadConv?: (uid: string, conversationId: string) => Promise<unknown[]>;
  localMsgLoadAll?: (uid: string) => Promise<unknown[]>;
  localMsgStats?: (
    uid: string
  ) => Promise<{ count: number; convCount: number; bytes: number; dir: string }>;
  localMsgClear?: (
    uid: string
  ) => Promise<{ count: number; convCount: number; bytes: number; dir: string }>;
  localMsgOpenFolder?: (uid: string) => Promise<boolean>;
}

declare global {
  interface Window {
    chatlyDesktop?: ChatlyDesktopBridge;
  }
}

export {};
