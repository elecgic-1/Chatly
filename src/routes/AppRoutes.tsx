import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { ChatlyLogo } from '../components/common/ChatlyLogo';
import { logoutCurrentUser } from '../services/auth/authService';
import { formatBanDurationRemaining, isBanActive } from '../services/admin/adminService';
import { isDeletionExpired } from '../services/users/accountDeletionService';
import { DeletionNoticeModal } from '../components/common/DeletionNoticeModal';
import { isDesktopAppClient } from '../services/users/userService';
import { isAppLocked, subscribeAppLockChange } from '../utils/appLock';
import type { BannedUserRecord } from '../types/chatly';

function isChunkLoadFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    /failed to fetch dynamically imported module/i.test(msg) ||
    /importing a module script failed/i.test(msg) ||
    /loading chunk [\w-]+ failed/i.test(msg) ||
    /loading css chunk/i.test(msg)
  );
}

function lazyWithRetry<T extends React.ComponentType<unknown>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      if (!isChunkLoadFailure(firstError)) {
        throw firstError;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      try {
        return await importer();
      } catch (secondError) {
        try {
          const key = 'chatly_chunk_reload_at';
          const last = Number(window.sessionStorage.getItem(key) || '0');
          if (Date.now() - last > 15_000) {
            window.sessionStorage.setItem(key, String(Date.now()));
            window.location.reload();
            return new Promise<{ default: T }>(() => {});
          }
        } catch {
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
        throw secondError;
      }
    }
  });
}

const LandingPage = lazyWithRetry(() => import('../pages/LandingPage/LandingPage'));
const RegisterPage = lazyWithRetry(() => import('../pages/Register/RegisterPage'));
const EmailVerificationPage = lazyWithRetry(() => import('../pages/EmailVerification/EmailVerificationPage'));
const CompleteProfilePage = lazyWithRetry(() => import('../pages/CompleteProfile/CompleteProfilePage'));
const LoginPage = lazyWithRetry(() => import('../pages/Login/LoginPage'));
const ForgotPasswordPage = lazyWithRetry(() => import('../pages/ForgotPassword/ForgotPasswordPage'));
const ResetPasswordPage = lazyWithRetry(() => import('../pages/ResetPassword/ResetPasswordPage'));
const MainChatPage = lazyWithRetry(() => import('../pages/MainChat/MainChatPage'));
const JoinGroupPage = lazyWithRetry(() => import('../pages/JoinGroup/JoinGroupPage'));
const ProfilePage = lazyWithRetry(() => import('../pages/Profile/ProfilePage'));
const UserSearchPage = lazyWithRetry(() => import('../pages/UserSearch/UserSearchPage'));
const FriendsPage = lazyWithRetry(() => import('../pages/Friends/FriendsPage'));
const GroupChatPage = lazyWithRetry(() => import('../pages/GroupChat/GroupChatPage'));
const SettingsPage = lazyWithRetry(() => import('../pages/Settings/SettingsPage'));
const PrivacySettingsPage = lazyWithRetry(() => import('../pages/Settings/PrivacySettingsPage'));
const DesktopAuthPage = lazyWithRetry(() => import('../pages/DesktopAuth/DesktopAuthPage'));
const CallPage = lazyWithRetry(() => import('../pages/Call/CallPage'));
const AdminPage = lazyWithRetry(() => import('../pages/Admin/AdminPage'));
const MyDocumentPage = lazyWithRetry(() => import('../pages/MyDocument/MyDocumentPage'));
const NotFoundPage = lazyWithRetry(() => import('../pages/NotFound/NotFoundPage'));

const PENDING_JOIN_KEY = 'chatly_pending_join_path';

function FullScreenLoader() {
  return (
    <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#111110] flex flex-col items-center justify-center gap-4">
      <ChatlyLogo size="lg" />
      <div className="w-7 h-7 rounded-full border-2 border-[#2563EB] dark:border-[#60A5FA] border-t-transparent animate-spin" />
    </div>
  );
}

function BannedGate({
  banRecord,
  children,
}: {
  banRecord: BannedUserRecord;
  children: React.ReactNode;
}) {
  const { t } = useLanguage();
  const [, setTick] = useState(0);
  const isPerm = !banRecord.expiresAt || typeof banRecord.expiresAt.toDate !== 'function';
  const active = isBanActive(banRecord);

  useEffect(() => {
    if (isPerm || !active) return;
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isPerm, active]);

  if (!active) return <>{children}</>;

  const remaining = formatBanDurationRemaining(banRecord);
  return (
    <div className="min-h-dvh bg-[#ECECE8] dark:bg-[#090908] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-6 text-center space-y-4 shadow-xl">
        <ChatlyLogo size="md" className="mx-auto" />
        <div className="space-y-1.5">
          <h1 className="font-display text-xl font-semibold text-[#141413] dark:text-[#F5F4F0]">
            {t('ban.title')}
          </h1>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-rose-500/12 text-rose-600 dark:text-rose-400 font-mono text-[11px] font-semibold tabular-nums">
            {isPerm ? 'PERM' : remaining}
          </span>
        </div>
        <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92] leading-relaxed">
          {banRecord.reason || t('ban.defaultReason')}
        </p>
        {!isPerm && banRecord.expiresAt && (
          <p className="text-xs font-mono text-[#85847E]">
            {t('ban.until', { date: banRecord.expiresAt.toDate().toLocaleString() })}
          </p>
        )}
        <button
          type="button"
          onClick={() => logoutCurrentUser()}
          className="px-5 py-2.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-white dark:text-[#141413] text-sm font-semibold cursor-pointer"
        >
          {t('common.signOut')}
        </button>
      </div>
    </div>
  );
}

function ChatlyClosedGate({
  message,
  isAuthenticated,
}: {
  message?: string;
  isAuthenticated: boolean;
}) {
  const { t } = useLanguage();
  const displayMessage = message?.trim() || t('closed.defaultMessage');
  return (
    <div className="min-h-dvh bg-[#ECECE8] dark:bg-[#090908] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-6 sm:p-7 text-center space-y-4 shadow-xl">
        <div className="flex flex-col items-center gap-3">
          <ChatlyLogo size="md" />
          <div className="w-11 h-11 rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-rose-500/12 text-rose-600 dark:text-rose-400 font-mono text-[11px] font-semibold uppercase tracking-wider">
            {t('closed.badge')}
          </span>
          <h1 className="font-display text-xl font-semibold text-[#141413] dark:text-[#F5F4F0]">
            {t('closed.title')}
          </h1>
        </div>
        <div className="rounded-xl border border-[#EFEFEC] dark:border-[#242421] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-4 py-3 text-sm text-[#3E3E39] dark:text-[#D5D4CE] leading-relaxed whitespace-pre-wrap">
          {displayMessage}
        </div>
        {isAuthenticated ? (
          <button
            type="button"
            onClick={() => logoutCurrentUser()}
            className="px-5 py-2.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-white dark:text-[#141413] text-sm font-semibold cursor-pointer"
          >
            {t('common.signOut')}
          </button>
        ) : (
          <div className="pt-1">
            <Link
              to="/login"
              className="inline-flex items-center justify-center px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors"
            >
              {t('closed.adminSignIn')}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const {
    authReady,
    profileLoaded,
    firebaseUser,
    needsProfileCompletion,
    banRecord,
    deletionRecord,
    deletionNoticeDismissed,
    dismissDeletionNotice,
    purgingDeletedAccount,
    isAdmin,
    appConfig,
  } = useAuth();
  if (!authReady || purgingDeletedAccount || (firebaseUser && !profileLoaded)) {
    return <FullScreenLoader />;
  }
  if (!firebaseUser) {
    if (location.pathname.startsWith('/join/')) {
      try {
        sessionStorage.setItem(PENDING_JOIN_KEY, location.pathname);
      } catch {
        // ignore storage failures
      }
    }
    return <Navigate to="/login" replace />;
  }
  if (deletionRecord && (deletionRecord.purged || isDeletionExpired(deletionRecord))) {
    return <FullScreenLoader />;
  }
  if (appConfig?.maintenanceMode && !isAdmin) {
    return (
      <ChatlyClosedGate
        message={appConfig.maintenanceMessage}
        isAuthenticated
      />
    );
  }
  if (needsProfileCompletion) return <Navigate to="/complete-profile" replace />;
  if (banRecord && isBanActive(banRecord) && !isAdmin) {
    return <BannedGate banRecord={banRecord}>{children}</BannedGate>;
  }
  return (
    <>
      {children}
      <DeletionNoticeModal
        record={deletionRecord}
        dismissed={deletionNoticeDismissed}
        onDismiss={dismissDeletionNotice}
      />
    </>
  );
}

function GuestOnlyRoute({
  children,
  allowDuringClosed = false,
}: {
  children: React.ReactNode;
  allowDuringClosed?: boolean;
}) {
  const {
    authReady,
    profileLoaded,
    firebaseUser,
    needsProfileCompletion,
    appConfig,
    isAdmin,
  } = useAuth();
  if (!authReady || (firebaseUser && !profileLoaded)) return <FullScreenLoader />;
  if (firebaseUser) {
    if (!needsProfileCompletion) {
      let pendingJoin = '';
      try {
        const stored = sessionStorage.getItem(PENDING_JOIN_KEY) || '';
        if (stored.startsWith('/join/')) {
          pendingJoin = stored;
          sessionStorage.removeItem(PENDING_JOIN_KEY);
        }
      } catch {
        // ignore
      }
      if (pendingJoin) {
        return <Navigate to={pendingJoin} replace />;
      }
    }
    return <Navigate to={needsProfileCompletion ? '/complete-profile' : '/chat'} replace />;
  }
  if (appConfig?.maintenanceMode && !isAdmin && !allowDuringClosed) {
    return (
      <ChatlyClosedGate
        message={appConfig.maintenanceMessage}
        isAuthenticated={false}
      />
    );
  }
  return <>{children}</>;
}

export function AppRoutes() {
  const navigate = useNavigate();
  const isDesktop = isDesktopAppClient();

  useEffect(() => {
    let pendingRoute = '';
    const navigateSafely = (routePath: string) => {
      if (!routePath.startsWith('/') || routePath.startsWith('//')) return;
      if (isAppLocked()) {
        pendingRoute = routePath;
        return;
      }
      navigate(routePath);
    };
    const onNavigate = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (detail?.path) {
        navigateSafely(detail.path);
      }
    };
    window.addEventListener('chatly:navigate', onNavigate);
    const unsubscribeDesktopNotif = window.chatlyDesktop?.onNotificationClicked?.((routePath) => {
      if (typeof routePath === 'string') {
        navigateSafely(routePath);
      }
    });
    const unsubscribeTask = window.chatlyDesktop?.onTaskAction?.((task) => {
      if (task === 'saved') {
        navigateSafely('/documents');
      } else if (task === 'new-chat') {
        navigateSafely('/search');
      }
    });
    const unsubscribeLock = subscribeAppLockChange(() => {
      if (!isAppLocked() && pendingRoute) {
        const target = pendingRoute;
        pendingRoute = '';
        navigate(target);
      }
    });
    return () => {
      window.removeEventListener('chatly:navigate', onNavigate);
      unsubscribeDesktopNotif?.();
      unsubscribeTask?.();
      unsubscribeLock();
    };
  }, [navigate]);

  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route
          path="/"
          element={
            <GuestOnlyRoute allowDuringClosed={isDesktop}>
              {isDesktop ? <Navigate to="/login" replace /> : <LandingPage />}
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnlyRoute>
              <RegisterPage />
            </GuestOnlyRoute>
          }
        />
        <Route path="/verify-email" element={<EmailVerificationPage />} />
        <Route path="/complete-profile" element={<CompleteProfilePage />} />
        <Route
          path="/login"
          element={
            <GuestOnlyRoute allowDuringClosed>
              <LoginPage />
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <GuestOnlyRoute allowDuringClosed>
              <ForgotPasswordPage />
            </GuestOnlyRoute>
          }
        />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/desktop-auth" element={<DesktopAuthPage />} />

        {/* Protected Authenticated Routes */}
        <Route
          path="/chat"
          element={
            <ProtectedRoute>
              <MainChatPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/chat/:conversationId"
          element={
            <ProtectedRoute>
              <MainChatPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/search"
          element={
            <ProtectedRoute>
              <UserSearchPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/friends"
          element={
            <ProtectedRoute>
              <FriendsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/groups"
          element={
            <ProtectedRoute>
              <GroupChatPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents"
          element={
            <ProtectedRoute>
              <MyDocumentPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/join/:inviteCode"
          element={
            <ProtectedRoute>
              <JoinGroupPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <SettingsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/privacy"
          element={
            <ProtectedRoute>
              <PrivacySettingsPage />
            </ProtectedRoute>
          }
        />
        <Route path="/notifications" element={<Navigate to="/chat" replace />} />
        <Route
          path="/call"
          element={
            <ProtectedRoute>
              <CallPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedRoute>
              <AdminPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
