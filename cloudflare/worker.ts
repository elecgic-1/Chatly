import firebaseConfig from '../firebase-applet-config.json';
import { version as desktopPkgVersion } from '../desktop/package.json';
import desktopBuildInfo from '../desktop/build-info.json';
import desktopBuildHistory from '../desktop/build-history.json';
import {
  HISTORICAL_DESKTOP_BUILDS,
  inferVersionFromBuildCode,
} from '../src/constants/desktopBuildsArchive.ts';

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list?(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{
    keys: Array<{ name: string }>;
    list_complete: boolean;
    cursor?: string;
  }>;
}

export interface FetcherLike {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface Env {
  ASSETS: FetcherLike;
  CHATLY_KV?: KVNamespaceLike;
  OTP_SIGNING_SECRET?: string;
  GMAIL_RELAY_URL?: string;
  GMAIL_RELAY_SECRET?: string;
  RESEND_API_KEY?: string;
  SENDGRID_API_KEY?: string;
  EMAIL_FROM?: string;
  TURN_URL?: string;
  TURN_USERNAME?: string;
  TURN_CREDENTIAL?: string;
  GITHUB_RELEASE_REPO?: string;
  GITHUB_TOKEN?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_WEB_API_KEY?: string;
  FIREBASE_DATABASE_ID?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  B2_KEY_ID?: string;
  B2_APPLICATION_KEY?: string;
  B2_BUCKET_NAME?: string;
  B2_BUCKET_ID?: string;
}

interface DirectoryEntry {
  uid: string;
  username?: string;
  usernameLowercase: string;
  email: string;
  authEmail?: string;
  displayName?: string;
  avatar?: string;
  emailVerified: boolean;
  provider: string;
  updatedAt: number;
}

type OtpPurpose = 'register' | 'verify' | 'reset' | 'change_password';

interface OtpRecord {
  emailLower: string;
  otpHash: string;
  salt: string;
  purpose: OtpPurpose;
  targetUid?: string;
  expiresAt: number;
  used: boolean;
  attempts: number;
  lastSentAt: number;
  sendTimestamps: number[];
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

interface VerifiedUser {
  uid: string;
  email?: string;
  email_verified?: boolean;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface LinkPreviewPayload {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string;
  siteName: string;
  isVideo: boolean;
  videoId?: string;
  isShort?: boolean;
}

const OTP_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 120 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const MAX_OTP_SENDS_PER_HOUR = 6;
const LINK_PREVIEW_TTL_SEC = 30 * 60;
const LINK_PREVIEW_NEG_TTL_SEC = 2 * 60;
const LINK_PREVIEW_MAX_BYTES = 512 * 1024;
const LINK_PREVIEW_TIMEOUT_MS = 5000;
const LINK_PREVIEW_MAX_REDIRECTS = 3;
const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Short-lived per-isolate caches (primary persistent state lives in CHATLY_KV)
let cachedJwks: { keys: JwkKey[]; expiresAt: number } | null = null;
const memoryRateLimits = new Map<string, RateLimitBucket>();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

function getFirebaseMeta(env: Env) {
  return {
    projectId: (env.FIREBASE_PROJECT_ID || firebaseConfig.projectId || '').trim(),
    apiKey: (env.FIREBASE_WEB_API_KEY || firebaseConfig.apiKey || '').trim(),
    databaseId: (env.FIREBASE_DATABASE_ID || firebaseConfig.firestoreDatabaseId || '(default)').trim(),
  };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecodeToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

interface FirebaseServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
}

function parseFirebaseServiceAccount(env: Env): FirebaseServiceAccount | null {
  const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirebaseServiceAccount>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.includes('@') &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('PRIVATE KEY')
    ) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key,
        project_id: typeof parsed.project_id === 'string' ? parsed.project_id.trim() : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function importServiceAccountPrivateKey(privateKeyPem: string): Promise<CryptoKey> {
  const pem = privateKeyPem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(pem);
  const der = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    der[i] = binary.charCodeAt(i);
  }
  return crypto.subtle.importKey(
    'pkcs8',
    der.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function signJwtWithServiceAccount(
  sa: FirebaseServiceAccount,
  payload: Record<string, unknown>
): Promise<string> {
  const key = await importServiceAccountPrivateKey(sa.private_key);
  const headerB64 = base64UrlEncodeBytes(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payloadB64 = base64UrlEncodeBytes(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

async function signFirebaseCustomToken(
  sa: FirebaseServiceAccount,
  uid: string
): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  return signJwtWithServiceAccount(sa, {
    iss: sa.client_email,
    sub: sa.client_email,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat,
    exp: iat + 3600,
    uid,
  });
}

let cachedAdminToken: { token: string; clientEmail: string; expMs: number } | null = null;

async function getFirebaseAdminAccessToken(sa: FirebaseServiceAccount): Promise<string> {
  if (
    cachedAdminToken &&
    cachedAdminToken.clientEmail === sa.client_email &&
    cachedAdminToken.expMs > Date.now() + 60_000
  ) {
    return cachedAdminToken.token;
  }

  const iat = Math.floor(Date.now() / 1000);
  const assertion = await signJwtWithServiceAccount(sa, {
    iss: sa.client_email,
    sub: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    iat,
    exp: iat + 3600,
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(assertion)}`,
  });
  if (!resp.ok) {
    throw new Error(`OAuth token exchange failed (${resp.status})`);
  }
  const json = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('OAuth token response did not contain an access token.');
  }
  const ttlMs = Math.max(60, Number(json.expires_in || 3600)) * 1000;
  cachedAdminToken = {
    token: json.access_token,
    clientEmail: sa.client_email,
    expMs: Date.now() + ttlMs - 120_000,
  };
  return json.access_token;
}

async function updateFirebaseUserPassword(
  env: Env,
  sa: FirebaseServiceAccount,
  uid: string,
  newPassword: string
): Promise<void> {
  const projectId = getFirebaseMeta(env).projectId || sa.project_id || '';
  if (!projectId) {
    throw new Error('Firebase project ID is not configured.');
  }
  const accessToken = await getFirebaseAdminAccessToken(sa);
  const resp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localId: uid,
        password: newPassword,
      }),
    }
  );
  if (!resp.ok) {
    let errDetail = `Firebase Auth update failed (${resp.status})`;
    try {
      const errJson = (await resp.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) {
        errDetail = errJson.error.message;
      }
    } catch {
      // ignore parse error
    }
    throw new Error(errDetail);
  }
}

function validateServerPasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (password.length > 128) {
    return 'Password must not exceed 128 characters.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include uppercase, lowercase, and a number.';
  }
  return null;
}

function randomOtp6(): string {
  // Rejection sampling to avoid modulo bias
  const max = 900000;
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return String(100000 + (val % max));
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return new Uint8Array(sig);
}

async function hashOtp(secret: string, otp: string, salt: string): Promise<string> {
  return bytesToHex(await hmacSha256(secret, `${salt}:${otp}`));
}

async function signProofToken(
  secret: string,
  payload: { email: string; purpose: string; verifiedAt: number }
): Promise<string> {
  const body = base64UrlEncodeBytes(encoder.encode(JSON.stringify(payload)));
  const sig = base64UrlEncodeBytes(await hmacSha256(secret, body));
  return `${body}.${sig}`;
}

async function verifyProofToken(
  secret: string,
  token: string,
  expectedEmail: string,
  expectedPurposes?: OtpPurpose[]
): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [body, sig] = parts;
  const expectedSig = base64UrlEncodeBytes(await hmacSha256(secret, body));
  if (!timingSafeEqualStr(sig, expectedSig)) return false;
  try {
    const parsed = JSON.parse(decoder.decode(base64UrlDecodeToBytes(body))) as {
      email?: string;
      purpose?: string;
      verifiedAt?: number;
    };
    if (
      expectedPurposes &&
      expectedPurposes.length > 0 &&
      (typeof parsed.purpose !== 'string' || !expectedPurposes.includes(parsed.purpose as OtpPurpose))
    ) {
      return false;
    }
    const ageMs = Date.now() - Number(parsed.verifiedAt || 0);
    return (
      typeof parsed.email === 'string' &&
      parsed.email.toLowerCase() === expectedEmail.toLowerCase() &&
      ageMs >= 0 &&
      ageMs <= OTP_TTL_MS
    );
  } catch {
    return false;
  }
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

async function checkRateLimit(
  env: Env,
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<boolean> {
  const now = Date.now();
  if (env.CHATLY_KV) {
    const kvKey = `rl:${key}`;
    try {
      const raw = await env.CHATLY_KV.get(kvKey);
      let bucket: RateLimitBucket | null = raw ? (JSON.parse(raw) as RateLimitBucket) : null;
      if (!bucket || now > bucket.resetAt) {
        bucket = { count: 1, resetAt: now + windowMs };
      } else {
        if (bucket.count >= maxRequests) return false;
        bucket.count += 1;
      }
      const ttlSec = Math.max(60, Math.ceil((bucket.resetAt - now) / 1000));
      await env.CHATLY_KV.put(kvKey, JSON.stringify(bucket), { expirationTtl: ttlSec });
      return true;
    } catch {
      // Fall through to per-isolate memory limiter if KV is temporarily unavailable
    }
  }

  const bucket = memoryRateLimits.get(key);
  if (!bucket || now > bucket.resetAt) {
    memoryRateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) return false;
  bucket.count += 1;
  return true;
}

async function getGoogleJwks(): Promise<JwkKey[]> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const resp = await fetch(GOOGLE_JWKS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase JWKS (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) * 1000 : 3600 * 1000;
  const data = (await resp.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedJwks = { keys, expiresAt: now + maxAgeMs };
  return keys;
}

async function verifyBearerToken(request: Request, env: Env): Promise<VerifiedUser | null> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const { projectId } = getFirebaseMeta(env);
  if (!projectId || projectId === 'remixed-project-id') return null;

  try {
    const header = JSON.parse(decoder.decode(base64UrlDecodeToBytes(parts[0]))) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(decoder.decode(base64UrlDecodeToBytes(parts[1]))) as {
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) return null;

    let keys = await getGoogleJwks();
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      cachedJwks = null;
      keys = await getGoogleJwks();
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlDecodeToBytes(parts[2]);
    const signedData = encoder.encode(`${parts[0]}.${parts[1]}`);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBytes, signedData);
    if (!ok) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      email_verified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

async function readJsonBody(request: Request, maxBytes = 64 * 1024): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (contentLength > maxBytes) return null;
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function getClientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
}

function requireKv(env: Env): KVNamespaceLike | null {
  return env.CHATLY_KV || null;
}

function kvDirPrefix(env: Env): string {
  const { projectId, databaseId } = getFirebaseMeta(env);
  const safeProject = (projectId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDb = (databaseId || '(default)').replace(/[^a-zA-Z0-9_-]/g, '_');
  if (
    safeProject === 'kinetic-fx-kj1d7' &&
    safeDb === 'ai-studio-07ca2f81-9424-4077-bccc-6451a4467a1f'
  ) {
    return '';
  }
  return `p:${safeProject}:${safeDb}:`;
}

async function getDirEntry(
  kv: KVNamespaceLike,
  usernameLower: string,
  prefix = ''
): Promise<DirectoryEntry | null> {
  const raw = await kv.get(`${prefix}dir:${usernameLower}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DirectoryEntry;
  } catch {
    return null;
  }
}

async function getEmailOwner(
  kv: KVNamespaceLike,
  emailLower: string,
  prefix = ''
): Promise<string | null> {
  return kv.get(`${prefix}email:${emailLower}`);
}

function baseEmailOf(email: string): string {
  const clean = email.trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const plusIdx = local.indexOf('+');
  const baseLocal = plusIdx > 0 ? local.slice(0, plusIdx) : local;
  return `${baseLocal}@${domain}`;
}

function canonicalEmailKey(email: string): string {
  const base = baseEmailOf(email);
  const atIdx = base.lastIndexOf('@');
  if (atIdx <= 0) return base;
  let local = base.slice(0, atIdx);
  let domain = base.slice(atIdx + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

async function getEmailAccounts(
  kv: KVNamespaceLike,
  baseEmailLower: string,
  prefix = ''
): Promise<string[]> {
  const raw = await kv.get(`${prefix}email_accounts:${baseEmailLower}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function addEmailAccount(
  kv: KVNamespaceLike,
  baseEmailLower: string,
  usernameLower: string,
  prefix = ''
): Promise<void> {
  const set = new Set(await getEmailAccounts(kv, baseEmailLower, prefix));
  set.add(usernameLower);
  await kv.put(`${prefix}email_accounts:${baseEmailLower}`, JSON.stringify(Array.from(set)));
}

async function removeEmailAccount(
  kv: KVNamespaceLike,
  baseEmailLower: string,
  usernameLower: string,
  prefix = ''
): Promise<void> {
  const list = await getEmailAccounts(kv, baseEmailLower, prefix);
  const next = list.filter((u) => u !== usernameLower);
  if (next.length === 0) {
    await kv.delete(`${prefix}email_accounts:${baseEmailLower}`);
  } else if (next.length !== list.length) {
    await kv.put(`${prefix}email_accounts:${baseEmailLower}`, JSON.stringify(next));
  }
}

async function getUidUsernames(
  kv: KVNamespaceLike,
  uid: string,
  prefix = ''
): Promise<string[]> {
  const raw = await kv.get(`${prefix}uid_dirs:${uid}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function sendOtpEmail(
  env: Env,
  toEmail: string,
  otpCode: string,
  displayName: string,
  purpose: OtpPurpose = 'register'
): Promise<{ ok: boolean; error?: string }> {
  const gmailRelayUrl = env.GMAIL_RELAY_URL?.trim();
  const gmailRelaySecret = env.GMAIL_RELAY_SECRET?.trim();
  const resendKey = env.RESEND_API_KEY?.trim();
  const sendgridKey = env.SENDGRID_API_KEY?.trim();
  const fromAddress = env.EMAIL_FROM?.trim() || 'EChatly <onboarding@resend.dev>';

  const safeDisplayName = displayName.replace(/[<>&"']/g, '').slice(0, 60) || 'there';
  const subject =
    purpose === 'reset'
      ? `${otpCode} is your EChatly password reset code`
      : purpose === 'change_password'
        ? `${otpCode} is your EChatly password change code`
        : `${otpCode} is your EChatly verification code`;
  const heading =
    purpose === 'reset'
      ? 'Reset your password'
      : purpose === 'change_password'
        ? 'Confirm password change'
        : 'Verify your email address';
  const introText =
    purpose === 'reset'
      ? `Hi ${safeDisplayName}, use the 6-digit verification code below to reset your EChatly password. This code expires in 15 minutes.`
      : purpose === 'change_password'
        ? `Hi ${safeDisplayName}, use the 6-digit verification code below to set or update your EChatly password. This code expires in 15 minutes.`
        : `Hi ${safeDisplayName}, use the 6-digit verification code below to finish setting up your EChatly account. This code expires in 15 minutes.`;
  const plainText = introText.replace('use the 6-digit verification code below', `your code is ${otpCode} — use it`);
  const htmlContent = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <div style="font-size: 22px; font-weight: 700; color: #2563EB; letter-spacing: -0.02em; margin-bottom: 16px;">EChatly</div>
      <h1 style="font-size: 20px; font-weight: 600; color: #0f172a; margin: 0 0 8px;">${heading}</h1>
      <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px;">
        ${introText}
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; text-align: center; margin-bottom: 24px;">
        <span style="font-family: 'JetBrains Mono', monospace; font-size: 32px; font-weight: 700; letter-spacing: 0.28em; color: #0f172a;">${otpCode}</span>
      </div>
      <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin: 0;">
        If you did not request this code, you can safely ignore this email. Never share this code with anyone.
      </p>
    </div>
  `;

  if (gmailRelayUrl) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(gmailRelayUrl);
    } catch {
      return { ok: false, error: 'GMAIL_RELAY_URL is not a valid URL.' };
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return { ok: false, error: 'GMAIL_RELAY_URL must use http or https.' };
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (gmailRelaySecret) {
      headers.Authorization = `Bearer ${gmailRelaySecret}`;
      headers['x-relay-secret'] = gmailRelaySecret;
    }
    const resp = await fetch(parsedUrl.toString(), {
      method: 'POST',
      redirect: 'follow',
      headers,
      body: JSON.stringify({
        to: toEmail,
        subject,
        html: htmlContent,
        htmlBody: htmlContent,
        text: plainText,
        body: plainText,
        from: fromAddress,
      }),
    });
    const rawText = await resp.text();
    if (!resp.ok) {
      return { ok: false, error: `Gmail Relay error (${resp.status})` };
    }
    try {
      const json = JSON.parse(rawText) as { ok?: boolean; success?: boolean; error?: string };
      if (json && (json.ok === false || json.success === false || json.error)) {
        return { ok: false, error: `Gmail Relay error: ${json.error || 'Relay rejected request'}` };
      }
    } catch {
      // Non-JSON 2xx from Apps Script/relay is acceptable
    }
    return { ok: true };
  }

  if (resendKey) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: fromAddress, to: [toEmail], subject, html: htmlContent }),
    });
    if (!resp.ok) {
      return { ok: false, error: `Resend API error (${resp.status})` };
    }
    return { ok: true };
  }

  if (sendgridKey) {
    const emailOnly = fromAddress.includes('<') ? fromAddress.match(/<(.+)>/)?.[1] || fromAddress : fromAddress;
    const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sendgridKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: toEmail }] }],
        from: { email: emailOnly, name: 'EChatly' },
        subject,
        content: [{ type: 'text/html', value: htmlContent }],
      }),
    });
    if (!resp.ok) {
      return { ok: false, error: `SendGrid API error (${resp.status})` };
    }
    return { ok: true };
  }

  return { ok: false, error: 'EMAIL_PROVIDER_NOT_CONFIGURED' };
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

function isIpv6Literal(host: string): boolean {
  return host.includes(':');
}

function isPrivateOrReservedIpv6(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length);
    return isIpv4Literal(mapped) ? isPrivateOrReservedIpv4(mapped) : true;
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true;
  }
  if (lower.startsWith('ff')) return true;
  return false;
}

function validatePublicHttpUrl(raw: string): URL | null {
  if (!raw || raw.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return null;
  }
  if (isIpv4Literal(host)) {
    return isPrivateOrReservedIpv4(host) ? null : parsed;
  }
  if (isIpv6Literal(host)) {
    return isPrivateOrReservedIpv6(host) ? null : parsed;
  }
  if (!host.includes('.')) return null;
  return parsed;
}

function sanitizeExternalUrl(raw: string, baseUrl?: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return '';
    if (resolved.username || resolved.password) return '';
    return resolved.toString();
  } catch {
    return '';
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function parseHtmlMeta(html: string) {
  const metaValues = new Map<string, string>();
  const metaTagRegex = /<meta\b[^>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = metaTagRegex.exec(html)) !== null) {
    const tag = tagMatch[0];
    const attrRegex = /([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let key = '';
    let content = '';
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(tag)) !== null) {
      const name = attrMatch[1].toLowerCase();
      const val = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (name === 'property' || name === 'name') key = val.toLowerCase().trim();
      if (name === 'content') content = val;
    }
    if (key && content && !metaValues.has(key)) {
      metaValues.set(key, decodeHtmlEntities(content));
    }
  }

  let docTitle = '';
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    docTitle = decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' '));
  }

  return {
    title: (metaValues.get('og:title') || metaValues.get('twitter:title') || docTitle || '').slice(0, 200),
    description: (
      metaValues.get('og:description') ||
      metaValues.get('twitter:description') ||
      metaValues.get('description') ||
      ''
    ).slice(0, 320),
    image:
      metaValues.get('og:image:secure_url') ||
      metaValues.get('og:image') ||
      metaValues.get('twitter:image:src') ||
      metaValues.get('twitter:image') ||
      '',
    siteName: (metaValues.get('og:site_name') || '').slice(0, 80),
    type: (metaValues.get('og:type') || '').toLowerCase(),
  };
}

function extractYouTubeInfo(parsed: URL): { videoId: string; isShort: boolean } | null {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? { videoId: id, isShort: false } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0] === 'shorts' && parts[1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[1])) {
      return { videoId: parts[1], isShort: true };
    }
    if ((parts[0] === 'embed' || parts[0] === 'live') && parts[1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[1])) {
      return { videoId: parts[1], isShort: false };
    }
    if (parts[0] === 'watch') {
      const v = parsed.searchParams.get('v') || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(v) ? { videoId: v, isShort: false } : null;
    }
  }
  return null;
}

async function fetchSafeHtml(initialUrl: URL): Promise<{ html: string; finalUrl: URL } | null> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= LINK_PREVIEW_MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LINK_PREVIEW_TIMEOUT_MS);
    let resp: Response;
    try {
      resp = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; EChatlyLinkPreview/1.0; +https://echatly.devs.li)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'vi,en;q=0.9',
        },
      });
    } catch {
      clearTimeout(timer);
      return null;
    }

    if (resp.status >= 300 && resp.status < 400) {
      clearTimeout(timer);
      const location = resp.headers.get('location');
      if (!location || hop === LINK_PREVIEW_MAX_REDIRECTS) return null;
      let nextRaw: string;
      try {
        nextRaw = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      const validatedNext = validatePublicHttpUrl(nextRaw);
      if (!validatedNext) return null;
      currentUrl = validatedNext;
      continue;
    }

    if (!resp.ok) {
      clearTimeout(timer);
      return null;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      clearTimeout(timer);
      return null;
    }

    const reader = resp.body?.getReader();
    if (!reader) {
      clearTimeout(timer);
      return null;
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (totalBytes < LINK_PREVIEW_MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const remaining = LINK_PREVIEW_MAX_BYTES - totalBytes;
        if (value.byteLength > remaining) {
          chunks.push(value.subarray(0, remaining));
          totalBytes += remaining;
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
        totalBytes += value.byteLength;
      }
    } catch {
      // Keep partial HTML head tags if stream closed early
    } finally {
      clearTimeout(timer);
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { html: decoder.decode(merged), finalUrl: currentUrl };
  }
  return null;
}

function parseReleaseMetadataFromText(body: string) {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let version = '';
  let buildCode = '';
  const noteLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const vMatch = trimmed.match(/^Version\s*:\s*v?([0-9]+(?:\.[0-9]+)+)/i);
    if (vMatch?.[1] && !version) {
      version = vMatch[1];
      continue;
    }
    const bMatch = trimmed.match(/^(?:Build|Format Code)\s*:\s*([a-zA-Z0-9._-]{1,64})/i);
    if (bMatch?.[1] && !buildCode) {
      buildCode = bMatch[1];
      continue;
    }
    noteLines.push(line);
  }
  return { version, buildCode, notes: noteLines.join('\n').trim().slice(0, 2000) };
}

function extractBuildCodeFromFilename(text: string): string {
  const m = text.match(/build(\d{5}\.\d{5})_e?chatly_setup\.exe/i);
  return m?.[1] || '';
}

function getBundledDesktopFallback() {
  const version = String(desktopPkgVersion || desktopBuildInfo.version || '').trim().replace(/^v/i, '');
  const buildCode = String(desktopBuildInfo.buildCode || '').trim().slice(0, 64);
  const headline =
    version && buildCode
      ? `EChatly v${version} (Build ${buildCode})`
      : version
        ? `EChatly v${version}`
        : 'New Update Available';
  return {
    version,
    buildCode,
    headline,
    notes: 'Bug fixes, performance improvements, and stability updates.',
  };
}

const SAFE_STORAGE_FOLDERS = new Set(['conversations', 'avatars', 'groups', 'documents']);
const STORAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/markdown': '.md',
  'application/json': '.json',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/vnd.rar': '.rar',
  'application/x-rar-compressed': '.rar',
  'application/x-7z-compressed': '.7z',
  'audio/webm': '.weba',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
};
const STORAGE_EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.weba': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};
const SAFE_STORAGE_TEXT_EXTS = new Set([
  '.txt', '.text', '.log', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.json5',
  '.py', '.pyw', '.pyi', '.ipynb', '.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx',
  '.cs', '.java', '.kt', '.kts', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.html', '.htm', '.css', '.scss', '.sass', '.less', '.xml', '.svg', '.yaml', '.yml', '.toml',
  '.ini', '.cfg', '.conf', '.env', '.properties', '.sh', '.bash', '.zsh', '.fish', '.bat',
  '.cmd', '.ps1', '.sql', '.php', '.rb', '.rs', '.go', '.swift', '.dart', '.lua', '.r',
  '.scala', '.vue', '.svelte', '.astro', '.dockerfile', '.makefile', '.cmake', '.gradle',
  '.asm', '.s', '.pl', '.pm', '.ex', '.exs', '.erl', '.hs', '.clj', '.tex', '.diff', '.patch',
  '.gitignore', '.gitattributes', '.editorconfig', '.npmrc', '.prisma', '.graphql', '.gql', '.proto',
]);

interface B2AuthCache {
  keyId: string;
  accountId: string;
  authorizationToken: string;
  apiUrl: string;
  downloadUrl: string;
  bucketId: string;
  bucketName: string;
  expiresAt: number;
}

let cachedB2Auth: B2AuthCache | null = null;

function isB2Configured(env: Env): boolean {
  return Boolean(env.B2_KEY_ID?.trim() && env.B2_APPLICATION_KEY?.trim());
}

async function getB2Auth(env: Env, forceRefresh = false): Promise<B2AuthCache> {
  const keyId = env.B2_KEY_ID?.trim() || '';
  const appKey = env.B2_APPLICATION_KEY?.trim() || '';
  if (!keyId || !appKey) {
    throw new Error('Backblaze B2 credentials are not configured.');
  }
  if (
    !forceRefresh &&
    cachedB2Auth &&
    cachedB2Auth.keyId === keyId &&
    cachedB2Auth.expiresAt > Date.now()
  ) {
    return cachedB2Auth;
  }

  const basic = btoa(`${keyId}:${appKey}`);
  const resp = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
    method: 'GET',
    headers: { Authorization: `Basic ${basic}` },
  });
  if (!resp.ok) {
    throw new Error(`Backblaze B2 authorization failed (${resp.status}).`);
  }
  const data = (await resp.json()) as {
    accountId?: string;
    authorizationToken?: string;
    apiInfo?: {
      storageApi?: {
        apiUrl?: string;
        downloadUrl?: string;
        bucketId?: string | null;
        bucketName?: string | null;
      };
    };
  };
  const storageApi = data.apiInfo?.storageApi;
  if (!data.authorizationToken || !storageApi?.apiUrl || !storageApi?.downloadUrl || !data.accountId) {
    throw new Error('Invalid Backblaze B2 authorization response.');
  }

  let bucketId = (env.B2_BUCKET_ID || storageApi.bucketId || '').trim();
  let bucketName = (env.B2_BUCKET_NAME || storageApi.bucketName || '').trim();

  if (!bucketId || !bucketName) {
    const listResp = await fetch(`${storageApi.apiUrl}/b2api/v3/b2_list_buckets`, {
      method: 'POST',
      headers: {
        Authorization: data.authorizationToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: data.accountId,
        ...(bucketName ? { bucketName } : {}),
        ...(bucketId ? { bucketId } : {}),
      }),
    });
    if (listResp.ok) {
      const listJson = (await listResp.json()) as {
        buckets?: Array<{ bucketId?: string; bucketName?: string }>;
      };
      const matched =
        (bucketName
          ? listJson.buckets?.find((b) => b.bucketName === bucketName)
          : undefined) || listJson.buckets?.[0];
      if (matched?.bucketId && !bucketId) bucketId = matched.bucketId;
      if (matched?.bucketName && !bucketName) bucketName = matched.bucketName;
    }
  }

  if (!bucketId || !bucketName) {
    throw new Error('Backblaze B2 bucket could not be resolved. Set B2_BUCKET_NAME (and optional B2_BUCKET_ID).');
  }

  cachedB2Auth = {
    keyId,
    accountId: data.accountId,
    authorizationToken: data.authorizationToken,
    apiUrl: storageApi.apiUrl,
    downloadUrl: storageApi.downloadUrl,
    bucketId,
    bucketName,
    expiresAt: Date.now() + 20 * 60 * 60 * 1000,
  };
  return cachedB2Auth;
}

function encodeB2FileName(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function handleApi(request: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // GET /api/system/capabilities
  if (method === 'GET' && path === '/api/system/capabilities') {
    const hasGmailRelay = Boolean(env.GMAIL_RELAY_URL?.trim());
    const hasResend = Boolean(env.RESEND_API_KEY?.trim());
    const hasSendgrid = Boolean(env.SENDGRID_API_KEY?.trim());
    const hasTurn = Boolean(env.TURN_URL?.trim());
    const parsedSa = parseFirebaseServiceAccount(env);
    const hasServiceAccount = Boolean(parsedSa);
    const { projectId, databaseId } = getFirebaseMeta(env);
    const serviceAccountMatchesProject = Boolean(
      parsedSa && (!parsedSa.project_id || parsedSa.project_id === projectId)
    );
    let adminProbe: Record<string, unknown> | undefined;
    if (url.searchParams.get('check') === 'admin' && parsedSa) {
      const effectiveProject = parsedSa.project_id || projectId;
      const probe: Record<string, unknown> = {
        kvBound: Boolean(env.CHATLY_KV),
        oauthOk: false,
        authListOk: false,
        authListStatus: 0,
        firestoreOk: false,
        firestoreStatus: 0,
      };
      try {
        const token = await getFirebaseAdminAccessToken(parsedSa);
        probe.oauthOk = Boolean(token);
        const [authResp, fsResp] = await Promise.all([
          fetch(
            `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(effectiveProject)}/accounts:batchGet?maxResults=1`,
            { headers: { Authorization: `Bearer ${token}` } }
          ),
          fetch(
            `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(effectiveProject)}/databases/${encodeURIComponent(databaseId)}/documents:batchGet`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                documents: [
                  `projects/${effectiveProject}/databases/${databaseId}/documents/users/healthcheck_probe`,
                ],
              }),
            }
          ),
        ]);
        probe.authListOk = authResp.ok;
        probe.authListStatus = authResp.status;
        if (!authResp.ok) {
          const errJson = (await authResp.json().catch(() => null)) as {
            error?: { status?: string };
          } | null;
          if (errJson?.error?.status) probe.authListError = errJson.error.status;
        }
        probe.firestoreOk = fsResp.ok;
        probe.firestoreStatus = fsResp.status;
        if (!fsResp.ok) {
          const errJson = (await fsResp.json().catch(() => null)) as {
            error?: { status?: string };
          } | null;
          if (errJson?.error?.status) probe.firestoreError = errJson.error.status;
        }
      } catch (err) {
        const msg = (err as Error)?.message || '';
        const match = msg.match(/\(([0-9]{3})\)/);
        probe.oauthStatus = match ? Number(match[1]) : 0;
      }
      adminProbe = probe;
    }
    return jsonResponse({
      emailOtpConfigured: hasGmailRelay || hasResend || hasSendgrid,
      emailProvider: hasGmailRelay ? 'gmail_relay' : hasResend ? 'resend' : hasSendgrid ? 'sendgrid' : null,
      passwordOtpConfigured: hasServiceAccount && (hasGmailRelay || hasResend || hasSendgrid) && Boolean(env.OTP_SIGNING_SECRET?.trim()),
      serviceAccountConfigured: hasServiceAccount,
      serviceAccountMatchesProject,
      turnConfigured: hasTurn,
      b2Configured: isB2Configured(env),
      firebaseProjectId: projectId || null,
      runtime: 'cloudflare',
      ...(adminProbe ? { adminProbe } : {}),
    });
  }

  // POST /api/storage/upload — Authenticated streaming upload to Backblaze B2
  if (method === 'POST' && path === '/api/storage/upload') {
    if (!isB2Configured(env)) {
      return jsonResponse(
        { errorCode: 'B2_NOT_CONFIGURED', message: 'Backblaze B2 storage is not configured.' },
        503
      );
    }
    const user = await verifyBearerToken(request, env);
    if (!user) {
      return jsonResponse({ message: 'Authentication required to upload files.' }, 401);
    }
    if (!(await checkRateLimit(env, `b2_up:${user.uid}`, 60, 10 * 60 * 1000))) {
      return jsonResponse({ message: 'Too many uploads. Please wait a moment.' }, 429);
    }

    const folderRaw = (request.headers.get('x-upload-folder') || 'conversations').trim();
    const folder = SAFE_STORAGE_FOLDERS.has(folderRaw) ? folderRaw : 'conversations';
    const rawNameHeader = request.headers.get('x-file-name') || 'attachment';
    let originalName = 'attachment';
    try {
      originalName = decodeURIComponent(rawNameHeader);
    } catch {
      originalName = rawNameHeader;
    }

    const mimeRaw = (request.headers.get('x-file-type') || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const contentLength = Number(request.headers.get('content-length') || '0');
    if (!Number.isFinite(contentLength) || contentLength <= 0) {
      return jsonResponse({ message: 'Uploaded file is empty or missing Content-Length.' }, 400);
    }

    const isImage = mimeRaw.startsWith('image/');
    const isVideo = mimeRaw.startsWith('video/');
    const isAudio = mimeRaw.startsWith('audio/');
    const maxBytes = isVideo
      ? 20 * 1024 * 1024
      : isAudio
        ? 15 * 1024 * 1024
        : isImage
          ? 10 * 1024 * 1024
          : 20 * 1024 * 1024;
    if (contentLength > maxBytes) {
      return jsonResponse(
        {
          message: isVideo
            ? 'Videos must be 20 MB or smaller.'
            : isAudio
              ? 'Voice messages must be 15 MB or smaller.'
              : isImage
                ? 'Images must be 10 MB or smaller.'
                : 'Files must be 20 MB or smaller.',
        },
        413
      );
    }

    const baseName = originalName.split(/[\\/]/).pop() || 'file';
    const dotIdx = baseName.lastIndexOf('.');
    const rawExt = dotIdx > 0 ? baseName.slice(dotIdx).toLowerCase().replace(/[^a-z0-9.]/g, '') : '';
    const rawStem = (dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/^[._-]+/, '');
    const knownExt = Boolean(STORAGE_EXT_TO_MIME[rawExt]) || SAFE_STORAGE_TEXT_EXTS.has(rawExt);
    const safeExt = (knownExt ? rawExt : '') || STORAGE_MIME_TO_EXT[mimeRaw] || '';
    if (!safeExt) {
      return jsonResponse({ message: `Unsupported file type (${mimeRaw}).` }, 400);
    }
    const sanitizedBase = `${(rawStem || 'file').slice(0, 64)}${safeExt}`;
    const storedFileName = `${Date.now()}_${randomHex(4)}_${sanitizedBase}`;
    const ownerFolder = user.uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const objectKey = `${folder}/${ownerFolder}/${storedFileName}`;

    // Store potentially active web formats safely as octet-stream / text/plain inside B2
    const safeUploadMime =
      mimeRaw === 'text/html' || mimeRaw === 'image/svg+xml'
        ? 'application/octet-stream'
        : mimeRaw || 'application/octet-stream';

    try {
      let b2Auth = await getB2Auth(env);
      let getUpResp = await fetch(`${b2Auth.apiUrl}/b2api/v3/b2_get_upload_url`, {
        method: 'POST',
        headers: {
          Authorization: b2Auth.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bucketId: b2Auth.bucketId }),
      });
      if (getUpResp.status === 401) {
        b2Auth = await getB2Auth(env, true);
        getUpResp = await fetch(`${b2Auth.apiUrl}/b2api/v3/b2_get_upload_url`, {
          method: 'POST',
          headers: {
            Authorization: b2Auth.authorizationToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ bucketId: b2Auth.bucketId }),
        });
      }
      if (!getUpResp.ok) {
        return jsonResponse({ message: `Backblaze B2 upload slot error (${getUpResp.status}).` }, 502);
      }
      const uploadSlot = (await getUpResp.json()) as {
        uploadUrl?: string;
        authorizationToken?: string;
      };
      if (!uploadSlot.uploadUrl || !uploadSlot.authorizationToken) {
        return jsonResponse({ message: 'Backblaze B2 returned an invalid upload URL.' }, 502);
      }

      // Compute real SHA-1 for files <= 8 MB; stream larger files directly to stay inside Worker RAM cap
      let bodyPayload: BodyInit;
      let sha1Header = 'do_not_verify';
      let actualSize = contentLength;
      if (contentLength <= 8 * 1024 * 1024) {
        const buf = await request.arrayBuffer();
        if (buf.byteLength === 0) {
          return jsonResponse({ message: 'Uploaded file is empty.' }, 400);
        }
        if (buf.byteLength > maxBytes) {
          return jsonResponse({ message: 'Uploaded file exceeds size limit.' }, 413);
        }
        const digest = await crypto.subtle.digest('SHA-1', buf);
        sha1Header = bytesToHex(new Uint8Array(digest));
        actualSize = buf.byteLength;
        bodyPayload = buf;
      } else {
        if (!request.body) {
          return jsonResponse({ message: 'Missing request body stream.' }, 400);
        }
        bodyPayload = request.body;
      }

      const putResp = await fetch(uploadSlot.uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: uploadSlot.authorizationToken,
          'X-Bz-File-Name': encodeB2FileName(objectKey),
          'Content-Type': safeUploadMime,
          'Content-Length': String(actualSize),
          'X-Bz-Content-Sha1': sha1Header,
        },
        body: bodyPayload,
      });
      if (!putResp.ok) {
        return jsonResponse({ message: `Backblaze B2 upload failed (${putResp.status}).` }, 502);
      }

      const publicUrl = `/api/storage/file/${folder}/${encodeURIComponent(ownerFolder)}/${encodeURIComponent(storedFileName)}`;
      return jsonResponse({
        url: publicUrl,
        storagePath: `b2:${objectKey}`,
        size: actualSize,
        mimeType: mimeRaw,
      });
    } catch {
      return jsonResponse({ message: 'Failed to upload file to Backblaze B2.' }, 502);
    }
  }

  // GET /api/storage/file/:folder/:ownerUid/:fileName — Stream file from private B2 bucket safely
  if ((method === 'GET' || method === 'HEAD') && path.startsWith('/api/storage/file/')) {
    if (!isB2Configured(env)) {
      return jsonResponse({ message: 'Backblaze B2 storage is not configured.' }, 503);
    }
    const parts = path.slice('/api/storage/file/'.length).split('/');
    if (parts.length !== 3) {
      return jsonResponse({ message: 'Invalid file request.' }, 400);
    }
    let folder = '';
    let ownerUid = '';
    let fileName = '';
    try {
      folder = decodeURIComponent(parts[0] || '');
      ownerUid = decodeURIComponent(parts[1] || '');
      fileName = decodeURIComponent(parts[2] || '');
    } catch {
      return jsonResponse({ message: 'Invalid file path.' }, 400);
    }
    if (
      !SAFE_STORAGE_FOLDERS.has(folder) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid) ||
      !/^[a-zA-Z0-9._-]{1,160}$/.test(fileName) ||
      fileName.includes('..')
    ) {
      return jsonResponse({ message: 'Invalid file path.' }, 400);
    }

    const objectKey = `${folder}/${ownerUid}/${fileName}`;
    const rangeHeader = request.headers.get('Range');

    try {
      let b2Auth = await getB2Auth(env);
      const buildFetchHeaders = (token: string): Record<string, string> => {
        const h: Record<string, string> = { Authorization: token };
        if (rangeHeader) h.Range = rangeHeader;
        return h;
      };
      let b2Resp = await fetch(
        `${b2Auth.downloadUrl}/file/${encodeURIComponent(b2Auth.bucketName)}/${encodeB2FileName(objectKey)}`,
        { method, headers: buildFetchHeaders(b2Auth.authorizationToken) }
      );
      if (b2Resp.status === 401) {
        b2Auth = await getB2Auth(env, true);
        b2Resp = await fetch(
          `${b2Auth.downloadUrl}/file/${encodeURIComponent(b2Auth.bucketName)}/${encodeB2FileName(objectKey)}`,
          { method, headers: buildFetchHeaders(b2Auth.authorizationToken) }
        );
      }
      if (b2Resp.status === 404) {
        return jsonResponse({ message: 'File not found.' }, 404);
      }
      if (!b2Resp.ok && b2Resp.status !== 206) {
        return jsonResponse({ message: `Storage fetch failed (${b2Resp.status}).` }, 502);
      }

      const dotIdx = fileName.lastIndexOf('.');
      const ext = dotIdx > 0 ? fileName.slice(dotIdx).toLowerCase() : '';
      const matchedMime =
        STORAGE_EXT_TO_MIME[ext] ||
        (SAFE_STORAGE_TEXT_EXTS.has(ext) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
      const isInlineSafe =
        (matchedMime.startsWith('image/') && matchedMime !== 'image/svg+xml') ||
        matchedMime.startsWith('video/') ||
        matchedMime.startsWith('audio/') ||
        matchedMime === 'application/pdf';

      const respHeaders = new Headers();
      respHeaders.set('X-Content-Type-Options', 'nosniff');
      respHeaders.set(
        'Cache-Control',
        folder === 'documents'
          ? 'private, max-age=31536000, immutable'
          : 'public, max-age=31536000, immutable'
      );
      respHeaders.set('Content-Type', matchedMime);
      const len = b2Resp.headers.get('content-length');
      if (len) respHeaders.set('Content-Length', len);
      const acceptRanges = b2Resp.headers.get('accept-ranges');
      if (acceptRanges) respHeaders.set('Accept-Ranges', acceptRanges);
      const contentRange = b2Resp.headers.get('content-range');
      if (contentRange) respHeaders.set('Content-Range', contentRange);
      if (!isInlineSafe) {
        const displayName = fileName.replace(/^\d+_[a-f0-9]+_/, '').replace(/["\\]/g, '_');
        respHeaders.set('Content-Disposition', `attachment; filename="${displayName}"`);
      }

      return new Response(method === 'HEAD' ? null : b2Resp.body, {
        status: b2Resp.status,
        headers: respHeaders,
      });
    } catch {
      return jsonResponse({ message: 'Failed to retrieve file from Backblaze B2.' }, 502);
    }
  }

  // DELETE /api/storage/file/documents/:ownerUid/:fileName — Owner-only delete from Backblaze B2
  if (method === 'DELETE' && path.startsWith('/api/storage/file/documents/')) {
    if (!isB2Configured(env)) {
      return jsonResponse({ ok: false, message: 'Backblaze B2 storage is not configured.' }, 503);
    }
    const user = await verifyBearerToken(request, env);
    if (!user) {
      return jsonResponse({ message: 'Authentication required to delete documents.' }, 401);
    }
    if (!(await checkRateLimit(env, `b2_del:${user.uid}`, 120, 10 * 60 * 1000))) {
      return jsonResponse({ message: 'Too many delete requests. Please wait a moment.' }, 429);
    }

    const parts = path.slice('/api/storage/file/documents/'.length).split('/');
    if (parts.length !== 2) {
      return jsonResponse({ message: 'Invalid document delete path.' }, 400);
    }
    let ownerUid = '';
    let fileName = '';
    try {
      ownerUid = decodeURIComponent(parts[0] || '');
      fileName = decodeURIComponent(parts[1] || '');
    } catch {
      return jsonResponse({ message: 'Invalid document delete path.' }, 400);
    }
    if (
      !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid) ||
      !/^[a-zA-Z0-9._-]{1,160}$/.test(fileName) ||
      fileName.includes('..')
    ) {
      return jsonResponse({ message: 'Invalid document delete path.' }, 400);
    }
    const expectedOwnerFolder = user.uid.replace(/[^a-zA-Z0-9_-]/g, '');
    if (ownerUid !== expectedOwnerFolder) {
      return jsonResponse({ message: 'Forbidden: you can only delete your own documents.' }, 403);
    }

    const objectKey = `documents/${ownerUid}/${fileName}`;
    try {
      let b2Auth = await getB2Auth(env);
      const listFiles = (token: string, apiUrl: string, bucketId: string) =>
        fetch(`${apiUrl}/b2api/v3/b2_list_file_names`, {
          method: 'POST',
          headers: {
            Authorization: token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            bucketId,
            prefix: objectKey,
            maxFileCount: 5,
          }),
        });

      let listResp = await listFiles(b2Auth.authorizationToken, b2Auth.apiUrl, b2Auth.bucketId);
      if (listResp.status === 401) {
        b2Auth = await getB2Auth(env, true);
        listResp = await listFiles(b2Auth.authorizationToken, b2Auth.apiUrl, b2Auth.bucketId);
      }
      if (listResp.status === 403) {
        return jsonResponse({ ok: false, skipped: true, reason: 'b2_key_no_list_or_delete' }, 200);
      }
      if (!listResp.ok) {
        return jsonResponse({ message: `Backblaze B2 list error (${listResp.status}).` }, 502);
      }
      const listData = (await listResp.json()) as {
        files?: Array<{ fileId?: string; fileName?: string }>;
      };
      const exactMatches = (listData.files || []).filter(
        (f) => f.fileName === objectKey && typeof f.fileId === 'string' && f.fileId.length > 0
      );
      if (exactMatches.length === 0) {
        return jsonResponse({ ok: true, deleted: false });
      }

      let deletedCount = 0;
      for (const match of exactMatches) {
        let delResp = await fetch(`${b2Auth.apiUrl}/b2api/v3/b2_delete_file_version`, {
          method: 'POST',
          headers: {
            Authorization: b2Auth.authorizationToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fileName: match.fileName,
            fileId: match.fileId,
          }),
        });
        if (delResp.status === 401) {
          b2Auth = await getB2Auth(env, true);
          delResp = await fetch(`${b2Auth.apiUrl}/b2api/v3/b2_delete_file_version`, {
            method: 'POST',
            headers: {
              Authorization: b2Auth.authorizationToken,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              fileName: match.fileName,
              fileId: match.fileId,
            }),
          });
        }
        if (delResp.status === 403) {
          return jsonResponse({ ok: false, skipped: true, reason: 'b2_key_no_delete_permission' }, 200);
        }
        if (delResp.ok) {
          deletedCount += 1;
        }
      }
      return jsonResponse({ ok: true, deleted: deletedCount > 0, deletedCount });
    } catch {
      return jsonResponse({ message: 'Failed to delete document from Backblaze B2.' }, 502);
    }
  }

  // POST /api/auth/check-availability
  if (method === 'POST' && path === '/api/auth/check-availability') {
    const kv = requireKv(env);
    if (!kv) {
      return jsonResponse({ usernameTaken: false, emailTaken: false });
    }
    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    const prefix = kvDirPrefix(env);
    let usernameTaken = false;
    let emailTaken = false;
    if (username) {
      usernameTaken = Boolean(await getDirEntry(kv, username, prefix));
    }
    if (email) {
      const baseEmail = baseEmailOf(email);
      const canonical = canonicalEmailKey(email);
      const [owner, baseOwner, canonicalOwner, baseList, canonicalList] = await Promise.all([
        getEmailOwner(kv, email, prefix),
        baseEmail !== email ? getEmailOwner(kv, baseEmail, prefix) : Promise.resolve(null),
        canonical !== email && canonical !== baseEmail
          ? getEmailOwner(kv, canonical, prefix)
          : Promise.resolve(null),
        getEmailAccounts(kv, baseEmail, prefix),
        canonical !== baseEmail ? getEmailAccounts(kv, canonical, prefix) : Promise.resolve([]),
      ]);
      emailTaken =
        Boolean(owner || baseOwner || canonicalOwner) ||
        baseList.length > 0 ||
        canonicalList.length > 0;
    }
    return jsonResponse({ usernameTaken, emailTaken });
  }

  // POST /api/auth/verify-reset-pair
  if (method === 'POST' && path === '/api/auth/verify-reset-pair') {
    const kv = requireKv(env);
    if (!kv) {
      return jsonResponse({ message: 'CHATLY_KV binding is not configured.' }, 503);
    }
    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const ip = getClientIp(request);
    if (!(await checkRateLimit(env, `reset_pair:${ip}`, 10, 15 * 60 * 1000))) {
      return jsonResponse({ message: 'Too many requests. Please try again in 15 minutes.' }, 429);
    }

    const rawUsername = typeof body.username === 'string' ? body.username.trim().replace(/^@+/, '') : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ ok: false, message: 'Username and email do not match.' }, 400);
    }

    const prefix = kvDirPrefix(env);
    const entry = await getDirEntry(kv, rawUsername.toLowerCase(), prefix);
    if (!entry) {
      return jsonResponse({ ok: false, message: 'Username and email do not match.' }, 400);
    }
    const realMatch = timingSafeEqualStr(entry.email.trim().toLowerCase(), email);
    const authMatch = entry.authEmail
      ? timingSafeEqualStr(entry.authEmail.trim().toLowerCase(), email)
      : false;
    if (!realMatch && !authMatch) {
      return jsonResponse({ ok: false, message: 'Username and email do not match.' }, 400);
    }

    return jsonResponse({ ok: true, authEmail: entry.authEmail || entry.email });
  }

  // POST /api/otp/send
  if (method === 'POST' && path === '/api/otp/send') {
    const kv = requireKv(env);
    if (!kv) {
      return jsonResponse({ message: 'CHATLY_KV binding is not configured on Cloudflare Pages.' }, 503);
    }
    const otpSecret = env.OTP_SIGNING_SECRET?.trim();
    if (!otpSecret) {
      return jsonResponse(
        {
          errorCode: 'OTP_SECRET_NOT_CONFIGURED',
          message: 'OTP_SIGNING_SECRET is not configured in Cloudflare Pages environment secrets.',
        },
        503
      );
    }

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : 'there';
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const purpose = body.purpose === 'verify' ? 'verify' : 'register';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ message: 'Please enter a valid email address.' }, 400);
    }

    const prefix = kvDirPrefix(env);
    if (purpose === 'register') {
      if (username && (await getDirEntry(kv, username, prefix))) {
        return jsonResponse({ message: 'This username is already taken.' }, 409);
      }
      const baseEmail = baseEmailOf(email);
      const canonical = canonicalEmailKey(email);
      const [owner, baseOwner, canonicalOwner, baseList, canonicalList] = await Promise.all([
        getEmailOwner(kv, email, prefix),
        baseEmail !== email ? getEmailOwner(kv, baseEmail, prefix) : Promise.resolve(null),
        canonical !== email && canonical !== baseEmail
          ? getEmailOwner(kv, canonical, prefix)
          : Promise.resolve(null),
        getEmailAccounts(kv, baseEmail, prefix),
        canonical !== baseEmail ? getEmailAccounts(kv, canonical, prefix) : Promise.resolve([]),
      ]);
      if (owner || baseOwner || canonicalOwner || baseList.length > 0 || canonicalList.length > 0) {
        return jsonResponse(
          {
            errorCode: 'EMAIL_ALREADY_EXISTS',
            message: 'An account with this email already exists. Please sign in instead.',
          },
          409
        );
      }
    }

    const now = Date.now();
    const rawExisting = await kv.get(`otp:${email}`);
    const existing = rawExisting ? (JSON.parse(rawExisting) as OtpRecord) : null;
    const oneHourAgo = now - 60 * 60 * 1000;
    const recentSends = (existing?.sendTimestamps || []).filter((ts) => ts > oneHourAgo);

    if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      return jsonResponse(
        {
          errorCode: 'RESEND_COOLDOWN',
          retryAfterSeconds: waitSeconds,
          message: `Please wait ${waitSeconds}s before requesting a new code.`,
        },
        429
      );
    }

    if (recentSends.length >= MAX_OTP_SENDS_PER_HOUR) {
      return jsonResponse(
        {
          errorCode: 'RATE_LIMITED',
          message: 'Too many verification code requests. Please try again later.',
        },
        429
      );
    }

    const otpCode = randomOtp6();
    const salt = randomHex(16);
    const otpHash = await hashOtp(otpSecret, otpCode, salt);

    const dispatch = await sendOtpEmail(env, email, otpCode, displayName);
    if (!dispatch.ok) {
      if (dispatch.error === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        return jsonResponse(
          {
            errorCode: 'EMAIL_PROVIDER_NOT_CONFIGURED',
            message:
              'Email OTP provider is not configured. Add GMAIL_RELAY_URL (or RESEND_API_KEY / SENDGRID_API_KEY) in Cloudflare Pages environment secrets.',
          },
          503
        );
      }
      return jsonResponse(
        {
          errorCode: 'EMAIL_DISPATCH_FAILED',
          message: 'Unable to deliver verification email right now. Please check email provider settings.',
        },
        502
      );
    }

    const record: OtpRecord = {
      emailLower: email,
      otpHash,
      salt,
      purpose,
      expiresAt: now + OTP_TTL_MS,
      used: false,
      attempts: 0,
      lastSentAt: now,
      sendTimestamps: [...recentSends, now],
    };
    await kv.put(`otp:${email}`, JSON.stringify(record), { expirationTtl: 3600 });

    return jsonResponse({
      sent: true,
      maskedEmail: maskEmail(email),
      expiresInSeconds: OTP_TTL_MS / 1000,
      cooldownSeconds: RESEND_COOLDOWN_MS / 1000,
    });
  }

  // POST /api/otp/verify
  if (method === 'POST' && path === '/api/otp/verify') {
    const kv = requireKv(env);
    const otpSecret = env.OTP_SIGNING_SECRET?.trim();
    if (!kv || !otpSecret) {
      return jsonResponse({ message: 'OTP service is not configured.' }, 503);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    if (!email || !/^\d{6}$/.test(otp)) {
      return jsonResponse({ message: 'Please enter a valid 6-digit verification code.' }, 400);
    }

    const raw = await kv.get(`otp:${email}`);
    if (!raw) {
      return jsonResponse({ message: 'No active verification code found. Please request a new code.' }, 400);
    }

    const record = JSON.parse(raw) as OtpRecord;
    if (record.used) {
      return jsonResponse(
        { message: 'This verification code has already been used. Please request a new one.' },
        400
      );
    }
    if (Date.now() > record.expiresAt) {
      await kv.delete(`otp:${email}`);
      return jsonResponse({ message: 'This verification code has expired. Please request a new code.' }, 400);
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.used = true;
      await kv.put(`otp:${email}`, JSON.stringify(record), { expirationTtl: 3600 });
      return jsonResponse({ message: 'Too many invalid attempts. Please request a new verification code.' }, 429);
    }

    const candidateHash = await hashOtp(otpSecret, otp, record.salt);
    if (!timingSafeEqualStr(candidateHash, record.otpHash)) {
      record.attempts += 1;
      await kv.put(`otp:${email}`, JSON.stringify(record), { expirationTtl: 3600 });
      const remaining = MAX_OTP_ATTEMPTS - record.attempts;
      return jsonResponse(
        {
          message:
            remaining > 0
              ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
              : 'Too many invalid attempts. Please request a new verification code.',
        },
        400
      );
    }

    record.used = true;
    await kv.put(`otp:${email}`, JSON.stringify(record), { expirationTtl: 3600 });
    const verificationProof = await signProofToken(otpSecret, {
      email,
      purpose: record.purpose,
      verifiedAt: Date.now(),
    });
    return jsonResponse({ verified: true, verificationProof });
  }

  // POST /api/auth/send-password-otp (sends 6-digit OTP for forgot password or in-app password change/set)
  if (method === 'POST' && path === '/api/auth/send-password-otp') {
    const kv = requireKv(env);
    if (!kv) {
      return jsonResponse({ message: 'CHATLY_KV binding is not configured on Cloudflare Pages.' }, 503);
    }
    const otpSecret = env.OTP_SIGNING_SECRET?.trim();
    if (!otpSecret) {
      return jsonResponse(
        {
          errorCode: 'OTP_SECRET_NOT_CONFIGURED',
          message: 'OTP_SIGNING_SECRET is not configured in Cloudflare Pages environment secrets.',
        },
        503
      );
    }
    const sa = parseFirebaseServiceAccount(env);
    if (!sa) {
      return jsonResponse(
        {
          errorCode: 'SERVICE_ACCOUNT_REQUIRED',
          message: 'FIREBASE_SERVICE_ACCOUNT_JSON is required in Cloudflare Pages secrets to update passwords.',
        },
        501
      );
    }

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const mode = body.mode === 'change' ? 'change' : 'forgot';
    const prefix = kvDirPrefix(env);
    let targetUid = '';
    let targetEmail = '';
    let displayName = 'there';
    let purpose: OtpPurpose = 'reset';

    if (mode === 'change') {
      const decoded = await verifyBearerToken(request, env);
      if (!decoded) {
        return jsonResponse({ message: 'Authentication required.' }, 401);
      }
      if (!(await checkRateLimit(env, `pw_otp_uid:${decoded.uid}`, 10, 15 * 60 * 1000))) {
        return jsonResponse({ message: 'Too many requests. Please try again later.' }, 429);
      }
      targetUid = decoded.uid;
      purpose = 'change_password';

      const uidDirs = await getUidUsernames(kv, decoded.uid, prefix);
      for (const uname of uidDirs) {
        const entry = await getDirEntry(kv, uname, prefix);
        if (entry?.uid === decoded.uid && entry.email) {
          targetEmail = entry.email.trim().toLowerCase();
          displayName = entry.displayName || entry.username || 'there';
          break;
        }
      }
      if (!targetEmail && decoded.email) {
        targetEmail = decoded.email.trim().toLowerCase();
      }
      if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        return jsonResponse({ message: 'Your account does not have a valid email address.' }, 400);
      }
    } else {
      const ip = getClientIp(request);
      if (!(await checkRateLimit(env, `pw_otp_ip:${ip}`, 10, 15 * 60 * 1000))) {
        return jsonResponse({ message: 'Too many requests. Please try again in 15 minutes.' }, 429);
      }
      const rawUsername = typeof body.username === 'string' ? body.username.trim().replace(/^@+/, '') : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse({ ok: false, message: 'Username and email do not match.' }, 400);
      }
      const entry = await getDirEntry(kv, rawUsername.toLowerCase(), prefix);
      if (!entry) {
        return jsonResponse({ ok: false, message: 'Username and email do not match.' }, 400);
      }
      const realMatch = timingSafeEqualStr(entry.email.trim().toLowerCase(), email);
      const authMatch = entry.authEmail
        ? timingSafeEqualStr(entry.authEmail.trim().toLowerCase(), email)
        : false;
      if (!realMatch && !authMatch) {
        return jsonResponse({ ok: false, message: 'Username and email do not match.' }, 400);
      }
      targetUid = entry.uid;
      targetEmail = entry.email.trim().toLowerCase();
      displayName = entry.displayName || entry.username || 'there';
      purpose = 'reset';
    }

    const otpKey = `otp:pw:${targetEmail}`;
    const now = Date.now();
    const rawExisting = await kv.get(otpKey);
    const existing = rawExisting ? (JSON.parse(rawExisting) as OtpRecord) : null;
    const oneHourAgo = now - 60 * 60 * 1000;
    const recentSends = (existing?.sendTimestamps || []).filter((ts) => ts > oneHourAgo);

    if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      return jsonResponse(
        {
          errorCode: 'RESEND_COOLDOWN',
          retryAfterSeconds: waitSeconds,
          message: `Please wait ${waitSeconds}s before requesting a new code.`,
        },
        429
      );
    }

    if (recentSends.length >= MAX_OTP_SENDS_PER_HOUR) {
      return jsonResponse(
        {
          errorCode: 'RATE_LIMITED',
          message: 'Too many verification code requests. Please try again later.',
        },
        429
      );
    }

    const otpCode = randomOtp6();
    const salt = randomHex(16);
    const otpHash = await hashOtp(otpSecret, otpCode, salt);

    const dispatch = await sendOtpEmail(env, targetEmail, otpCode, displayName, purpose);
    if (!dispatch.ok) {
      if (dispatch.error === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        return jsonResponse(
          {
            errorCode: 'EMAIL_PROVIDER_NOT_CONFIGURED',
            message:
              'Email OTP provider is not configured. Add GMAIL_RELAY_URL (or RESEND_API_KEY / SENDGRID_API_KEY) in Cloudflare Pages environment secrets.',
          },
          503
        );
      }
      return jsonResponse(
        {
          errorCode: 'EMAIL_DISPATCH_FAILED',
          message: 'Unable to deliver verification email right now. Please check email provider settings.',
        },
        502
      );
    }

    const record: OtpRecord = {
      emailLower: targetEmail,
      otpHash,
      salt,
      purpose,
      targetUid,
      expiresAt: now + OTP_TTL_MS,
      used: false,
      attempts: 0,
      lastSentAt: now,
      sendTimestamps: [...recentSends, now],
    };
    await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });

    return jsonResponse({
      sent: true,
      maskedEmail: maskEmail(targetEmail),
      expiresInSeconds: OTP_TTL_MS / 1000,
      cooldownSeconds: RESEND_COOLDOWN_MS / 1000,
    });
  }

  // POST /api/auth/reset-password-otp (resets password using 6-digit email OTP)
  if (method === 'POST' && path === '/api/auth/reset-password-otp') {
    const kv = requireKv(env);
    const otpSecret = env.OTP_SIGNING_SECRET?.trim();
    const sa = parseFirebaseServiceAccount(env);
    if (!kv || !otpSecret) {
      return jsonResponse({ message: 'OTP service is not configured.' }, 503);
    }
    if (!sa) {
      return jsonResponse(
        {
          errorCode: 'SERVICE_ACCOUNT_REQUIRED',
          message: 'FIREBASE_SERVICE_ACCOUNT_JSON is required in Cloudflare Pages secrets to reset passwords.',
        },
        501
      );
    }

    const ip = getClientIp(request);
    if (!(await checkRateLimit(env, `pw_reset_submit:${ip}`, 15, 15 * 60 * 1000))) {
      return jsonResponse({ message: 'Too many attempts. Please try again in 15 minutes.' }, 429);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const rawUsername = typeof body.username === 'string' ? body.username.trim().replace(/^@+/, '') : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ message: 'Username and email do not match.' }, 400);
    }
    if (!/^\d{6}$/.test(otp)) {
      return jsonResponse({ message: 'Please enter a valid 6-digit verification code.' }, 400);
    }
    const pwErr = validateServerPasswordStrength(newPassword);
    if (pwErr) {
      return jsonResponse({ message: pwErr }, 400);
    }

    const prefix = kvDirPrefix(env);
    const entry = await getDirEntry(kv, rawUsername.toLowerCase(), prefix);
    if (!entry) {
      return jsonResponse({ message: 'Username and email do not match.' }, 400);
    }
    const realMatch = timingSafeEqualStr(entry.email.trim().toLowerCase(), email);
    const authMatch = entry.authEmail
      ? timingSafeEqualStr(entry.authEmail.trim().toLowerCase(), email)
      : false;
    if (!realMatch && !authMatch) {
      return jsonResponse({ message: 'Username and email do not match.' }, 400);
    }

    const otpKey = `otp:pw:${entry.email.trim().toLowerCase()}`;
    const raw = await kv.get(otpKey);
    if (!raw) {
      return jsonResponse({ message: 'No active verification code found. Please request a new code.' }, 400);
    }
    const record = JSON.parse(raw) as OtpRecord;
    if (record.purpose !== 'reset' || record.targetUid !== entry.uid) {
      return jsonResponse({ message: 'Verification code does not match this password reset request.' }, 400);
    }
    if (record.used) {
      return jsonResponse({ message: 'This verification code has already been used. Please request a new one.' }, 400);
    }
    if (Date.now() > record.expiresAt) {
      await kv.delete(otpKey);
      return jsonResponse({ message: 'This verification code has expired. Please request a new code.' }, 400);
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.used = true;
      await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });
      return jsonResponse({ message: 'Too many invalid attempts. Please request a new verification code.' }, 429);
    }

    const candidateHash = await hashOtp(otpSecret, otp, record.salt);
    if (!timingSafeEqualStr(candidateHash, record.otpHash)) {
      record.attempts += 1;
      await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });
      const remaining = MAX_OTP_ATTEMPTS - record.attempts;
      return jsonResponse(
        {
          message:
            remaining > 0
              ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
              : 'Too many invalid attempts. Please request a new verification code.',
        },
        400
      );
    }

    record.used = true;
    await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });

    try {
      await updateFirebaseUserPassword(env, sa, entry.uid, newPassword);
      return jsonResponse({ ok: true });
    } catch {
      return jsonResponse({ message: 'Failed to update password. Please try again.' }, 500);
    }
  }

  // POST /api/auth/change-password-otp (changes or sets password for the authenticated user via 6-digit email OTP)
  if (method === 'POST' && path === '/api/auth/change-password-otp') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) {
      return jsonResponse({ message: 'Authentication required.' }, 401);
    }
    const kv = requireKv(env);
    const otpSecret = env.OTP_SIGNING_SECRET?.trim();
    const sa = parseFirebaseServiceAccount(env);
    if (!kv || !otpSecret) {
      return jsonResponse({ message: 'OTP service is not configured.' }, 503);
    }
    if (!sa) {
      return jsonResponse(
        {
          errorCode: 'SERVICE_ACCOUNT_REQUIRED',
          message: 'FIREBASE_SERVICE_ACCOUNT_JSON is required in Cloudflare Pages secrets to update passwords.',
        },
        501
      );
    }

    if (!(await checkRateLimit(env, `pw_change_submit:${decoded.uid}`, 15, 15 * 60 * 1000))) {
      return jsonResponse({ message: 'Too many attempts. Please try again later.' }, 429);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!/^\d{6}$/.test(otp)) {
      return jsonResponse({ message: 'Please enter a valid 6-digit verification code.' }, 400);
    }
    const pwErr = validateServerPasswordStrength(newPassword);
    if (pwErr) {
      return jsonResponse({ message: pwErr }, 400);
    }

    const prefix = kvDirPrefix(env);
    let targetEmail = '';
    const uidDirs = await getUidUsernames(kv, decoded.uid, prefix);
    for (const uname of uidDirs) {
      const entry = await getDirEntry(kv, uname, prefix);
      if (entry?.uid === decoded.uid && entry.email) {
        targetEmail = entry.email.trim().toLowerCase();
        break;
      }
    }
    if (!targetEmail && decoded.email) {
      targetEmail = decoded.email.trim().toLowerCase();
    }
    if (!targetEmail) {
      return jsonResponse({ message: 'Your account does not have an email address.' }, 400);
    }

    const otpKey = `otp:pw:${targetEmail}`;
    const raw = await kv.get(otpKey);
    if (!raw) {
      return jsonResponse({ message: 'No active verification code found. Please request a new code.' }, 400);
    }
    const record = JSON.parse(raw) as OtpRecord;
    if (record.purpose !== 'change_password' || record.targetUid !== decoded.uid) {
      return jsonResponse({ message: 'Verification code does not match this account.' }, 400);
    }
    if (record.used) {
      return jsonResponse({ message: 'This verification code has already been used. Please request a new one.' }, 400);
    }
    if (Date.now() > record.expiresAt) {
      await kv.delete(otpKey);
      return jsonResponse({ message: 'This verification code has expired. Please request a new code.' }, 400);
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.used = true;
      await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });
      return jsonResponse({ message: 'Too many invalid attempts. Please request a new verification code.' }, 429);
    }

    const candidateHash = await hashOtp(otpSecret, otp, record.salt);
    if (!timingSafeEqualStr(candidateHash, record.otpHash)) {
      record.attempts += 1;
      await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });
      const remaining = MAX_OTP_ATTEMPTS - record.attempts;
      return jsonResponse(
        {
          message:
            remaining > 0
              ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
              : 'Too many invalid attempts. Please request a new verification code.',
        },
        400
      );
    }

    record.used = true;
    await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 3600 });

    try {
      await updateFirebaseUserPassword(env, sa, decoded.uid, newPassword);
      const customToken = await signFirebaseCustomToken(sa, decoded.uid).catch(() => undefined);
      return jsonResponse({ ok: true, ...(customToken ? { customToken } : {}) });
    } catch {
      return jsonResponse({ message: 'Failed to update password. Please try again.' }, 500);
    }
  }

  // POST /api/auth/sync-directory
  if (method === 'POST' && path === '/api/auth/sync-directory') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    const kv = requireKv(env);
    if (!kv) return jsonResponse({ message: 'CHATLY_KV binding is not configured.' }, 503);

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const previousUsername = typeof body.previousUsername === 'string' ? body.previousUsername.trim() : '';
    const verificationProof = typeof body.verificationProof === 'string' ? body.verificationProof : '';
    const provider = typeof body.provider === 'string' ? body.provider : 'password';
    const rawRealEmail = typeof body.realEmail === 'string' ? body.realEmail.trim() : '';
    const hasDisplayName = typeof body.displayName === 'string';
    const displayName = hasDisplayName ? (body.displayName as string).trim().slice(0, 60) : '';
    const hasAvatar = typeof body.avatar === 'string';
    const avatar = hasAvatar ? (body.avatar as string).trim().slice(0, 1000) : '';

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return jsonResponse({ message: 'Invalid username format.' }, 400);
    }
    const authEmail = decoded.email;
    if (!authEmail) {
      return jsonResponse({ message: 'Authenticated account must have an email.' }, 400);
    }

    const prefix = kvDirPrefix(env);
    const authEmailLower = authEmail.toLowerCase();
    const key = username.toLowerCase();
    const otpSecret = env.OTP_SIGNING_SECRET?.trim() || '';

    const existing = await getDirEntry(kv, key, prefix);
    if (existing && existing.uid !== decoded.uid) {
      return jsonResponse({ message: 'Username is already claimed by another user.' }, 409);
    }

    // Validate realEmail when it differs from Firebase Auth's email (plus-alias independent accounts)
    let canonicalEmail = authEmail;
    if (rawRealEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawRealEmail)) {
      const realLower = rawRealEmail.toLowerCase();
      if (realLower === authEmailLower) {
        canonicalEmail = rawRealEmail;
      } else {
        const sameBase = baseEmailOf(authEmailLower) === baseEmailOf(realLower);
        const proofOk =
          verificationProof && otpSecret
            ? await verifyProofToken(otpSecret, verificationProof, rawRealEmail, ['register', 'verify'])
            : false;
        if (!sameBase && !proofOk) {
          return jsonResponse({ message: 'Email does not match the authenticated account.' }, 403);
        }
        canonicalEmail = rawRealEmail;
      }
    } else if (
      existing?.uid === decoded.uid &&
      existing.email &&
      baseEmailOf(existing.email) === baseEmailOf(authEmailLower)
    ) {
      canonicalEmail = existing.email;
    }

    const canonicalEmailLower = canonicalEmail.toLowerCase();
    const baseEmail = baseEmailOf(canonicalEmailLower);
    const canonicalKey = canonicalEmailKey(canonicalEmailLower);

    // Enforce 1 account per email strictly (allow the existing owner UID to update/rename itself)
    const [exactOwner, baseOwner, canonicalOwner] = await Promise.all([
      getEmailOwner(kv, canonicalEmailLower, prefix),
      baseEmail !== canonicalEmailLower ? getEmailOwner(kv, baseEmail, prefix) : Promise.resolve(null),
      canonicalKey !== canonicalEmailLower && canonicalKey !== baseEmail
        ? getEmailOwner(kv, canonicalKey, prefix)
        : Promise.resolve(null),
    ]);
    const otherOwner = [exactOwner, baseOwner, canonicalOwner].find(
      (ownerUid) => ownerUid && ownerUid !== decoded.uid
    );
    if (otherOwner) {
      return jsonResponse(
        {
          errorCode: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists. Please sign in instead.',
        },
        409
      );
    }

    const isVerified =
      Boolean(decoded.email_verified) ||
      (verificationProof && otpSecret
        ? (await verifyProofToken(otpSecret, verificationProof, canonicalEmail, ['register', 'verify'])) ||
          (await verifyProofToken(otpSecret, verificationProof, authEmail, ['register', 'verify']))
        : false);

    const uidDirs = new Set(await getUidUsernames(kv, decoded.uid, prefix));
    if (previousUsername && previousUsername.toLowerCase() !== key) {
      const prevKey = previousUsername.toLowerCase();
      const prevEntry = await getDirEntry(kv, prevKey, prefix);
      if (prevEntry?.uid === decoded.uid) {
        await kv.delete(`${prefix}dir:${prevKey}`);
        await removeEmailAccount(kv, baseEmailOf(prevEntry.email || authEmailLower), prevKey, prefix);
        uidDirs.delete(prevKey);
      }
    }

    const nextEntry: DirectoryEntry = {
      uid: decoded.uid,
      username,
      usernameLowercase: key,
      email: canonicalEmail,
      authEmail,
      displayName: displayName || existing?.displayName || username,
      avatar: hasAvatar ? avatar : existing?.avatar || '',
      emailVerified: isVerified || Boolean(existing?.emailVerified),
      provider,
      updatedAt: Date.now(),
    };
    uidDirs.add(key);

    const writeTasks: Array<Promise<unknown>> = [
      kv.put(`${prefix}dir:${key}`, JSON.stringify(nextEntry)),
      kv.put(`${prefix}email:${authEmailLower}`, decoded.uid),
      kv.put(`${prefix}uid_dirs:${decoded.uid}`, JSON.stringify(Array.from(uidDirs))),
      addEmailAccount(kv, baseEmail, key, prefix),
    ];
    if (canonicalEmailLower !== authEmailLower) {
      writeTasks.push(kv.put(`${prefix}email:${canonicalEmailLower}`, decoded.uid));
    }
    if (canonicalKey !== authEmailLower && canonicalKey !== canonicalEmailLower) {
      writeTasks.push(kv.put(`${prefix}email:${canonicalKey}`, decoded.uid));
    }
    await Promise.all(writeTasks);

    return jsonResponse({ synced: true, emailVerified: nextEntry.emailVerified });
  }

  // POST /api/auth/login-username
  if (method === 'POST' && path === '/api/auth/login-username') {
    const kv = requireKv(env);
    if (!kv) return jsonResponse({ message: 'CHATLY_KV binding is not configured.' }, 503);

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const ip = getClientIp(request);
    const username = typeof body.username === 'string' ? body.username.trim().replace(/^@+/, '') : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return jsonResponse({ message: 'Username and password are required.' }, 400);
    }

    if (!(await checkRateLimit(env, `login:${ip}:${username.toLowerCase()}`, 10, 15 * 60 * 1000))) {
      return jsonResponse({ message: 'Too many login attempts. Please try again in 15 minutes.' }, 429);
    }

    const prefix = kvDirPrefix(env);
    const entry = await getDirEntry(kv, username.toLowerCase(), prefix);
    if (!entry) {
      return jsonResponse({ message: 'Invalid username or password.' }, 401);
    }

    const { apiKey } = getFirebaseMeta(env);
    if (!apiKey) {
      return jsonResponse({ message: 'Firebase Web API key is not configured.' }, 500);
    }

    const targetAuthEmail = entry.authEmail || entry.email;
    const authResp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: targetAuthEmail,
          password,
          returnSecureToken: true,
        }),
      }
    );
    if (!authResp.ok) {
      return jsonResponse({ message: 'Invalid username or password.' }, 401);
    }

    if (!entry.emailVerified) {
      return jsonResponse(
        {
          errorCode: 'EMAIL_NOT_VERIFIED',
          email: entry.email,
          maskedEmail: maskEmail(entry.email),
          message: 'Please verify your email address before signing in.',
        },
        403
      );
    }

    return jsonResponse({ ok: true, email: targetAuthEmail, realEmail: entry.email });
  }

  // POST /api/auth/purge-directory
  if (method === 'POST' && path === '/api/auth/purge-directory') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    const kv = requireKv(env);
    if (!kv) return jsonResponse({ purged: true, removedCount: 0 });

    const body = await readJsonBody(request);
    const rawTarget = typeof body?.targetUid === 'string' ? body.targetUid.trim() : '';
    const targetUid = rawTarget || decoded.uid;
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      return jsonResponse({ message: 'Invalid user ID.' }, 400);
    }

    const prefix = kvDirPrefix(env);
    if (targetUid !== decoded.uid) {
      const adminDir = await getDirEntry(kv, 'elecgic', prefix);
      let isCallerAdmin = adminDir?.uid === decoded.uid;
      if (!isCallerAdmin) {
        const { projectId, databaseId } = getFirebaseMeta(env);
        if (projectId) {
          try {
            const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/usernames/elecgic`;
            const resp = await fetch(adminDocUrl);
            if (resp.ok) {
              const json = (await resp.json()) as { fields?: { uid?: { stringValue?: string } } };
              isCallerAdmin = json?.fields?.uid?.stringValue === decoded.uid;
            }
          } catch {
            // ignore lookup error
          }
        }
      }
      if (!isCallerAdmin) {
        return jsonResponse(
          { message: 'Only the account owner or administrator can purge this directory entry.' },
          403
        );
      }
    }

    const usernames = await getUidUsernames(kv, targetUid, prefix);
    let removedCount = 0;
    for (const uname of usernames) {
      const entry = await getDirEntry(kv, uname, prefix);
      if (entry?.uid === targetUid) {
        const realLower = entry.email.toLowerCase();
        const authLower = (entry.authEmail || entry.email).toLowerCase();
        const realCanonical = canonicalEmailKey(realLower);
        const [realOwner, authOwner, canonicalOwner] = await Promise.all([
          getEmailOwner(kv, realLower, prefix),
          authLower !== realLower ? getEmailOwner(kv, authLower, prefix) : Promise.resolve(null),
          realCanonical !== realLower && realCanonical !== authLower
            ? getEmailOwner(kv, realCanonical, prefix)
            : Promise.resolve(null),
        ]);
        const delTasks: Array<Promise<unknown>> = [
          kv.delete(`${prefix}dir:${uname}`),
          removeEmailAccount(kv, baseEmailOf(realLower), uname, prefix),
        ];
        if (realOwner === targetUid) delTasks.push(kv.delete(`${prefix}email:${realLower}`));
        if (authOwner === targetUid) delTasks.push(kv.delete(`${prefix}email:${authLower}`));
        if (canonicalOwner === targetUid) delTasks.push(kv.delete(`${prefix}email:${realCanonical}`));
        await Promise.all(delTasks);
        removedCount += 1;
      }
    }
    await kv.delete(`${prefix}uid_dirs:${targetUid}`);
    return jsonResponse({ purged: true, removedCount });
  }

  // GET /api/admin/storage-stats (@elecgic admin only; reports real B2 bucket bytes vs 10 GB quota)
  if (method === 'GET' && path === '/api/admin/storage-stats') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    const kv = env.CHATLY_KV;
    const prefix = kvDirPrefix(env);
    let isCallerAdmin = false;
    if (kv) {
      const adminDir = await getDirEntry(kv, 'elecgic', prefix);
      if (adminDir?.uid === decoded.uid) isCallerAdmin = true;
    }
    if (!isCallerAdmin) {
      const { projectId, databaseId } = getFirebaseMeta(env);
      if (projectId) {
        try {
          const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/usernames/elecgic`;
          const resp = await fetch(adminDocUrl);
          if (resp.ok) {
            const json = (await resp.json()) as { fields?: { uid?: { stringValue?: string } } };
            isCallerAdmin = json?.fields?.uid?.stringValue === decoded.uid;
          }
        } catch {
          // ignore lookup failure
        }
      }
    }
    if (!isCallerAdmin) {
      return jsonResponse({ message: 'Administrator privileges required.' }, 403);
    }

    const quotaBytes = 10 * 1024 * 1024 * 1024;
    if (!isB2Configured(env)) {
      return jsonResponse({
        quotaBytes,
        b2Configured: false,
        b2Bytes: 0,
        b2FileCount: 0,
        localBytes: 0,
        localFileCount: 0,
      });
    }

    let b2Bytes = 0;
    let b2FileCount = 0;
    try {
      let b2Auth = await getB2Auth(env);
      let nextFileName: string | null = null;
      for (let page = 0; page < 5; page += 1) {
        const listOnce = (token: string, apiUrl: string, bucketId: string) =>
          fetch(`${apiUrl}/b2api/v3/b2_list_file_names`, {
            method: 'POST',
            headers: {
              Authorization: token,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              bucketId,
              maxFileCount: 1000,
              ...(nextFileName ? { startFileName: nextFileName } : {}),
            }),
          });
        let listResp = await listOnce(b2Auth.authorizationToken, b2Auth.apiUrl, b2Auth.bucketId);
        if (listResp.status === 401) {
          cachedB2Auth = null;
          b2Auth = await getB2Auth(env);
          listResp = await listOnce(b2Auth.authorizationToken, b2Auth.apiUrl, b2Auth.bucketId);
        }
        if (!listResp.ok) break;
        const listData = (await listResp.json()) as {
          files?: Array<{ contentLength?: number }>;
          nextFileName?: string | null;
        };
        const items = Array.isArray(listData.files) ? listData.files : [];
        for (const item of items) {
          b2Bytes += Number(item.contentLength) || 0;
          b2FileCount += 1;
        }
        if (!listData.nextFileName) break;
        nextFileName = listData.nextFileName;
      }
    } catch {
      // non-fatal B2 stats fallback
    }

    return jsonResponse({
      quotaBytes,
      b2Configured: true,
      b2Bytes,
      b2FileCount,
      localBytes: 0,
      localFileCount: 0,
    });
  }

  // POST /api/admin/wipe-all-data (@elecgic admin only; chunked across firestore, kv, finalize)
  if (method === 'POST' && path === '/api/admin/wipe-all-data') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    const body = await readJsonBody(request);
    if (!body) return jsonResponse({ message: 'Invalid JSON body.' }, 400);

    const confirmText = typeof body.confirmText === 'string' ? body.confirmText.trim() : '';
    if (confirmText !== 'DELETE ALL CHATLY DATA') {
      return jsonResponse(
        { message: 'Confirmation phrase must be exactly "DELETE ALL CHATLY DATA".' },
        400
      );
    }

    const phase =
      body.phase === 'firestore' || body.phase === 'kv' || body.phase === 'finalize'
        ? body.phase
        : '';
    if (!phase) {
      return jsonResponse({ message: 'Invalid wipe phase.' }, 400);
    }

    const preserveConfigAndBuilds = body.preserveConfigAndBuilds !== false;
    const keepCurrentAdmin = body.keepCurrentAdmin === true;
    const groupIndexRaw = Number(body.groupIndex);
    const groupIndex = Number.isFinite(groupIndexRaw) && groupIndexRaw >= 0 ? Math.floor(groupIndexRaw) : 0;

    const sa = parseFirebaseServiceAccount(env);
    if (!sa) {
      return jsonResponse(
        {
          errorCode: 'SERVICE_ACCOUNT_REQUIRED',
          message:
            'FIREBASE_SERVICE_ACCOUNT_JSON must be configured in Cloudflare Pages secrets to wipe all Chatly data.',
        },
        503
      );
    }

    const { projectId, databaseId } = getFirebaseMeta(env);
    const effectiveProject = sa.project_id || projectId;
    if (!effectiveProject) {
      return jsonResponse({ message: 'Firebase project ID is not configured.' }, 500);
    }

    const kv = requireKv(env);
    const prefix = kvDirPrefix(env);

    // Strictly verify caller is the @elecgic admin against Firestore (fail closed)
    let accessToken = '';
    try {
      accessToken = await getFirebaseAdminAccessToken(sa);
    } catch {
      return jsonResponse({ message: 'Failed to authenticate Firebase Admin service account.' }, 500);
    }

    const docBase = `projects/${effectiveProject}/databases/${databaseId}/documents`;
    const firestoreBaseUrl = `https://firestore.googleapis.com/v1/${docBase}`;

    let isCallerAdmin = false;
    try {
      const adminResp = await fetch(`${firestoreBaseUrl}/usernames/elecgic`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (adminResp.ok) {
        const adminJson = (await adminResp.json()) as {
          fields?: { uid?: { stringValue?: string } };
        };
        isCallerAdmin = adminJson?.fields?.uid?.stringValue === decoded.uid;
      } else if (adminResp.status === 404 && kv) {
        const adminDir = await getDirEntry(kv, 'elecgic', prefix);
        isCallerAdmin = adminDir?.uid === decoded.uid;
      }
    } catch {
      return jsonResponse({ message: 'Unable to verify administrator privileges.' }, 503);
    }

    if (!isCallerAdmin) {
      return jsonResponse(
        { message: 'Only the @elecgic administrator can wipe all Chatly data.' },
        403
      );
    }

    const isProtectedDuringWipe = (docName: string, alwaysHoldAdmin: boolean): boolean => {
      if (preserveConfigAndBuilds) {
        if (docName.includes('/documents/adminConfig/') || docName.includes('/documents/desktopBuilds/')) {
          return true;
        }
      }
      if (alwaysHoldAdmin) {
        if (docName.endsWith('/documents/usernames/elecgic')) return true;
        if (
          docName.endsWith(`/documents/users/${decoded.uid}`) ||
          docName.includes(`/documents/users/${decoded.uid}/`)
        ) {
          return true;
        }
        if (
          docName.endsWith(`/documents/accountProfiles/${decoded.uid}`) ||
          docName.includes(`/documents/accountProfiles/${decoded.uid}/`)
        ) {
          return true;
        }
      }
      return false;
    };

    const queryGroupDocNames = async (collectionId: string, limitCount = 200): Promise<string[]> => {
      const resp = await fetch(`${firestoreBaseUrl}:runQuery`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId, allDescendants: true }],
            select: { fields: [{ fieldPath: '__name__' }] },
            limit: limitCount,
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore query failed for ${collectionId} (HTTP ${resp.status})`);
      }
      const rows = (await resp.json()) as Array<{ document?: { name?: string } }>;
      if (!Array.isArray(rows)) return [];
      return rows
        .map((r) => r?.document?.name || '')
        .filter((name) => Boolean(name));
    };

    const commitDeletes = async (docNames: string[]): Promise<number> => {
      if (docNames.length === 0) return 0;
      const resp = await fetch(`${firestoreBaseUrl}:commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: docNames.map((name) => ({ delete: name })),
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore batch delete failed (HTTP ${resp.status})`);
      }
      return docNames.length;
    };

    const baseGroups = [
      'private',
      'blockedUsers',
      'friends',
      'sessions',
      'profiles',
      'members',
      'messages',
      'typing',
      'candidates',
      'chunks',
      'friendRequests',
      'notifications',
      'groupInvites',
      'userReports',
      'scheduledMessages',
      'bannedUsers',
      'kickedUsers',
      'adminLogs',
      'accountDeletions',
      'accountProfiles',
      'calls',
      'uploadedFiles',
      'conversations',
      'users',
      'usernames',
    ];
    const groups = preserveConfigAndBuilds
      ? baseGroups
      : [...baseGroups, 'adminConfig', 'desktopBuilds'];

    // Phase 1: Wipe Firestore collections/subcollections (keep admin doc until finalize so auth stays valid)
    if (phase === 'firestore') {
      const MAX_GROUPS_PER_CALL = 4;
      let idx = groupIndex;
      let firestoreDeleted = 0;
      const toDelete: string[] = [];

      try {
        let scanned = 0;
        while (idx < groups.length && scanned < MAX_GROUPS_PER_CALL && toDelete.length < 200) {
          const collectionId = groups[idx];
          const names = await queryGroupDocNames(collectionId, 200);
          scanned += 1;
          const deletable = names.filter((n) => !isProtectedDuringWipe(n, true));
          for (const n of deletable) {
            if (toDelete.length < 200) toDelete.push(n);
          }
          if (deletable.length === 0 || names.length < 200) {
            idx += 1;
          } else {
            break;
          }
        }
        firestoreDeleted = await commitDeletes(toDelete);
      } catch (err) {
        return jsonResponse(
          { message: (err as Error)?.message || 'Failed to delete Firestore data.' },
          500
        );
      }

      return jsonResponse({
        ok: true,
        phase: 'firestore',
        nextGroupIndex: idx,
        totalGroups: groups.length,
        hasMore: idx < groups.length,
        firestoreDeleted,
      });
    }

    // Phase 2: Wipe Cloudflare KV directory/OTP/rate-limit keys (capped at 30 deletes per call)
    if (phase === 'kv') {
      if (!kv || typeof kv.list !== 'function') {
        return jsonResponse({ ok: true, phase: 'kv', hasMore: false, kvDeleted: 0 });
      }
      const adminEmailLower = (decoded.email || '').trim().toLowerCase();
      const adminBase = adminEmailLower ? baseEmailOf(adminEmailLower) : '';
      const adminCanonical = adminEmailLower ? canonicalEmailKey(adminEmailLower) : '';
      const keepKeys = new Set<string>();
      if (keepCurrentAdmin) {
        keepKeys.add(`${prefix}dir:elecgic`);
        keepKeys.add(`${prefix}uid_dirs:${decoded.uid}`);
        if (adminEmailLower) keepKeys.add(`${prefix}email:${adminEmailLower}`);
        if (adminBase) keepKeys.add(`${prefix}email:${adminBase}`);
        if (adminCanonical) keepKeys.add(`${prefix}email:${adminCanonical}`);
        if (adminBase) keepKeys.add(`${prefix}email_accounts:${adminBase}`);
        if (adminCanonical) keepKeys.add(`${prefix}email_accounts:${adminCanonical}`);
      }

      try {
        const listed = await kv.list({ limit: 500 });
        const wipeable = (listed.keys || [])
          .map((k) => k.name)
          .filter((name) => {
            if (keepKeys.has(name)) return false;
            return (
              name.startsWith(prefix) ||
              name.startsWith('otp:') ||
              name.startsWith('pwotp:') ||
              name.startsWith('rl:')
            );
          });
        const batch = wipeable.slice(0, 30);
        await Promise.all(batch.map((k) => kv.delete(k)));
        const hasMore = wipeable.length > batch.length || Boolean(listed.list_complete === false);
        return jsonResponse({
          ok: true,
          phase: 'kv',
          hasMore,
          kvDeleted: batch.length,
        });
      } catch (err) {
        return jsonResponse(
          { message: (err as Error)?.message || 'Failed to delete KV directory entries.' },
          500
        );
      }
    }

    // Phase 3: Delete Firebase Auth users + (optionally) caller's own admin docs & Auth user last
    let authDeleted = 0;
    let firestoreDeleted = 0;
    let hasMoreAuth = false;

    try {
      const listResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(effectiveProject)}/accounts:batchGet?maxResults=500`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!listResp.ok) {
        return jsonResponse(
          { message: `Failed to list Firebase Auth users (HTTP ${listResp.status}).` },
          500
        );
      }
      const listData = (await listResp.json()) as {
        users?: Array<{ localId?: string }>;
        nextPageToken?: string;
      };
      const allUids = (listData.users || [])
        .map((u) => u.localId || '')
        .filter((uid) => Boolean(uid));
      const uidsToDelete = allUids.filter((uid) => uid !== decoded.uid);

      if (uidsToDelete.length > 0) {
        const delResp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(effectiveProject)}/accounts:batchDelete`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ localIds: uidsToDelete, force: true }),
          }
        );
        if (!delResp.ok) {
          return jsonResponse(
            { message: `Failed to delete Firebase Auth users (HTTP ${delResp.status}).` },
            500
          );
        }
        authDeleted += uidsToDelete.length;
      }

      hasMoreAuth = Boolean(listData.nextPageToken);
      if (hasMoreAuth) {
        return jsonResponse({
          ok: true,
          phase: 'finalize',
          hasMore: true,
          authDeleted,
          firestoreDeleted,
        });
      }

      if (!keepCurrentAdmin) {
        // Delete held-back caller subcollections + profile + username mapping
        const adminDocsToDelete: string[] = [];
        const adminSubcollections = ['private', 'blockedUsers', 'friends', 'sessions', 'profiles'];
        for (const sub of adminSubcollections) {
          const names = await queryGroupDocNames(sub, 50).catch(() => []);
          for (const n of names) {
            if (
              n.includes(`/documents/users/${decoded.uid}/`) ||
              n.includes(`/documents/accountProfiles/${decoded.uid}/`)
            ) {
              adminDocsToDelete.push(n);
            }
          }
        }
        adminDocsToDelete.push(
          `${docBase}/users/${decoded.uid}`,
          `${docBase}/accountProfiles/${decoded.uid}`,
          `${docBase}/usernames/elecgic`
        );
        firestoreDeleted = await commitDeletes(adminDocsToDelete);

        // Delete caller's own Auth account very last
        const selfDelResp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(effectiveProject)}/accounts:batchDelete`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ localIds: [decoded.uid], force: true }),
          }
        );
        if (selfDelResp.ok) {
          authDeleted += 1;
        }
      }
    } catch (err) {
      return jsonResponse(
        { message: (err as Error)?.message || 'Failed to finalize account deletion.' },
        500
      );
    }

    return jsonResponse({
      ok: true,
      phase: 'finalize',
      hasMore: false,
      done: true,
      authDeleted,
      firestoreDeleted,
    });
  }

  // GET /api/rtc/ice-servers
  if (method === 'GET' && path === '/api/rtc/ice-servers') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      {
        urls: [
          'stun:stun.l.google.com:19302',
          'stun:stun1.l.google.com:19302',
          'stun:stun2.l.google.com:19302',
          'stun:stun.cloudflare.com:3478',
        ],
      },
    ];
    if (env.TURN_URL?.trim()) {
      iceServers.push({
        urls: env.TURN_URL.trim(),
        username: env.TURN_USERNAME?.trim() || undefined,
        credential: env.TURN_CREDENTIAL?.trim() || undefined,
      });
    }
    return jsonResponse({ iceServers });
  }

  // GET /api/link-preview
  if (method === 'GET' && path === '/api/link-preview') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    if (!(await checkRateLimit(env, `link-preview:${decoded.uid}`, 40, 60 * 1000))) {
      return jsonResponse({ message: 'Too many link preview requests. Please wait a moment.' }, 429);
    }

    const rawUrl = (url.searchParams.get('url') || '').trim();
    const validatedUrl = validatePublicHttpUrl(rawUrl);
    if (!validatedUrl) {
      return jsonResponse({ message: 'Invalid or unsupported URL.' }, 400);
    }

    const cacheKey = `lp:${validatedUrl.toString()}`;
    if (env.CHATLY_KV) {
      try {
        const cachedRaw = await env.CHATLY_KV.get(cacheKey);
        if (cachedRaw) {
          if (cachedRaw === 'null') {
            return jsonResponse({ message: 'No preview available for this link.' }, 404);
          }
          return jsonResponse(JSON.parse(cachedRaw));
        }
      } catch {
        // ignore cache read error
      }
    }

    const yt = extractYouTubeInfo(validatedUrl);
    if (yt) {
      const canonicalYt = yt.isShort
        ? `https://www.youtube.com/shorts/${yt.videoId}`
        : `https://www.youtube.com/watch?v=${yt.videoId}`;
      const fallbackThumb = `https://i.ytimg.com/vi/${yt.videoId}/hqdefault.jpg`;

      const oembedPromise = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), LINK_PREVIEW_TIMEOUT_MS);
        try {
          const resp = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalYt)}&format=json`,
            { signal: controller.signal }
          );
          if (!resp.ok) return null;
          return (await resp.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      })();

      const [oembed, htmlResult] = await Promise.all([oembedPromise, fetchSafeHtml(validatedUrl)]);
      const parsedMeta = htmlResult ? parseHtmlMeta(htmlResult.html) : null;
      const payload: LinkPreviewPayload = {
        url: validatedUrl.toString(),
        domain: validatedUrl.hostname.toLowerCase(),
        title: (oembed?.title || parsedMeta?.title || 'YouTube Video').slice(0, 200),
        description: (parsedMeta?.description || oembed?.author_name || '').slice(0, 280),
        image:
          sanitizeExternalUrl(oembed?.thumbnail_url || '') ||
          sanitizeExternalUrl(parsedMeta?.image || '', htmlResult?.finalUrl.toString()) ||
          fallbackThumb,
        siteName: 'YouTube',
        isVideo: true,
        videoId: yt.videoId,
        isShort: yt.isShort,
      };
      if (env.CHATLY_KV) {
        await env.CHATLY_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: LINK_PREVIEW_TTL_SEC }).catch(() => {});
      }
      return jsonResponse(payload);
    }

    const htmlResult = await fetchSafeHtml(validatedUrl);
    if (!htmlResult) {
      if (env.CHATLY_KV) {
        await env.CHATLY_KV.put(cacheKey, 'null', { expirationTtl: LINK_PREVIEW_NEG_TTL_SEC }).catch(() => {});
      }
      return jsonResponse({ message: 'No preview available for this link.' }, 404);
    }

    const meta = parseHtmlMeta(htmlResult.html);
    const safeImage = sanitizeExternalUrl(meta.image, htmlResult.finalUrl.toString());
    if (!meta.title && !meta.description && !safeImage) {
      if (env.CHATLY_KV) {
        await env.CHATLY_KV.put(cacheKey, 'null', { expirationTtl: LINK_PREVIEW_NEG_TTL_SEC }).catch(() => {});
      }
      return jsonResponse({ message: 'No preview available for this link.' }, 404);
    }

    const payload: LinkPreviewPayload = {
      url: htmlResult.finalUrl.toString(),
      domain: htmlResult.finalUrl.hostname.toLowerCase(),
      title: meta.title || htmlResult.finalUrl.hostname.toLowerCase(),
      description: meta.description.slice(0, 280),
      image: safeImage,
      siteName: meta.siteName || htmlResult.finalUrl.hostname.toLowerCase(),
      isVideo: meta.type.startsWith('video'),
    };
    if (env.CHATLY_KV) {
      await env.CHATLY_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: LINK_PREVIEW_TTL_SEC }).catch(() => {});
    }
    return jsonResponse(payload);
  }

  // GET /api/desktop/latest-release
  if (method === 'GET' && path === '/api/desktop/latest-release') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    if (!(await checkRateLimit(env, `latest-release:${decoded.uid}`, 20, 60 * 1000))) {
      return jsonResponse({ message: 'Too many requests. Please wait a moment.' }, 429);
    }

    const defaultRepo = env.GITHUB_RELEASE_REPO?.trim() || 'elecgic-1/CHATLY';
    let targetRepo = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(defaultRepo)
      ? defaultRepo
      : 'elecgic-1/CHATLY';
    let targetTag = '';
    const rawUrl = (url.searchParams.get('url') || '').trim();
    const latestOnly = url.searchParams.get('latest') === '1';

    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com') {
          const parts = parsed.pathname.split('/').filter(Boolean);
          if (
            parts.length >= 4 &&
            parts[2] === 'releases' &&
            /^[a-zA-Z0-9._-]+$/.test(parts[0]) &&
            /^[a-zA-Z0-9._-]+$/.test(parts[1])
          ) {
            targetRepo = `${parts[0]}/${parts[1]}`;
            if (!latestOnly && (parts[3] === 'tag' || parts[3] === 'download') && parts[4]) {
              const candidateTag = decodeURIComponent(parts[4]);
              if (/^[a-zA-Z0-9._-]{1,120}$/.test(candidateTag)) {
                targetTag = candidateTag;
              }
            }
          }
        }
      } catch {
        // ignore invalid optional URL
      }
    }

    const fallback = getBundledDesktopFallback();
    const urlBuildCode = latestOnly ? '' : extractBuildCodeFromFilename(rawUrl);
    const ghHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ChatlyReleaseSync/1.0',
    };
    if (env.GITHUB_TOKEN?.trim()) {
      ghHeaders.Authorization = `Bearer ${env.GITHUB_TOKEN.trim()}`;
    }

    interface GhAsset {
      name?: string;
      browser_download_url?: string;
    }
    interface GhRelease {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      draft?: boolean;
      assets?: GhAsset[];
    }

    const fetchGhJson = async (apiUrl: string): Promise<unknown | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(apiUrl, { headers: ghHeaders, signal: controller.signal });
        if (!resp.ok) return null;
        return await resp.json();
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    let release: GhRelease | null = null;
    if (targetTag) {
      release = (await fetchGhJson(
        `https://api.github.com/repos/${targetRepo}/releases/tags/${encodeURIComponent(targetTag)}`
      )) as GhRelease | null;
    }
    if (!release) {
      const latest = (await fetchGhJson(
        `https://api.github.com/repos/${targetRepo}/releases/latest`
      )) as GhRelease | null;
      if (latest && !latest.draft) release = latest;
    }
    if (!release) {
      const list = (await fetchGhJson(
        `https://api.github.com/repos/${targetRepo}/releases?per_page=10`
      )) as GhRelease[] | null;
      if (Array.isArray(list)) {
        release =
          list.find(
            (r) =>
              !r.draft &&
              ((r.tag_name || '').startsWith('desktop-v') ||
                (r.assets || []).some((a) => /\.exe$/i.test(a.name || '')))
          ) || null;
      }
    }

    if (release) {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const exeAsset =
        assets.find((a) => /build.*_e?chatly_setup\.exe$/i.test(a.name || '')) ||
        assets.find((a) => /\.exe$/i.test(a.name || ''));
      const rawDownload =
        exeAsset?.browser_download_url ||
        (!latestOnly && rawUrl.startsWith('https://') ? rawUrl : '') ||
        release.html_url ||
        '';
      let downloadUrl = '';
      try {
        const parsedDl = new URL(rawDownload);
        if (parsedDl.protocol === 'https:' || parsedDl.protocol === 'http:') {
          downloadUrl = parsedDl.toString();
        }
      } catch {
        downloadUrl = '';
      }

      const parsedBody = parseReleaseMetadataFromText(String(release.body || ''));
      const tag = String(release.tag_name || '');
      const tagVersion = tag.match(/^desktop-v(\d+(?:\.\d+)+)/i)?.[1] || '';
      const tagBuild = tag.match(/-build([a-zA-Z0-9._-]+)$/i)?.[1] || '';
      const assetBuild = extractBuildCodeFromFilename(String(exeAsset?.name || ''));
      const version = parsedBody.version || tagVersion || fallback.version;
      const buildCode =
        assetBuild || parsedBody.buildCode || tagBuild || urlBuildCode || fallback.buildCode;
      const headline =
        String(release.name || '').trim().slice(0, 120) ||
        (version && buildCode
          ? `EChatly v${version} (Build ${buildCode})`
          : version
            ? `EChatly v${version}`
            : fallback.headline);

      return jsonResponse({
        source: 'github',
        repo: targetRepo,
        tag,
        downloadUrl,
        version,
        buildCode,
        headline,
        notes: parsedBody.notes || fallback.notes,
      });
    }

    if (!targetTag) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const webResp = await fetch(`https://github.com/${targetRepo}/releases/latest`, {
          headers: { 'User-Agent': 'ChatlyReleaseSync/1.0' },
          redirect: 'follow',
          signal: controller.signal,
        });
        if (webResp.ok && webResp.url.includes('/releases/tag/')) {
          const tag = decodeURIComponent(webResp.url.split('/releases/tag/')[1]?.split(/[?#]/)[0] || '');
          if (tag) {
            let downloadUrl = `https://github.com/${targetRepo}/releases/tag/${encodeURIComponent(tag)}`;
            let assetBuild = '';
            try {
              const assetsResp = await fetch(
                `https://github.com/${targetRepo}/releases/expanded_assets/${encodeURIComponent(tag)}`,
                { headers: { 'User-Agent': 'ChatlyReleaseSync/1.0' }, signal: controller.signal }
              );
              if (assetsResp.ok) {
                const html = await assetsResp.text();
                const exeMatch =
                  html.match(/href="(\/[^"]+\/releases\/download\/[^"]*build[^"]*_e?chatly_setup\.exe)"/i) ||
                  html.match(/href="(\/[^"]+\/releases\/download\/[^"]+\.exe)"/i);
                if (exeMatch?.[1]) {
                  downloadUrl = `https://github.com${exeMatch[1]}`;
                  assetBuild = extractBuildCodeFromFilename(exeMatch[1]);
                }
              }
            } catch {
              // ignore expanded_assets failure
            }

            const tagVersion = tag.match(/^desktop-v(\d+(?:\.\d+)+)/i)?.[1] || '';
            const tagBuild = tag.match(/-build([a-zA-Z0-9._-]+)$/i)?.[1] || '';
            const version = tagVersion || fallback.version;
            const buildCode = assetBuild || tagBuild || fallback.buildCode;
            const headline =
              version && buildCode
                ? `EChatly v${version} (Build ${buildCode})`
                : version
                  ? `EChatly v${version}`
                  : fallback.headline;

            return jsonResponse({
              source: 'github',
              repo: targetRepo,
              tag,
              downloadUrl,
              version,
              buildCode,
              headline,
              notes: fallback.notes,
            });
          }
        }
      } catch {
        // fall through to bundled metadata fallback
      } finally {
        clearTimeout(timer);
      }
    }

    return jsonResponse({
      source: 'local',
      repo: targetRepo,
      tag: '',
      downloadUrl: '',
      version: fallback.version,
      buildCode: urlBuildCode || fallback.buildCode,
      headline:
        fallback.version && (urlBuildCode || fallback.buildCode)
          ? `EChatly v${fallback.version} (Build ${urlBuildCode || fallback.buildCode})`
          : fallback.headline,
      notes: fallback.notes,
    });
  }

  // GET /api/desktop/release-history (restores all released builds from GitHub Releases + bundled build-history.json)
  if (method === 'GET' && path === '/api/desktop/release-history') {
    const decoded = await verifyBearerToken(request, env);
    if (!decoded) return jsonResponse({ message: 'Authentication required.' }, 401);

    if (!(await checkRateLimit(env, `release-history:${decoded.uid}`, 12, 60 * 1000))) {
      return jsonResponse({ message: 'Too many requests. Please wait a moment.' }, 429);
    }

    const defaultRepo = env.GITHUB_RELEASE_REPO?.trim() || 'elecgic-1/CHATLY';
    const targetRepo = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(defaultRepo)
      ? defaultRepo
      : 'elecgic-1/CHATLY';
    const ghHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ChatlyReleaseSync/1.0',
    };
    if (env.GITHUB_TOKEN?.trim()) {
      ghHeaders.Authorization = `Bearer ${env.GITHUB_TOKEN.trim()}`;
    }

    const byCode = new Map<string, { formatCode: string; version: string; publishedAtMs: number }>();
    const addBuild = (rawCode: string, rawVersion: string, publishedAtMs = 0) => {
      const code = rawCode.trim();
      if (!code) return;
      const key = code.toLowerCase();
      const ver = rawVersion.trim().replace(/^v/i, '');
      const existing = byCode.get(key);
      if (existing) {
        if (!existing.version && ver) existing.version = ver;
        if (publishedAtMs > 0 && (existing.publishedAtMs === 0 || publishedAtMs < existing.publishedAtMs)) {
          existing.publishedAtMs = publishedAtMs;
        }
        return;
      }
      byCode.set(key, { formatCode: code, version: ver, publishedAtMs });
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    let githubCount = 0;
    try {
      const resp = await fetch(`https://api.github.com/repos/${targetRepo}/releases?per_page=100`, {
        headers: ghHeaders,
        signal: controller.signal,
      });
      if (resp.ok) {
        const list = (await resp.json()) as Array<{
          tag_name?: string;
          body?: string;
          draft?: boolean;
          published_at?: string;
          assets?: Array<{ name?: string }>;
        }>;
        if (Array.isArray(list)) {
          for (const rel of list) {
            if (rel.draft) continue;
            const tag = String(rel.tag_name || '');
            const assets = Array.isArray(rel.assets) ? rel.assets : [];
            const exeAsset =
              assets.find((a) => /build.*_e?chatly_setup\.exe$/i.test(a.name || '')) ||
              assets.find((a) => /\.exe$/i.test(a.name || ''));
            const parsedBody = parseReleaseMetadataFromText(String(rel.body || ''));
            const tagVersion = tag.match(/^desktop-v(\d+(?:\.\d+)+)/i)?.[1] || '';
            const tagBuild = tag.match(/-build([a-zA-Z0-9._-]+)$/i)?.[1] || '';
            const assetBuild = extractBuildCodeFromFilename(String(exeAsset?.name || ''));
            const version = parsedBody.version || tagVersion;
            const buildCode = assetBuild || parsedBody.buildCode || tagBuild;
            if (!buildCode && !tag.startsWith('desktop-v')) continue;
            if (buildCode) {
              const ms = rel.published_at ? Date.parse(rel.published_at) || 0 : 0;
              addBuild(buildCode, version, ms);
              githubCount += 1;
            }
          }
        }
      }
    } catch {
      // fall back to bundled build history below
    } finally {
      clearTimeout(timer);
    }

    const fallback = getBundledDesktopFallback();
    if (fallback.buildCode) {
      addBuild(fallback.buildCode, fallback.version, 0);
    }
    for (const hist of HISTORICAL_DESKTOP_BUILDS) {
      addBuild(hist.formatCode, hist.version, hist.publishedAtMs);
    }
    if (Array.isArray(desktopBuildHistory)) {
      for (const item of desktopBuildHistory) {
        if (typeof item === 'string' && item.trim()) {
          const clean = item.trim();
          const inferred =
            clean === fallback.buildCode ? fallback.version : inferVersionFromBuildCode(clean);
          addBuild(clean, inferred, 0);
        }
      }
    }

    return jsonResponse({
      repo: targetRepo,
      githubCount,
      builds: Array.from(byCode.values()),
    });
  }

  return jsonResponse({ message: 'API endpoint not found.' }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, url, env);
    }

    const host = url.hostname.toLowerCase();
    if (
      host === 'chatly.devs.li' &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      const target = new URL(url.pathname + url.search, 'https://echatly.devs.li');
      return Response.redirect(target.toString(), 301);
    }

    const assetResp = await env.ASSETS.fetch(request);
    if (
      assetResp.status === 404 &&
      request.method === 'GET' &&
      !url.pathname.includes('.') &&
      (request.headers.get('Accept') || '').includes('text/html')
    ) {
      return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin).toString(), request));
    }
    return assetResp;
  },
};
