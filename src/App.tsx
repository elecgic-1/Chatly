import { useEffect, useRef } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ThemeProvider } from './contexts/ThemeContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { ToastProvider } from './contexts/ToastContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CallProvider } from './contexts/CallContext';
import { UpdateNotifier } from './components/common/UpdateNotifier';
import { AppLockOverlay } from './components/common/AppLockOverlay';
import { KickNoticeModal } from './components/common/KickNoticeModal';
import { DesktopTitleBar, hasDesktopWindowControls } from './components/common/DesktopTitleBar';
import { DesktopDownloadTray } from './components/common/DesktopDownloadTray';
import { AppRoutes } from './routes/AppRoutes';

function LanguageSync() {
  const { privateInfo } = useAuth();
  const { setLanguage } = useLanguage();
  const remoteLang = privateInfo?.settings?.language;
  const lastRemoteRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if ((remoteLang === 'en' || remoteLang === 'vi') && remoteLang !== lastRemoteRef.current) {
      lastRemoteRef.current = remoteLang;
      setLanguage(remoteLang);
    }
  }, [remoteLang, setLanguage]);

  return null;
}

export default function App() {
  const showDesktopTitleBar = hasDesktopWindowControls();

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <LanguageProvider>
          <ToastProvider>
            <AuthProvider>
              <LanguageSync />
              <CallProvider>
                <BrowserRouter>
                  {showDesktopTitleBar ? (
                    <div
                      style={{ height: '100dvh' }}
                      className="w-full flex flex-col overflow-hidden"
                    >
                      <DesktopTitleBar />
                      <div className="flex-1 min-h-0 overflow-y-auto">
                        <AppRoutes />
                      </div>
                    </div>
                  ) : (
                    <AppRoutes />
                  )}
                  <UpdateNotifier />
                  <DesktopDownloadTray />
                  <AppLockOverlay />
                  <KickNoticeModal />
                </BrowserRouter>
              </CallProvider>
            </AuthProvider>
          </ToastProvider>
        </LanguageProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
