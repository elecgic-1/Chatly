import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithCredential,
  signInWithCustomToken,
  signOut,
  sendPasswordResetEmail,
  confirmPasswordReset,
  verifyPasswordResetCode,
  updateProfile,
  updatePassword,
  linkWithCredential,
  reauthenticateWithPopup,
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  fetchSignInMethodsForEmail,
} from 'firebase/auth';
import { auth, firebaseConfig, googleProvider } from '../firebase/config';
import {
  createCompleteUserProfile,
  getUserPublicProfile,
  removeCurrentDeviceSession,
  setPresenceStatus,
} from '../users/userService';
import { clearLocalMessageVault, markDeviceLoggedOut } from '../sync/deviceSyncService';
import { clearLocalMediaVault } from '../storage/localMediaCache';
import { clearResolvedMediaMemoryCache } from '../storage/firestoreFileStore';
import {
  ensurePrimaryAccountProfile,
} from '../users/accountProfilesService';

export function baseEmailOf(email: string): string {
  const clean = email.trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const plusIdx = local.indexOf('+');
  const baseLocal = plusIdx > 0 ? local.slice(0, plusIdx) : local;
  return `${baseLocal}@${domain}`;
}

export async function requestRegistrationOtp(params: {
  email: string;
  username: string;
  displayName: string;
  purpose?: 'register' | 'verify';
}): Promise<{ maskedEmail: string; cooldownSeconds: number; expiresInSeconds: number }> {
  const resp = await fetch('/api/otp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: params.email.trim(),
      username: params.username.trim(),
      displayName: params.displayName.trim(),
      purpose: params.purpose || 'register',
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    const err = new Error(data.message || 'Failed to send verification code.') as Error & {
      errorCode?: string;
      retryAfterSeconds?: number;
    };
    err.errorCode = data.errorCode;
    err.retryAfterSeconds = data.retryAfterSeconds;
    throw err;
  }
  return data;
}

export async function verifyEmailOtpAndCompleteSignup(params: {
  email: string;
  otp: string;
  password: string;
  displayName: string;
  username: string;
}): Promise<void> {
  const verifyResp = await fetch('/api/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: params.email.trim(),
      otp: params.otp.trim(),
    }),
  });
  const verifyData = await verifyResp.json();
  if (!verifyResp.ok) {
    throw new Error(verifyData.message || 'Invalid verification code.');
  }

  const realEmail = params.email.trim();
  const cleanUsername = params.username.trim();
  const cleanDisplayName = params.displayName.trim();

  // Enforce strictly 1 account per email
  try {
    const availResp = await fetch('/api/auth/check-availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: realEmail.toLowerCase(), username: cleanUsername }),
    });
    if (availResp.ok) {
      const availData = (await availResp.json()) as { emailTaken?: boolean; usernameTaken?: boolean };
      if (availData.emailTaken) {
        throw new Error('An account with this email already exists. Please sign in instead.');
      }
      if (availData.usernameTaken) {
        throw new Error('This username is already taken.');
      }
    }
  } catch (err: unknown) {
    const msg = (err as Error)?.message || '';
    if (
      msg.includes('already exists') ||
      msg.includes('already taken')
    ) {
      throw err;
    }
  }

  let credential;
  try {
    credential = await createUserWithEmailAndPassword(auth, realEmail, params.password);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is not enabled in Firebase Console yet. Enable Authentication > Sign-in method > Email/Password in your Firebase Console, or use Continue with Google.'
      );
    }
    if (code === 'auth/email-already-in-use') {
      throw new Error('An account with this email already exists. Please sign in instead.');
    }
    throw err;
  }

  await updateProfile(credential.user, {
    displayName: cleanDisplayName,
  });

  await createCompleteUserProfile({
    uid: credential.user.uid,
    displayName: cleanDisplayName,
    username: cleanUsername,
    email: realEmail,
    emailVerified: true,
    provider: 'password',
    verificationProof: verifyData.verificationProof,
  });
}

export async function loginWithUsernameAndPassword(params: {
  username: string;
  password: string;
  rememberMe: boolean;
}): Promise<void> {
  await setPersistence(auth, params.rememberMe ? browserLocalPersistence : browserSessionPersistence);

  const rawIdentifier = params.username.trim();
  if (!rawIdentifier || !params.password) {
    throw new Error('Invalid username or password.');
  }

  // If the user enters an email address directly, sign in with Firebase Auth directly
  if (rawIdentifier.includes('@') && !rawIdentifier.startsWith('@')) {
    try {
      await signInWithEmailAndPassword(auth, rawIdentifier, params.password);
      return;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        throw new Error('Invalid email or password.');
      }
      if (code === 'auth/too-many-requests') {
        throw new Error('Too many login attempts. Please try again later.');
      }
      throw err;
    }
  }

  const normalizedUsername = rawIdentifier.replace(/^@+/, '').trim();
  const resp = await fetch('/api/auth/login-username', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: normalizedUsername,
      password: params.password,
    }),
  });

  const data = await resp.json();
  if (!resp.ok) {
    const err = new Error(data.message || 'Invalid username or password.') as Error & {
      errorCode?: string;
      email?: string;
      maskedEmail?: string;
    };
    err.errorCode = data.errorCode;
    err.email = data.email;
    err.maskedEmail = data.maskedEmail;
    throw err;
  }

  await signInWithEmailAndPassword(auth, data.email, params.password);
}

export function isDesktopExternalAuthAvailable(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.chatlyDesktop?.isDesktop &&
      window.chatlyDesktop?.startGoogleAuth &&
      window.chatlyDesktop?.onGoogleAuthResult &&
      window.chatlyDesktop?.onGoogleAuthError
  );
}

async function signInWithDesktopSystemBrowser(): Promise<{
  uid: string;
  needsProfileCompletion: boolean;
}> {
  const bridge = window.chatlyDesktop;
  if (
    !bridge?.startGoogleAuth ||
    !bridge?.onGoogleAuthResult ||
    !bridge?.onGoogleAuthError
  ) {
    throw new Error('Desktop browser sign-in bridge is unavailable.');
  }

  await setPersistence(auth, browserLocalPersistence);

  const tokens = await new Promise<{ idToken: string | null; accessToken: string | null }>(
    (resolve, reject) => {
      let settled = false;
      let offResult: (() => void) | undefined;
      let offError: (() => void) | undefined;

      const cleanup = () => {
        window.clearTimeout(timer);
        offResult?.();
        offError?.();
      };

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        bridge.cancelGoogleAuth?.().catch(() => {});
        reject(new Error('Google sign-in timed out. Please try again.'));
      }, 5 * 60 * 1000);

      offResult = bridge.onGoogleAuthResult!((payload) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(payload);
      });

      offError = bridge.onGoogleAuthError!((payload) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(payload?.message || 'Google sign-in was cancelled.'));
      });

      bridge.startGoogleAuth!().catch((err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error('Could not open your browser for sign-in.'));
      });
    }
  );

  if (!tokens.idToken && !tokens.accessToken) {
    throw new Error('Google sign-in did not return valid credentials.');
  }

  const credential = GoogleAuthProvider.credential(
    tokens.idToken || undefined,
    tokens.accessToken || undefined
  );
  const result = await signInWithCredential(auth, credential);
  const existingProfile = await getUserPublicProfile(result.user.uid);
  if (existingProfile) {
    await ensurePrimaryAccountProfile(result.user.uid, existingProfile).catch(() => null);
  }
  return {
    uid: result.user.uid,
    needsProfileCompletion: !existingProfile,
  };
}

export async function signInWithGoogleAccount(): Promise<{
  uid: string;
  needsProfileCompletion: boolean;
}> {
  try {
    if (isDesktopExternalAuthAvailable()) {
      return await signInWithDesktopSystemBrowser();
    }
    const result = await signInWithPopup(auth, googleProvider);
    const existingProfile = await getUserPublicProfile(result.user.uid);
    if (existingProfile) {
      await ensurePrimaryAccountProfile(result.user.uid, existingProfile).catch(() => null);
    }
    return {
      uid: result.user.uid,
      needsProfileCompletion: !existingProfile,
    };
  } catch (err: unknown) {
    const fbErr = err as { code?: string; customData?: { email?: string } };
    if (fbErr.code === 'auth/account-exists-with-different-credential' && fbErr.customData?.email) {
      const methods = await fetchSignInMethodsForEmail(auth, fbErr.customData.email);
      throw new Error(
        `An account already exists with ${fbErr.customData.email} using ${methods.join(', ') || 'password'}. Sign in with your username and password first to keep your account secure.`
      );
    }
    if (fbErr.code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      throw new Error(
        `Domain "${host}" is not authorized in Firebase Authentication yet. Add "${host}" in Firebase Console (Project: ${firebaseConfig.projectId || 'your-project'}) → Authentication → Settings → Authorized domains.`
      );
    }
    if (fbErr.code === 'auth/popup-blocked') {
      throw new Error('The Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.');
    }
    if (fbErr.code === 'auth/operation-not-allowed') {
      throw new Error('Google sign-in is not enabled in Firebase Console. Enable Authentication → Sign-in method → Google.');
    }
    if (fbErr.code === 'auth/popup-closed-by-user') {
      throw new Error('Google sign-in window was closed before completing.');
    }
    throw err;
  }
}

export async function completeGoogleUserSetup(params: {
  displayName: string;
  username: string;
  password: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Your Google session expired. Please sign in with Google again.');
  }

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  const credential = EmailAuthProvider.credential(user.email, params.password);

  const attachOrUpdatePassword = async () => {
    if (hasPasswordProvider) {
      await updatePassword(user, params.password);
      return;
    }
    try {
      await linkWithCredential(user, credential);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/provider-already-linked') {
        await updatePassword(user, params.password);
        return;
      }
      throw err;
    }
  };

  try {
    await attachOrUpdatePassword();
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/requires-recent-login') {
      await reauthenticateWithPopup(user, googleProvider);
      await attachOrUpdatePassword();
    } else if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is not enabled in Firebase Console yet. Enable Authentication → Sign-in method → Email/Password so Google accounts can also set a password.'
      );
    } else {
      throw err;
    }
  }

  await updateProfile(user, {
    displayName: params.displayName.trim(),
  });

  await createCompleteUserProfile({
    uid: user.uid,
    displayName: params.displayName.trim(),
    username: params.username.trim(),
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    provider: 'google.com',
    avatar: user.photoURL || undefined,
  });
}

export function extractResetCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('oobCode=')) {
    try {
      const parsed = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://placeholder.local/${trimmed.replace(/^\/+/, '')}`);
      const code = parsed.searchParams.get('oobCode');
      if (code) return code.trim();
    } catch {
      const match = trimmed.match(/[?&]oobCode=([^&#]+)/);
      if (match?.[1]) {
        try {
          return decodeURIComponent(match[1]).trim();
        } catch {
          return match[1].trim();
        }
      }
    }
  }
  return trimmed;
}

export async function verifyForgotPasswordPair(params: {
  username: string;
  email: string;
}): Promise<{ authEmail: string }> {
  const resp = await fetch('/api/auth/verify-reset-pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: params.username.trim().replace(/^@+/, ''),
      email: params.email.trim().toLowerCase(),
    }),
  });
  let data: { ok?: boolean; authEmail?: string; message?: string } = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok || !data.ok) {
    throw new Error(data.message || 'Username and email do not match.');
  }
  return { authEmail: data.authEmail || params.email.trim() };
}

export async function sendForgotPasswordEmail(email: string): Promise<void> {
  const normalizedEmail = email.trim();
  const actionCodeSettings = {
    url: `${window.location.origin}/reset-password`,
    handleCodeInApp: true,
  };
  try {
    await sendPasswordResetEmail(auth, normalizedEmail, actionCodeSettings);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    // Never reveal whether an email exists in the system
    if (code === 'auth/user-not-found') {
      return;
    }
    // If current origin isn't allowlisted in Authorized Domains yet, retry with Firebase's default reset link
    if (
      code === 'auth/unauthorized-continue-uri' ||
      code === 'auth/invalid-continue-uri' ||
      code === 'auth/missing-continue-uri'
    ) {
      try {
        await sendPasswordResetEmail(auth, normalizedEmail);
        return;
      } catch (fallbackErr: unknown) {
        const fbCode = (fallbackErr as { code?: string })?.code;
        if (fbCode === 'auth/user-not-found') {
          return;
        }
        if (fbCode === 'auth/invalid-email') {
          throw new Error('Please enter a valid email address.');
        }
        if (fbCode === 'auth/too-many-requests') {
          throw new Error('Too many requests. Please wait a few minutes and try again.');
        }
        throw fallbackErr;
      }
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Please enter a valid email address.');
    }
    if (code === 'auth/too-many-requests') {
      throw new Error('Too many requests. Please wait a few minutes and try again.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error while sending reset email. Please check your connection and try again.');
    }
    throw err;
  }
}

export async function verifyResetCode(rawCode: string): Promise<string> {
  const code = extractResetCode(rawCode);
  if (!code) {
    throw new Error('Please enter a valid reset code or link.');
  }
  return verifyPasswordResetCode(auth, code);
}

export async function completePasswordReset(rawCode: string, newPassword: string): Promise<void> {
  const code = extractResetCode(rawCode);
  await confirmPasswordReset(auth, code, newPassword);
}

export async function completePasswordResetAndSignIn(params: {
  oobCode: string;
  newPassword: string;
  email?: string;
}): Promise<{
  email: string;
  signedIn: boolean;
  needsProfileCompletion: boolean;
  signInError?: string;
}> {
  const code = extractResetCode(params.oobCode);
  if (!code) {
    throw new Error('Please enter the reset code or link from your email.');
  }

  // Always resolve the authoritative email associated with the reset code from Firebase Auth
  const resolvedEmail = await verifyPasswordResetCode(auth, code);
  await confirmPasswordReset(auth, code, params.newPassword);

  try {
    await setPersistence(auth, browserLocalPersistence);
    const cred = await signInWithEmailAndPassword(auth, resolvedEmail, params.newPassword);
    let needsProfileCompletion = false;
    try {
      const existingProfile = await getUserPublicProfile(cred.user.uid);
      needsProfileCompletion = !existingProfile;
    } catch {
      needsProfileCompletion = false;
    }
    return {
      email: resolvedEmail,
      signedIn: true,
      needsProfileCompletion,
    };
  } catch (signInErr: unknown) {
    return {
      email: resolvedEmail,
      signedIn: false,
      needsProfileCompletion: false,
      signInError: (signInErr as Error).message,
    };
  }
}

export async function changeCurrentPassword(currentPassword: string, newPassword: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('You must be signed in with an email/password account to change password.');
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

export async function sendPasswordResetOtp(params: {
  username: string;
  email: string;
}): Promise<{ maskedEmail: string; cooldownSeconds: number; expiresInSeconds: number }> {
  const resp = await fetch('/api/auth/send-password-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'forgot',
      username: params.username.trim().replace(/^@+/, ''),
      email: params.email.trim().toLowerCase(),
    }),
  });
  let data: {
    maskedEmail?: string;
    cooldownSeconds?: number;
    expiresInSeconds?: number;
    message?: string;
    errorCode?: string;
    retryAfterSeconds?: number;
  } = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok) {
    const err = new Error(data.message || 'Could not send 6-digit verification code.') as Error & {
      errorCode?: string;
      retryAfterSeconds?: number;
    };
    err.errorCode = data.errorCode;
    err.retryAfterSeconds = data.retryAfterSeconds;
    throw err;
  }
  return {
    maskedEmail: data.maskedEmail || params.email.trim(),
    cooldownSeconds: data.cooldownSeconds || 120,
    expiresInSeconds: data.expiresInSeconds || 900,
  };
}

export async function resetPasswordWithOtp(params: {
  username: string;
  email: string;
  otp: string;
  newPassword: string;
}): Promise<void> {
  const resp = await fetch('/api/auth/reset-password-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: params.username.trim().replace(/^@+/, ''),
      email: params.email.trim().toLowerCase(),
      otp: params.otp.trim(),
      newPassword: params.newPassword,
    }),
  });
  let data: { ok?: boolean; message?: string; errorCode?: string } = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok || !data.ok) {
    const err = new Error(data.message || 'Could not reset password.') as Error & {
      errorCode?: string;
    };
    err.errorCode = data.errorCode;
    throw err;
  }
}

export async function sendChangePasswordOtp(): Promise<{
  maskedEmail: string;
  cooldownSeconds: number;
  expiresInSeconds: number;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const idToken = await user.getIdToken();
  const resp = await fetch('/api/auth/send-password-otp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ mode: 'change' }),
  });
  let data: {
    maskedEmail?: string;
    cooldownSeconds?: number;
    expiresInSeconds?: number;
    message?: string;
    errorCode?: string;
    retryAfterSeconds?: number;
  } = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok) {
    const err = new Error(data.message || 'Could not send 6-digit verification code.') as Error & {
      errorCode?: string;
      retryAfterSeconds?: number;
    };
    err.errorCode = data.errorCode;
    err.retryAfterSeconds = data.retryAfterSeconds;
    throw err;
  }
  return {
    maskedEmail: data.maskedEmail || user.email || '',
    cooldownSeconds: data.cooldownSeconds || 120,
    expiresInSeconds: data.expiresInSeconds || 900,
  };
}

export async function changePasswordWithOtp(params: {
  otp: string;
  newPassword: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const idToken = await user.getIdToken();
  const resp = await fetch('/api/auth/change-password-otp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      otp: params.otp.trim(),
      newPassword: params.newPassword,
    }),
  });
  let data: { ok?: boolean; customToken?: string; message?: string; errorCode?: string } = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok || !data.ok) {
    const err = new Error(data.message || 'Could not update password.') as Error & {
      errorCode?: string;
    };
    err.errorCode = data.errorCode;
    throw err;
  }
  if (data.customToken) {
    await signInWithCustomToken(auth, data.customToken);
  } else {
    await user.reload().catch(() => {});
  }
}

export interface LogoutOptions {
  clearLocalData?: boolean;
}

export async function logoutCurrentUser(options?: LogoutOptions): Promise<void> {
  const clearLocalData = Boolean(options?.clearLocalData);
  const uid = auth.currentUser?.uid;
  if (uid) {
    if (!clearLocalData) {
      markDeviceLoggedOut(uid);
    }
    await Promise.allSettled([
      setPresenceStatus(uid, false),
      removeCurrentDeviceSession(uid),
    ]);
  }

  if (clearLocalData) {
    clearResolvedMediaMemoryCache();

    const tasks: Promise<unknown>[] = [clearLocalMediaVault()];
    if (uid) {
      tasks.push(clearLocalMessageVault(uid));
    }
    if (typeof caches !== 'undefined') {
      tasks.push(
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => {})
      );
    }
    if (typeof window !== 'undefined' && typeof window.chatlyDesktop?.clearCache === 'function') {
      tasks.push(window.chatlyDesktop.clearCache().catch(() => {}));
    }
    await Promise.allSettled(tasks);

    if (typeof window !== 'undefined') {
      try {
        const isDesktop = Boolean(window.chatlyDesktop?.isDesktop);
        const toRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i) || '';
          if (
            (uid && k.startsWith(`chatly_device_sync_state_${uid}_`)) ||
            (uid && k.startsWith(`chatly_new_session_flag_${uid}_`)) ||
            (uid && k.startsWith(`chatly_device_logout_at_${uid}_`)) ||
            k.startsWith('chatly_draft_') ||
            k.startsWith('chatly_media_') ||
            (!isDesktop && k === 'chatly_device_session_id')
          ) {
            toRemove.push(k);
          }
        }
        toRemove.forEach((k) => window.localStorage.removeItem(k));
      } catch {
        // ignore storage errors
      }
      try {
        if (!window.chatlyDesktop?.isDesktop) {
          window.sessionStorage.removeItem('chatly_device_session_id');
        }
      } catch {
        // ignore sessionStorage errors
      }
    }
  }

  await signOut(auth);
}

export async function reauthenticateCurrentUserForPinReset(password?: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('No active session found. Please sign in again.');
  }

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  const hasGoogleProvider = user.providerData.some((p) => p.providerId === 'google.com');

  if (password && password.length > 0 && hasPasswordProvider && user.email) {
    const credential = EmailAuthProvider.credential(user.email, password);
    await reauthenticateWithCredential(user, credential);
    return;
  }

  if (hasGoogleProvider) {
    if (isDesktopExternalAuthAvailable()) {
      const bridge = window.chatlyDesktop;
      const tokens = await new Promise<{ idToken: string | null; accessToken: string | null }>(
        (resolve, reject) => {
          let settled = false;
          let offResult: (() => void) | undefined;
          let offError: (() => void) | undefined;

          const cleanup = () => {
            window.clearTimeout(timer);
            offResult?.();
            offError?.();
          };

          const timer = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            bridge?.cancelGoogleAuth?.().catch(() => {});
            reject(new Error('Google verification timed out. Please try again.'));
          }, 5 * 60 * 1000);

          offResult = bridge?.onGoogleAuthResult?.((payload) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(payload);
          });

          offError = bridge?.onGoogleAuthError?.((payload) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(payload?.message || 'Google verification was cancelled.'));
          });

          bridge?.startGoogleAuth?.().catch((err: unknown) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err instanceof Error ? err : new Error('Could not open browser for verification.'));
          });
        }
      );

      if (!tokens.idToken && !tokens.accessToken) {
        throw new Error('Google verification did not return valid credentials.');
      }

      const credential = GoogleAuthProvider.credential(
        tokens.idToken || undefined,
        tokens.accessToken || undefined
      );
      await reauthenticateWithCredential(user, credential);
      return;
    }

    await reauthenticateWithPopup(user, googleProvider);
    return;
  }

  throw new Error('Please enter your account password to verify your identity.');
}

