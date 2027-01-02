const { contextBridge, ipcRenderer } = require('electron');

let cachedDeviceId = '';
try {
  const id = ipcRenderer.sendSync('chatly:get-device-id-sync');
  if (typeof id === 'string') cachedDeviceId = id;
} catch {
  // ignore sync IPC errors
}

contextBridge.exposeInMainWorld('chatlyDesktop', {
  isDesktop: true,
  platform: process.platform,
  deviceId: cachedDeviceId || undefined,
  getDeviceId: () => ipcRenderer.invoke('chatly:get-device-id'),
  getAppUrl: () => ipcRenderer.invoke('chatly:get-app-url'),
  getAppVersion: () => ipcRenderer.invoke('chatly:get-app-version'),
  getBuildCode: () => ipcRenderer.invoke('chatly:get-build-code'),
  getBuildInfo: () => ipcRenderer.invoke('chatly:get-build-info'),
  openExternal: (url) => ipcRenderer.invoke('chatly:open-external', url),
  retryConnection: () => ipcRenderer.invoke('chatly:retry-connection'),
  reload: () => ipcRenderer.invoke('chatly:reload'),
  focusWindow: () => ipcRenderer.send('chatly:focus-window'),
  flashWindow: () => ipcRenderer.send('chatly:flash-window'),
  showNotification: (payload) => ipcRenderer.send('chatly:show-notification', payload),
  onNotificationClicked: (callback) => {
    const handler = (_event, routePath) => callback(routePath);
    ipcRenderer.on('chatly:notification-clicked', handler);
    return () => ipcRenderer.removeListener('chatly:notification-clicked', handler);
  },
  setUnreadCount: (count) => ipcRenderer.send('chatly:set-unread', count),
  getZoomFactor: () => ipcRenderer.invoke('chatly:get-zoom'),
  setZoomFactor: (factor) => ipcRenderer.invoke('chatly:set-zoom', factor),
  zoomStep: (delta) => ipcRenderer.invoke('chatly:zoom-step', delta),
  resetZoom: () => ipcRenderer.invoke('chatly:reset-zoom'),
  getAutoStart: () => ipcRenderer.invoke('chatly:get-auto-start'),
  setAutoStart: (enabled) => ipcRenderer.invoke('chatly:set-auto-start', enabled),
  getLanguage: () => ipcRenderer.invoke('chatly:get-language'),
  setLanguage: (lang) => ipcRenderer.invoke('chatly:set-language', lang),
  onLanguageChanged: (callback) => {
    const handler = (_event, lang) => callback(lang);
    ipcRenderer.on('chatly:language-changed', handler);
    return () => ipcRenderer.removeListener('chatly:language-changed', handler);
  },
  startGoogleAuth: () => ipcRenderer.invoke('chatly:start-google-auth'),
  cancelGoogleAuth: () => ipcRenderer.invoke('chatly:cancel-google-auth'),
  onGoogleAuthResult: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chatly:google-auth-result', handler);
    return () => ipcRenderer.removeListener('chatly:google-auth-result', handler);
  },
  onGoogleAuthError: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chatly:google-auth-error', handler);
    return () => ipcRenderer.removeListener('chatly:google-auth-error', handler);
  },
  openCallWindow: (routePath, callType) =>
    ipcRenderer.invoke('chatly:open-call-window', routePath, callType),
  closeCallWindow: () => ipcRenderer.invoke('chatly:close-call-window'),
  focusCallWindow: () => ipcRenderer.invoke('chatly:focus-call-window'),
  isCallWindowOpen: () => ipcRenderer.invoke('chatly:is-call-window-open'),
  onCallWindowClosed: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('chatly:call-window-closed', handler);
    return () => ipcRenderer.removeListener('chatly:call-window-closed', handler);
  },
  onCallHangupRequested: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('chatly:call-hangup-requested', handler);
    return () => ipcRenderer.removeListener('chatly:call-hangup-requested', handler);
  },
  downloadUpdate: (url) => ipcRenderer.invoke('chatly:download-update', url),
  cancelUpdateDownload: () => ipcRenderer.invoke('chatly:cancel-update-download'),
  installUpdate: (options) => ipcRenderer.invoke('chatly:install-update', options),
  onUpdateDownloadProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chatly:update-download-progress', handler);
    return () => ipcRenderer.removeListener('chatly:update-download-progress', handler);
  },
  captureScreen: (opts) => ipcRenderer.invoke('chatly:capture-screen', opts),
  onScreenshotCaptured: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chatly:screenshot-captured', handler);
    return () => ipcRenderer.removeListener('chatly:screenshot-captured', handler);
  },
  copyImageDataUrl: (dataUrl) => ipcRenderer.invoke('chatly:copy-image-data-url', dataUrl),
  getScreenSources: () => ipcRenderer.invoke('chatly:get-screen-sources'),
  selectScreenSource: (sourceId) => ipcRenderer.invoke('chatly:select-screen-source', sourceId),
  windowMinimize: () => ipcRenderer.invoke('chatly:window-minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('chatly:window-maximize-toggle'),
  windowClose: () => ipcRenderer.invoke('chatly:window-close'),
  isWindowMaximized: () => ipcRenderer.invoke('chatly:is-window-maximized'),
  onWindowMaximizedChange: (callback) => {
    const handler = (_event, maximized) => callback(Boolean(maximized));
    ipcRenderer.on('chatly:window-maximized-changed', handler);
    return () => ipcRenderer.removeListener('chatly:window-maximized-changed', handler);
  },
  getAlwaysOnTop: () => ipcRenderer.invoke('chatly:get-always-on-top'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('chatly:set-always-on-top', Boolean(enabled)),
  onAlwaysOnTopChange: (callback) => {
    const handler = (_event, enabled) => callback(Boolean(enabled));
    ipcRenderer.on('chatly:always-on-top-changed', handler);
    return () => ipcRenderer.removeListener('chatly:always-on-top-changed', handler);
  },
  onPowerStateChange: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('chatly:power-state', handler);
    return () => ipcRenderer.removeListener('chatly:power-state', handler);
  },
  onQuickLock: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('chatly:quick-lock', handler);
    return () => ipcRenderer.removeListener('chatly:quick-lock', handler);
  },
  setAppLockState: (state) => ipcRenderer.send('chatly:set-app-lock-state', state),
  onTaskAction: (callback) => {
    const handler = (_event, task) => callback(String(task || ''));
    ipcRenderer.on('chatly:task-action', handler);
    return () => ipcRenderer.removeListener('chatly:task-action', handler);
  },
  getDndState: () => ipcRenderer.invoke('chatly:get-dnd-state'),
  setDndMode: (mode) => ipcRenderer.invoke('chatly:set-dnd-mode', mode),
  onDndChange: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('chatly:dnd-changed', handler);
    return () => ipcRenderer.removeListener('chatly:dnd-changed', handler);
  },
  getSpellcheckMode: () => ipcRenderer.invoke('chatly:get-spellcheck-mode'),
  setSpellcheckMode: (mode) => ipcRenderer.invoke('chatly:set-spellcheck-mode', mode),
  getDownloadDir: () => ipcRenderer.invoke('chatly:get-download-dir'),
  chooseDownloadDir: () => ipcRenderer.invoke('chatly:choose-download-dir'),
  resetDownloadDir: () => ipcRenderer.invoke('chatly:reset-download-dir'),
  openDownloadedFile: (filePath) => ipcRenderer.invoke('chatly:open-downloaded-file', filePath),
  showDownloadedInFolder: (filePath) =>
    ipcRenderer.invoke('chatly:show-downloaded-in-folder', filePath),
  cancelDownload: (downloadId) => ipcRenderer.invoke('chatly:cancel-download', downloadId),
  onDownloadEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chatly:download-event', handler);
    return () => ipcRenderer.removeListener('chatly:download-event', handler);
  },
  getStartMinimized: () => ipcRenderer.invoke('chatly:get-start-minimized'),
  setStartMinimized: (enabled) => ipcRenderer.invoke('chatly:set-start-minimized', Boolean(enabled)),
  getGlobalShortcuts: () => ipcRenderer.invoke('chatly:get-global-shortcuts'),
  setGlobalShortcuts: (config) => ipcRenderer.invoke('chatly:set-global-shortcuts', config),
  getCacheSize: () => ipcRenderer.invoke('chatly:get-cache-size'),
  clearCache: () => ipcRenderer.invoke('chatly:clear-cache'),
  localMediaSave: (key, bytes, mimeType) =>
    ipcRenderer.invoke('chatly:local-media-save', key, bytes, mimeType),
  localMediaGet: (key) => ipcRenderer.invoke('chatly:local-media-get', key),
  localMediaStats: () => ipcRenderer.invoke('chatly:local-media-stats'),
  localMediaClear: () => ipcRenderer.invoke('chatly:local-media-clear'),
  localMediaOpenFolder: () => ipcRenderer.invoke('chatly:local-media-open-folder'),
  localMsgSaveBatch: (uid, messages) =>
    ipcRenderer.invoke('chatly:local-msg-save-batch', uid, messages),
  localMsgLoadConv: (uid, conversationId) =>
    ipcRenderer.invoke('chatly:local-msg-load-conv', uid, conversationId),
  localMsgLoadAll: (uid) => ipcRenderer.invoke('chatly:local-msg-load-all', uid),
  localMsgStats: (uid) => ipcRenderer.invoke('chatly:local-msg-stats', uid),
  localMsgClear: (uid) => ipcRenderer.invoke('chatly:local-msg-clear', uid),
  localMsgOpenFolder: (uid) => ipcRenderer.invoke('chatly:local-msg-open-folder', uid),
});
