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
import {
  ensurePrimaryAccountProfile,
  listAccountProfiles,
} from '../users/accountProfilesService';
import { getActiveProfileId } from '../users/activeProfile';
import type { AccountProfile, EmailLinkedAccount } from '../../types/chatly';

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

export function buildPlusAliasEmail(realEmail: string, username: string, suffix = ''): string {
  const base = baseEmailOf(realEmail);
  const atIdx = base.lastIndexOf('@');
  if (atIdx <= 0) return base;
  const local = base.slice(0, atIdx);
  const domain = base.slice(atIdx + 1);
  const safeUser = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20);
  const tag = `${safeUser || 'acct'}${suffix}`;
  return `${local}+${tag}@${domain}`;
}

export async function fetchAccountsByEmail(): Promise<EmailLinkedAccount[]> {
  const user = auth.currentUser;
  if (!user) return [];
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/auth/accounts-by-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      console.warn('accounts-by-email failed with HTTP', resp.status);
      return [];
    }
    const data = (await resp.json()) as { accounts?: EmailLinkedAccount[] };
    return Array.isArray(data.accounts) ? data.accounts : [];
  } catch (err) {
    console.warn('accounts-by-email request error:', (err as Error)?.message || 'unknown');
    return [];
  } finally {
    window.clearTimeout(timer);
  }
}

export const GOOGLE_PICKER_PENDING_KEY = 'chatly_pending_google_picker';

export function hasGooglePickerPending(): boolean {
  try {
    return sessionStorage.getItem(GOOGLE_PICKER_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGooglePickerPending(pending: boolean): void {
  try {
    if (pending) {
      sessionStorage.setItem(GOOGLE_PICKER_PENDING_KEY, '1');
    } else {
      sessionStorage.removeItem(GOOGLE_PICKER_PENDING_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function switchToLinkedAccountWithoutPassword(targetUid: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const idToken = await user.getIdToken();
  const resp = await fetch('/api/auth/switch-account', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ targetUid }),
  });
  let data: { customToken?: string; message?: string; errorCode?: string } = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok || !data.customToken) {
    const err = new Error(
      data.message || 'Passwordless switching is not enabled for this account.'
    ) as Error & { errorCode?: string };
    err.errorCode = data.errorCode;
    throw err;
  }
  setGooglePickerPending(false);
  await signInWithCustomToken(auth, data.customToken);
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

  // Check if the real email is already registered to another independent account
  let useAlias = false;
  try {
    const availResp = await fetch('/api/auth/check-availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: realEmail.toLowerCase() }),
    });
    if (availResp.ok) {
      const availData = (await availResp.json()) as { emailTaken?: boolean };
      useAlias = Boolean(availData.emailTaken);
    }
  } catch {
    useAlias = false;
  }

  let authEmail = useAlias ? buildPlusAliasEmail(realEmail, cleanUsername) : realEmail;
  let credential;
  try {
    credential = await createUserWithEmailAndPassword(auth, authEmail, params.password);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password sign-in is not enabled in Firebase Console yet. Enable Authentication > Sign-in method > Email/Password in your Firebase Console, or use Continue with Google.'
      );
    }
    if (code === 'auth/email-already-in-use') {
      // Retry with a plus-addressed alias so multiple independent accounts can share one real email
      const suffix = authEmail === realEmail ? '' : String(Math.floor(100 + Math.random() * 900));
      authEmail = buildPlusAliasEmail(realEmail, cleanUsername, suffix);
      try {
        credential = await createUserWithEmailAndPassword(auth, authEmail, params.password);
      } catch (retryErr: unknown) {
        const retryCode = (retryErr as { code?: string })?.code;
        if (retryCode === 'auth/email-already-in-use') {
          authEmail = buildPlusAliasEmail(
            realEmail,
            cleanUsername,
            Math.random().toString(36).slice(2, 6)
          );
          credential = await createUserWithEmailAndPassword(auth, authEmail, params.password);
        } else {
          throw retryErr;
        }
      }
    } else {
      throw err;
    }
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

export type LoginOutcome =
  | { status: 'signed_in' }
  | { status: 'multiple'; accounts: EmailLinkedAccount[] };

export async function loginWithUsernameAndPassword(params: {
  username: string;
  password: string;
  rememberMe: boolean;
  targetUid?: string;
}): Promise<LoginOutcome> {
  await setPersistence(auth, params.rememberMe ? browserLocalPersistence : browserSessionPersistence);

  const rawIdentifier = params.username.trim();
  if (!rawIdentifier || !params.password) {
    throw new Error('Invalid username or password.');
  }

  // If the user enters an email address directly, check all accounts sharing that email + matching password
  if (rawIdentifier.includes('@') && !rawIdentifier.startsWith('@')) {
    let backendFallback = false;
    try {
      const resp = await fetch('/api/auth/login-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rawIdentifier,
          password: params.password,
          ...(params.targetUid ? { targetUid: params.targetUid } : {}),
        }),
      });
      if (resp.status === 404 || resp.status === 500 || resp.status === 502 || resp.status === 503) {
        backendFallback = true;
      } else {
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          mode?: 'single' | 'multiple';
          email?: string;
          maskedEmail?: string;
          errorCode?: string;
          message?: string;
          accounts?: EmailLinkedAccount[];
        };
        if (!resp.ok) {
          const err = new Error(data.message || 'Invalid email or password.') as Error & {
            errorCode?: string;
            email?: string;
            maskedEmail?: string;
          };
          err.errorCode = data.errorCode;
          err.email = data.email;
          err.maskedEmail = data.maskedEmail;
          throw err;
        }
        if (data.mode === 'multiple' && Array.isArray(data.accounts) && data.accounts.length >= 2) {
          return { status: 'multiple', accounts: data.accounts };
        }
        if (data.email) {
          await signInWithEmailAndPassword(auth, data.email, params.password);
          return { status: 'signed_in' };
        }
        backendFallback = true;
      }
    } catch (err: unknown) {
      if ((err as Error & { errorCode?: string })?.errorCode) throw err;
      const msg = (err as Error)?.message || '';
      if (
        msg === 'Invalid email or password.' ||
        msg.includes('Too many login attempts')
      ) {
        throw err;
      }
      backendFallback = true;
    }

    if (backendFallback) {
      try {
        await signInWithEmailAndPassword(auth, rawIdentifier, params.password);
        return { status: 'signed_in' };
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
  return { status: 'signed_in' };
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
  needsProfilePicker: boolean;
  profiles: AccountProfile[];
  emailAccounts: EmailLinkedAccount[];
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
  setGooglePickerPending(true);
  const result = await signInWithCredential(auth, credential);
  const existingProfile = await getUserPublicProfile(result.user.uid);
  let profiles: AccountProfile[] = [];
  if (existingProfile) {
    await ensurePrimaryAccountProfile(result.user.uid, existingProfile).catch(() => null);
    profiles = await listAccountProfiles(result.user.uid);
  }
  const emailAccounts = await fetchAccountsByEmail();
  const distinctUids = new Set<string>([
    ...profiles.map((p) => p.profileId),
    ...emailAccounts.map((a) => a.uid),
  ]);
  const needsProfilePicker = distinctUids.size >= 2;
  if (!needsProfilePicker) {
    setGooglePickerPending(false);
  }
  return {
    uid: result.user.uid,
    needsProfileCompletion: !existingProfile,
    needsProfilePicker,
    profiles,
    emailAccounts,
  };
}

export async function signInWithGoogleAccount(): Promise<{
  uid: string;
  needsProfileCompletion: boolean;
  needsProfilePicker: boolean;
  profiles: AccountProfile[];
  emailAccounts: EmailLinkedAccount[];
}> {
  try {
    if (isDesktopExternalAuthAvailable()) {
      return await signInWithDesktopSystemBrowser();
    }
    setGooglePickerPending(true);
    const result = await signInWithPopup(auth, googleProvider);
    const existingProfile = await getUserPublicProfile(result.user.uid);
    let profiles: AccountProfile[] = [];
    if (existingProfile) {
      await ensurePrimaryAccountProfile(result.user.uid, existingProfile).catch(() => null);
      profiles = await listAccountProfiles(result.user.uid);
    }
    const emailAccounts = await fetchAccountsByEmail();
    const distinctUids = new Set<string>([
      ...profiles.map((p) => p.profileId),
      ...emailAccounts.map((a) => a.uid),
    ]);
    const needsProfilePicker = distinctUids.size >= 2;
    if (!needsProfilePicker) {
      setGooglePickerPending(false);
    }
    return {
      uid: result.user.uid,
      needsProfileCompletion: !existingProfile,
      needsProfilePicker,
      profiles,
      emailAccounts,
    };
  } catch (err: unknown) {
    setGooglePickerPending(false);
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

export async function logoutCurrentUser(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (uid) {
    const activeId = getActiveProfileId(uid);
    const tasks: Array<Promise<unknown>> = [
      setPresenceStatus(uid, false),
      removeCurrentDeviceSession(uid),
    ];
    if (activeId && activeId !== uid) {
      tasks.push(setPresenceStatus(activeId, false));
      tasks.push(removeCurrentDeviceSession(activeId));
    }
    await Promise.allSettled(tasks);
  }
  setGooglePickerPending(false);
  await signOut(auth);
}
