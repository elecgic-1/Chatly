import express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { cert, getApps, getApp, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import {
  HISTORICAL_DESKTOP_BUILDS,
  inferVersionFromBuildCode,
} from './src/constants/desktopBuildsArchive.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase client config (non-secret project metadata)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(firebaseConfigPath)
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'))
  : { projectId: '', apiKey: '' };

function parseServiceAccountEnv(): (ServiceAccount & { project_id?: string }) | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ServiceAccount & {
      client_email?: string;
      private_key?: string;
      project_id?: string;
    };
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.includes('@') &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('PRIVATE KEY')
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

const parsedServiceAccount = parseServiceAccountEnv();
const hasServiceAccountCredentials = Boolean(
  parsedServiceAccount || process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
);

const adminApp =
  firebaseConfig.projectId && firebaseConfig.projectId !== 'remixed-project-id'
    ? getApps().length
      ? getApp()
      : parsedServiceAccount
        ? initializeApp({
            credential: cert(parsedServiceAccount),
            projectId: firebaseConfig.projectId || parsedServiceAccount.project_id,
          })
        : initializeApp({ projectId: firebaseConfig.projectId })
    : null;

const OTP_SECRET = process.env.OTP_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');
const OTP_TTL_MS = 15 * 60 * 1000; // 15 minutes
const RESEND_COOLDOWN_MS = 120 * 1000; // 120 seconds
const MAX_OTP_ATTEMPTS = 5;
const MAX_OTP_SENDS_PER_HOUR = 6;

// Server-private directory file (never exposed publicly)
const DATA_DIR = path.resolve(__dirname, '.data');
const safeProj = String(firebaseConfig.projectId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
const safeDb = String(firebaseConfig.firestoreDatabaseId || '(default)').replace(/[^a-zA-Z0-9_-]/g, '_');
const DIRECTORY_FILE =
  safeProj === 'kinetic-fx-kj1d7' && safeDb === 'ai-studio-07ca2f81-9424-4077-bccc-6451a4467a1f'
    ? path.join(DATA_DIR, 'auth_directory.json')
    : path.join(DATA_DIR, `auth_directory_${safeProj}_${safeDb}.json`);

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

const otpStore = new Map<string, OtpRecord>();
const passwordOtpStore = new Map<string, OtpRecord>();
const loginRateLimits = new Map<string, RateLimitBucket>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readDirectory(): Record<string, DirectoryEntry> {
  ensureDataDir();
  if (!fs.existsSync(DIRECTORY_FILE)) {
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(DIRECTORY_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function writeDirectory(data: Record<string, DirectoryEntry>): void {
  ensureDataDir();
  fs.writeFileSync(DIRECTORY_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function hashOtp(otp: string, salt: string): string {
  return crypto.createHmac('sha256', OTP_SECRET).update(`${salt}:${otp}`).digest('hex');
}

function signProofToken(payload: { email: string; purpose: string; verifiedAt: number }): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', OTP_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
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

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function verifyProofToken(token: string, expectedEmail: string, expectedPurposes?: OtpPurpose[]): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', OTP_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as {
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
      ageMs <= 15 * 60 * 1000
    );
  } catch {
    return false;
  }
}

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = loginRateLimits.get(key);
  if (!bucket || now > bucket.resetAt) {
    loginRateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

async function sendOtpEmail(
  toEmail: string,
  otpCode: string,
  displayName: string,
  purpose: OtpPurpose = 'register'
): Promise<{ ok: boolean; error?: string }> {
  const gmailRelayUrl = process.env.GMAIL_RELAY_URL?.trim();
  const gmailRelaySecret = process.env.GMAIL_RELAY_SECRET?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const sendgridKey = process.env.SENDGRID_API_KEY?.trim();
  const fromAddress = process.env.EMAIL_FROM?.trim() || 'EChatly <onboarding@resend.dev>';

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

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (gmailRelaySecret) {
      headers['Authorization'] = `Bearer ${gmailRelaySecret}`;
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
      return { ok: false, error: `Gmail Relay error (${resp.status}): ${rawText}` };
    }
    try {
      const json = JSON.parse(rawText);
      if (json && (json.ok === false || json.success === false || json.error)) {
        return { ok: false, error: `Gmail Relay error: ${json.error || 'Relay rejected request'}` };
      }
    } catch {
      // Non-JSON 2xx response from Apps Script/relay is acceptable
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
      body: JSON.stringify({
        from: fromAddress,
        to: [toEmail],
        subject,
        html: htmlContent,
      }),
    });
    if (!resp.ok) {
      const text = await resp.text();
      return { ok: false, error: `Resend API error (${resp.status}): ${text}` };
    }
    return { ok: true };
  }

  if (sendgridKey) {
    const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sendgridKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: toEmail }] }],
        from: { email: fromAddress.includes('<') ? fromAddress.match(/<(.+)>/)?.[1] || fromAddress : fromAddress, name: 'EChatly' },
        subject,
        content: [{ type: 'text/html', value: htmlContent }],
      }),
    });
    if (!resp.ok) {
      const text = await resp.text();
      return { ok: false, error: `SendGrid API error (${resp.status}): ${text}` };
    }
    return { ok: true };
  }

  return {
    ok: false,
    error: 'EMAIL_PROVIDER_NOT_CONFIGURED',
  };
}

async function verifyBearerToken(req: express.Request): Promise<{ uid: string; email?: string; email_verified?: boolean } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ') || !adminApp) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      email_verified: decoded.email_verified,
    };
  } catch {
    return null;
  }
}

const UPLOAD_ROOT = path.join(DATA_DIR, 'uploads');
const SAFE_UPLOAD_FOLDERS = new Set(['conversations', 'avatars', 'groups', 'documents']);
const ALLOWED_UPLOAD_MIME_TO_EXT: Record<string, string> = {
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
const SAFE_TEXT_CODE_EXTENSIONS = new Set([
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
const INLINE_SAFE_MIME_PREFIXES = ['image/', 'video/', 'audio/'];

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

function isB2Configured(): boolean {
  return Boolean(process.env.B2_KEY_ID?.trim() && process.env.B2_APPLICATION_KEY?.trim());
}

async function getB2Auth(forceRefresh = false): Promise<B2AuthCache> {
  const keyId = process.env.B2_KEY_ID?.trim() || '';
  const appKey = process.env.B2_APPLICATION_KEY?.trim() || '';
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

  const basic = Buffer.from(`${keyId}:${appKey}`).toString('base64');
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

  let bucketId = (process.env.B2_BUCKET_ID || storageApi.bucketId || '').trim();
  let bucketName = (process.env.B2_BUCKET_NAME || storageApi.bucketName || '').trim();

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
    throw new Error('Backblaze B2 bucket could not be resolved.');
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Authenticated file upload to Backblaze B2
  app.post(
    '/api/storage/upload',
    express.raw({ type: '*/*', limit: '22mb' }),
    async (req, res) => {
      if (!isB2Configured()) {
        res.status(503).json({
          errorCode: 'B2_NOT_CONFIGURED',
          message: 'Backblaze B2 storage is not configured.',
        });
        return;
      }
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ message: 'Authentication required to upload files.' });
        return;
      }
      if (!checkRateLimit(`b2_up:${decoded.uid}`, 60, 10 * 60 * 1000)) {
        res.status(429).json({ message: 'Too many uploads. Please wait a moment.' });
        return;
      }

      const folderHeader = String(req.headers['x-upload-folder'] || 'conversations').trim();
      const folder = SAFE_UPLOAD_FOLDERS.has(folderHeader) ? folderHeader : 'conversations';
      const rawNameHeader = String(req.headers['x-file-name'] || 'attachment');
      let originalName = 'attachment';
      try {
        originalName = decodeURIComponent(rawNameHeader);
      } catch {
        originalName = rawNameHeader;
      }

      const mimeRaw = String(req.headers['x-file-type'] || 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length === 0) {
        res.status(400).json({ message: 'Uploaded file is empty.' });
        return;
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
      if (bodyBuffer.length > maxBytes) {
        res.status(413).json({
          message: isVideo
            ? 'Videos must be 20 MB or smaller.'
            : isAudio
              ? 'Voice messages must be 15 MB or smaller.'
              : isImage
                ? 'Images must be 10 MB or smaller.'
                : 'Files must be 20 MB or smaller.',
        });
        return;
      }

      const rawBase = path.basename(originalName);
      const rawExt = path.extname(rawBase).toLowerCase().replace(/[^a-z0-9.]/g, '');
      const rawStem = path
        .basename(rawBase, path.extname(rawBase))
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '_')
        .replace(/^[._-]+/, '');
      const isKnownExt =
        Object.values(ALLOWED_UPLOAD_MIME_TO_EXT).includes(rawExt) ||
        SAFE_TEXT_CODE_EXTENSIONS.has(rawExt);
      const safeExt = (isKnownExt ? rawExt : '') || ALLOWED_UPLOAD_MIME_TO_EXT[mimeRaw] || '';
      if (!safeExt) {
        res.status(400).json({ message: `Unsupported file type (${mimeRaw}).` });
        return;
      }
      const sanitizedBase = `${(rawStem || 'file').slice(0, 64)}${safeExt}`;
      const storedFileName = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${sanitizedBase}`;
      const ownerFolder = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '');
      const objectKey = `${folder}/${ownerFolder}/${storedFileName}`;
      const safeUploadMime =
        mimeRaw === 'text/html' || mimeRaw === 'image/svg+xml'
          ? 'application/octet-stream'
          : mimeRaw || 'application/octet-stream';

      try {
        let b2Auth = await getB2Auth();
        let getUpResp = await fetch(`${b2Auth.apiUrl}/b2api/v3/b2_get_upload_url`, {
          method: 'POST',
          headers: {
            Authorization: b2Auth.authorizationToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ bucketId: b2Auth.bucketId }),
        });
        if (getUpResp.status === 401) {
          b2Auth = await getB2Auth(true);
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
          res.status(502).json({ message: `Backblaze B2 upload slot error (${getUpResp.status}).` });
          return;
        }
        const uploadSlot = (await getUpResp.json()) as {
          uploadUrl?: string;
          authorizationToken?: string;
        };
        if (!uploadSlot.uploadUrl || !uploadSlot.authorizationToken) {
          res.status(502).json({ message: 'Backblaze B2 returned an invalid upload URL.' });
          return;
        }
        const sha1Hex = crypto.createHash('sha1').update(bodyBuffer).digest('hex');
        const putResp = await fetch(uploadSlot.uploadUrl, {
          method: 'POST',
          headers: {
            Authorization: uploadSlot.authorizationToken,
            'X-Bz-File-Name': encodeB2FileName(objectKey),
            'Content-Type': safeUploadMime,
            'Content-Length': String(bodyBuffer.length),
            'X-Bz-Content-Sha1': sha1Hex,
          },
          body: new Uint8Array(bodyBuffer),
        });
        if (!putResp.ok) {
          res.status(502).json({ message: `Backblaze B2 upload failed (${putResp.status}).` });
          return;
        }

        const publicUrl = `/api/storage/file/${folder}/${encodeURIComponent(ownerFolder)}/${encodeURIComponent(storedFileName)}`;
        res.json({
          url: publicUrl,
          storagePath: `b2:${objectKey}`,
          size: bodyBuffer.length,
          mimeType: mimeRaw,
        });
      } catch {
        res.status(502).json({ message: 'Failed to upload file to Backblaze B2.' });
      }
    }
  );

  // Stream uploaded files from private Backblaze B2 bucket safely
  app.get('/api/storage/file/:folder/:ownerUid/:fileName', async (req, res) => {
    if (!isB2Configured()) {
      res.status(503).json({ message: 'Backblaze B2 storage is not configured.' });
      return;
    }
    const { folder, ownerUid, fileName } = req.params;
    if (
      !SAFE_UPLOAD_FOLDERS.has(folder) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid) ||
      !/^[a-zA-Z0-9._-]{1,160}$/.test(fileName) ||
      fileName.includes('..')
    ) {
      res.status(400).json({ message: 'Invalid file request.' });
      return;
    }

    const objectKey = `${folder}/${ownerUid}/${fileName}`;
    const rangeHeader = req.headers.range;
    try {
      let b2Auth = await getB2Auth();
      const buildHeaders = (token: string): Record<string, string> => {
        const h: Record<string, string> = { Authorization: token };
        if (rangeHeader) h.Range = rangeHeader;
        return h;
      };
      let b2Resp = await fetch(
        `${b2Auth.downloadUrl}/file/${encodeURIComponent(b2Auth.bucketName)}/${encodeB2FileName(objectKey)}`,
        { headers: buildHeaders(b2Auth.authorizationToken) }
      );
      if (b2Resp.status === 401) {
        b2Auth = await getB2Auth(true);
        b2Resp = await fetch(
          `${b2Auth.downloadUrl}/file/${encodeURIComponent(b2Auth.bucketName)}/${encodeB2FileName(objectKey)}`,
          { headers: buildHeaders(b2Auth.authorizationToken) }
        );
      }
      if (b2Resp.status === 404) {
        res.status(404).json({ message: 'File not found.' });
        return;
      }
      if (!b2Resp.ok && b2Resp.status !== 206) {
        res.status(502).json({ message: `Storage fetch failed (${b2Resp.status}).` });
        return;
      }

      const ext = path.extname(fileName).toLowerCase();
      const matchedMime =
        Object.entries(ALLOWED_UPLOAD_MIME_TO_EXT).find(([, e]) => e === ext)?.[0] ||
        (SAFE_TEXT_CODE_EXTENSIONS.has(ext) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
      const isInlineSafe =
        (INLINE_SAFE_MIME_PREFIXES.some((p) => matchedMime.startsWith(p)) &&
          matchedMime !== 'image/svg+xml') ||
        matchedMime === 'application/pdf';

      res.status(b2Resp.status);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Cache-Control',
        folder === 'documents'
          ? 'private, max-age=31536000, immutable'
          : 'public, max-age=31536000, immutable'
      );
      res.setHeader('Content-Type', matchedMime);
      const len = b2Resp.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);
      const acceptRanges = b2Resp.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = b2Resp.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (!isInlineSafe) {
        const displayName = fileName.replace(/^\d+_[a-f0-9]+_/, '').replace(/["\\]/g, '_');
        res.setHeader('Content-Disposition', `attachment; filename="${displayName}"`);
      }

      const buf = Buffer.from(await b2Resp.arrayBuffer());
      res.end(buf);
    } catch {
      res.status(502).json({ message: 'Failed to retrieve file from Backblaze B2.' });
    }
  });

  // Owner-only delete for My Document files stored in Backblaze B2
  app.delete('/api/storage/file/documents/:ownerUid/:fileName', async (req, res) => {
    if (!isB2Configured()) {
      res.status(503).json({ ok: false, message: 'Backblaze B2 storage is not configured.' });
      return;
    }
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required to delete documents.' });
      return;
    }
    if (!checkRateLimit(`b2_del:${decoded.uid}`, 120, 10 * 60 * 1000)) {
      res.status(429).json({ message: 'Too many delete requests. Please wait a moment.' });
      return;
    }

    const { ownerUid, fileName } = req.params;
    if (
      !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid) ||
      !/^[a-zA-Z0-9._-]{1,160}$/.test(fileName) ||
      fileName.includes('..')
    ) {
      res.status(400).json({ message: 'Invalid document delete path.' });
      return;
    }
    const expectedOwnerFolder = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '');
    if (ownerUid !== expectedOwnerFolder) {
      res.status(403).json({ message: 'Forbidden: you can only delete your own documents.' });
      return;
    }

    const objectKey = `documents/${ownerUid}/${fileName}`;
    try {
      let b2Auth = await getB2Auth();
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
        b2Auth = await getB2Auth(true);
        listResp = await listFiles(b2Auth.authorizationToken, b2Auth.apiUrl, b2Auth.bucketId);
      }
      if (listResp.status === 403) {
        res.status(200).json({ ok: false, skipped: true, reason: 'b2_key_no_list_or_delete' });
        return;
      }
      if (!listResp.ok) {
        res.status(502).json({ message: `Backblaze B2 list error (${listResp.status}).` });
        return;
      }
      const listData = (await listResp.json()) as {
        files?: Array<{ fileId?: string; fileName?: string }>;
      };
      const exactMatches = (listData.files || []).filter(
        (f) => f.fileName === objectKey && typeof f.fileId === 'string' && f.fileId.length > 0
      );
      if (exactMatches.length === 0) {
        res.json({ ok: true, deleted: false });
        return;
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
          b2Auth = await getB2Auth(true);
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
          res.status(200).json({ ok: false, skipped: true, reason: 'b2_key_no_delete_permission' });
          return;
        }
        if (delResp.ok) {
          deletedCount += 1;
        }
      }
      res.json({ ok: true, deleted: deletedCount > 0, deletedCount });
    } catch {
      res.status(502).json({ message: 'Failed to delete document from Backblaze B2.' });
    }
  });

  // Authenticated file upload endpoint (fallback when Firebase Storage is unprovisioned)
  app.post(
    '/api/uploads',
    express.raw({ type: '*/*', limit: '22mb' }),
    async (req, res) => {
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ message: 'Authentication required to upload files.' });
        return;
      }

      const folderHeader = String(req.headers['x-upload-folder'] || 'conversations').trim();
      const folder = SAFE_UPLOAD_FOLDERS.has(folderHeader) ? folderHeader : 'conversations';
      const rawNameHeader = String(req.headers['x-file-name'] || 'attachment');
      let originalName = 'attachment';
      try {
        originalName = decodeURIComponent(rawNameHeader);
      } catch {
        originalName = rawNameHeader;
      }

      const mimeRaw = String(req.headers['x-file-type'] || 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase();

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length === 0) {
        res.status(400).json({ message: 'Uploaded file is empty.' });
        return;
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
      if (bodyBuffer.length > maxBytes) {
        res.status(413).json({
          message: isVideo
            ? 'Videos must be 20 MB or smaller.'
            : isAudio
              ? 'Voice messages must be 15 MB or smaller.'
              : isImage
                ? 'Images must be 10 MB or smaller.'
                : 'Files must be 20 MB or smaller.',
        });
        return;
      }

      const rawBase = path.basename(originalName);
      const rawExt = path.extname(rawBase).toLowerCase().replace(/[^a-z0-9.]/g, '');
      const rawStem = path
        .basename(rawBase, path.extname(rawBase))
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/^[._-]+/, '');
      const isKnownBinaryExt = Object.values(ALLOWED_UPLOAD_MIME_TO_EXT).includes(rawExt);
      const isTextCodeExt = SAFE_TEXT_CODE_EXTENSIONS.has(rawExt);
      const safeExt =
        (isKnownBinaryExt || isTextCodeExt ? rawExt : '') ||
        ALLOWED_UPLOAD_MIME_TO_EXT[mimeRaw] ||
        '';
      if (!safeExt) {
        res.status(400).json({ message: `Unsupported file type (${mimeRaw}).` });
        return;
      }
      const safeStem = (rawStem || 'file').slice(0, 64);
      const sanitizedBase = `${safeStem}${safeExt}`;

      const storedFileName = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${sanitizedBase}`;
      const ownerFolder = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '');
      const targetDir = path.resolve(UPLOAD_ROOT, folder, ownerFolder);
      const targetPath = path.resolve(targetDir, storedFileName);
      if (!targetPath.startsWith(UPLOAD_ROOT + path.sep)) {
        res.status(400).json({ message: 'Invalid upload path.' });
        return;
      }

      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(targetPath, bodyBuffer, { mode: 0o600 });

      const url = `/api/uploads/file/${folder}/${encodeURIComponent(ownerFolder)}/${encodeURIComponent(storedFileName)}`;
      res.json({
        url,
        storagePath: `server:${folder}/${ownerFolder}/${storedFileName}`,
        size: bodyBuffer.length,
        mimeType: mimeRaw,
      });
    }
  );

  // Serve uploaded files safely (no inline HTML/SVG execution)
  app.get('/api/uploads/file/:folder/:ownerUid/:fileName', (req, res) => {
    const { folder, ownerUid, fileName } = req.params;
    if (
      !SAFE_UPLOAD_FOLDERS.has(folder) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid) ||
      !/^[a-zA-Z0-9._-]{1,160}$/.test(fileName)
    ) {
      res.status(400).json({ message: 'Invalid file request.' });
      return;
    }

    const filePath = path.resolve(UPLOAD_ROOT, folder, ownerUid, fileName);
    if (!filePath.startsWith(UPLOAD_ROOT + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ message: 'File not found.' });
      return;
    }

    const ext = path.extname(fileName).toLowerCase();
    const matchedMime =
      Object.entries(ALLOWED_UPLOAD_MIME_TO_EXT).find(([, e]) => e === ext)?.[0] ||
      (SAFE_TEXT_CODE_EXTENSIONS.has(ext) ? 'text/plain; charset=utf-8' : 'application/octet-stream');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Type', matchedMime);
    const isInlineSafe =
      INLINE_SAFE_MIME_PREFIXES.some((p) => matchedMime.startsWith(p)) ||
      matchedMime === 'application/pdf';
    if (!isInlineSafe) {
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/^\d+_[a-f0-9]+_/, '')}"`);
    }
    res.sendFile(filePath);
  });

  app.use(express.json({ limit: '64kb' }));

  // Health & capabilities check (never exposes secrets)
  app.get('/api/system/capabilities', (_req, res) => {
    const hasGmailRelay = Boolean(process.env.GMAIL_RELAY_URL?.trim());
    const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
    const hasSendgrid = Boolean(process.env.SENDGRID_API_KEY?.trim());
    const hasTurn = Boolean(process.env.TURN_URL?.trim());
    const hasEmail = hasGmailRelay || hasResend || hasSendgrid;
    const serviceAccountConfigured = Boolean(adminApp && hasServiceAccountCredentials);
    const serviceAccountMatchesProject = Boolean(
      serviceAccountConfigured &&
        (!parsedServiceAccount?.project_id ||
          parsedServiceAccount.project_id === firebaseConfig.projectId)
    );
    res.json({
      emailOtpConfigured: hasEmail,
      emailProvider: hasGmailRelay ? 'gmail_relay' : hasResend ? 'resend' : hasSendgrid ? 'sendgrid' : null,
      passwordOtpConfigured: serviceAccountConfigured && hasEmail,
      serviceAccountConfigured,
      serviceAccountMatchesProject,
      turnConfigured: hasTurn,
      b2Configured: isB2Configured(),
      firebaseProjectId: firebaseConfig.projectId || null,
    });
  });

  // Check if username or email is already in backend directory
  app.post('/api/auth/check-availability', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const dir = readDirectory();

    let usernameTaken = false;
    let emailTaken = false;

    if (username) {
      const key = username.toLowerCase();
      usernameTaken = Boolean(dir[key]);
    }
    if (email) {
      const targetCanonical = canonicalEmailKey(email);
      emailTaken = Object.values(dir).some(
        (entry) =>
          canonicalEmailKey(entry.email || entry.authEmail || '') === targetCanonical ||
          entry.email.toLowerCase() === email
      );
    }

    res.json({ usernameTaken, emailTaken });
  });

  // Verify that username and email match before sending a password reset email
  app.post('/api/auth/verify-reset-pair', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`reset_pair:${ip}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({ message: 'Too many requests. Please try again in 15 minutes.' });
      return;
    }

    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/^@+/, '') : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ ok: false, message: 'Username and email do not match.' });
      return;
    }

    const dir = readDirectory();
    const entry = dir[rawUsername.toLowerCase()];
    if (!entry) {
      res.status(400).json({ ok: false, message: 'Username and email do not match.' });
      return;
    }
    const candidateBuf = Buffer.from(email);
    const expectedRealBuf = Buffer.from(entry.email.trim().toLowerCase());
    const expectedAuthBuf = Buffer.from((entry.authEmail || entry.email).trim().toLowerCase());
    const realMatch =
      candidateBuf.length === expectedRealBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedRealBuf);
    const authMatch =
      candidateBuf.length === expectedAuthBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedAuthBuf);
    if (!realMatch && !authMatch) {
      res.status(400).json({ ok: false, message: 'Username and email do not match.' });
      return;
    }

    res.json({ ok: true, authEmail: entry.authEmail || entry.email });
  });

  // Request or resend 6-digit OTP email
  app.post('/api/otp/send', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : 'there';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const purpose = req.body?.purpose === 'verify' ? 'verify' : 'register';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ message: 'Please enter a valid email address.' });
      return;
    }

    const dir = readDirectory();
    if (purpose === 'register') {
      if (username && dir[username.toLowerCase()]) {
        res.status(409).json({ message: 'This username is already taken.' });
        return;
      }
      const targetCanonical = canonicalEmailKey(email);
      const emailExists = Object.values(dir).some(
        (entry) =>
          canonicalEmailKey(entry.email || entry.authEmail || '') === targetCanonical ||
          entry.email.toLowerCase() === email
      );
      if (emailExists) {
        res.status(409).json({
          errorCode: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists. Please sign in instead.',
        });
        return;
      }
    }

    const now = Date.now();
    const existing = otpStore.get(email);
    const oneHourAgo = now - 60 * 60 * 1000;
    const recentSends = (existing?.sendTimestamps || []).filter((ts) => ts > oneHourAgo);

    if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      res.status(429).json({
        errorCode: 'RESEND_COOLDOWN',
        retryAfterSeconds: waitSeconds,
        message: `Please wait ${waitSeconds}s before requesting a new code.`,
      });
      return;
    }

    if (recentSends.length >= MAX_OTP_SENDS_PER_HOUR) {
      res.status(429).json({
        errorCode: 'RATE_LIMITED',
        message: 'Too many verification code requests. Please try again later.',
      });
      return;
    }

    // Generate cryptographically random 6-digit OTP & invalidate prior OTP
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashOtp(otpCode, salt);

    const dispatch = await sendOtpEmail(email, otpCode, displayName);
    if (!dispatch.ok) {
      if (dispatch.error === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        res.status(503).json({
          errorCode: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message:
            'Email OTP provider is not configured. Add GMAIL_RELAY_URL (or RESEND_API_KEY / SENDGRID_API_KEY) in server environment secrets to send real verification codes.',
        });
        return;
      }
      res.status(502).json({
        errorCode: 'EMAIL_DISPATCH_FAILED',
        message: 'Unable to deliver verification email right now. Please check email provider settings.',
      });
      return;
    }

    otpStore.set(email, {
      emailLower: email,
      otpHash,
      salt,
      purpose,
      expiresAt: now + OTP_TTL_MS,
      used: false,
      attempts: 0,
      lastSentAt: now,
      sendTimestamps: [...recentSends, now],
    });

    res.json({
      sent: true,
      maskedEmail: maskEmail(email),
      expiresInSeconds: OTP_TTL_MS / 1000,
      cooldownSeconds: RESEND_COOLDOWN_MS / 1000,
    });
  });

  // Verify 6-digit OTP
  app.post('/api/otp/verify', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

    if (!email || !/^\d{6}$/.test(otp)) {
      res.status(400).json({ message: 'Please enter a valid 6-digit verification code.' });
      return;
    }

    const record = otpStore.get(email);
    if (!record) {
      res.status(400).json({ message: 'No active verification code found. Please request a new code.' });
      return;
    }

    if (record.used) {
      res.status(400).json({ message: 'This verification code has already been used. Please request a new one.' });
      return;
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(email);
      res.status(400).json({ message: 'This verification code has expired. Please request a new code.' });
      return;
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.used = true;
      res.status(429).json({ message: 'Too many invalid attempts. Please request a new verification code.' });
      return;
    }

    const candidateHash = hashOtp(otp, record.salt);
    const candidateBuf = Buffer.from(candidateHash, 'hex');
    const expectedBuf = Buffer.from(record.otpHash, 'hex');

    if (candidateBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      record.attempts += 1;
      const remaining = MAX_OTP_ATTEMPTS - record.attempts;
      res.status(400).json({
        message: remaining > 0
          ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many invalid attempts. Please request a new verification code.',
      });
      return;
    }

    record.used = true;
    const verificationProof = signProofToken({
      email,
      purpose: record.purpose,
      verifiedAt: Date.now(),
    });

    res.json({ verified: true, verificationProof });
  });

  // Send 6-digit OTP for forgot password or in-app password change/set
  app.post('/api/auth/send-password-otp', async (req, res) => {
    if (!adminApp || !hasServiceAccountCredentials) {
      res.status(501).json({
        errorCode: 'SERVICE_ACCOUNT_REQUIRED',
        message: 'FIREBASE_SERVICE_ACCOUNT_JSON is required to update passwords.',
      });
      return;
    }

    const mode = req.body?.mode === 'change' ? 'change' : 'forgot';
    const dir = readDirectory();
    let targetUid = '';
    let targetEmail = '';
    let displayName = 'there';
    let purpose: OtpPurpose = 'reset';

    if (mode === 'change') {
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ message: 'Authentication required.' });
        return;
      }
      if (!checkRateLimit(`pw_otp_uid:${decoded.uid}`, 10, 15 * 60 * 1000)) {
        res.status(429).json({ message: 'Too many requests. Please try again later.' });
        return;
      }
      targetUid = decoded.uid;
      purpose = 'change_password';
      const entry = Object.values(dir).find((e) => e?.uid === decoded.uid && e.email);
      if (entry) {
        targetEmail = entry.email.trim().toLowerCase();
        displayName = entry.displayName || entry.username || 'there';
      } else if (decoded.email) {
        targetEmail = decoded.email.trim().toLowerCase();
      }
      if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        res.status(400).json({ message: 'Your account does not have a valid email address.' });
        return;
      }
    } else {
      const ip = req.ip || 'unknown';
      if (!checkRateLimit(`pw_otp_ip:${ip}`, 10, 15 * 60 * 1000)) {
        res.status(429).json({ message: 'Too many requests. Please try again in 15 minutes.' });
        return;
      }
      const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/^@+/, '') : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, message: 'Username and email do not match.' });
        return;
      }
      const entry = dir[rawUsername.toLowerCase()];
      if (!entry) {
        res.status(400).json({ ok: false, message: 'Username and email do not match.' });
        return;
      }
      const realMatch = timingSafeEqualStr(entry.email.trim().toLowerCase(), email);
      const authMatch = entry.authEmail
        ? timingSafeEqualStr(entry.authEmail.trim().toLowerCase(), email)
        : false;
      if (!realMatch && !authMatch) {
        res.status(400).json({ ok: false, message: 'Username and email do not match.' });
        return;
      }
      targetUid = entry.uid;
      targetEmail = entry.email.trim().toLowerCase();
      displayName = entry.displayName || entry.username || 'there';
      purpose = 'reset';
    }

    const now = Date.now();
    const existing = passwordOtpStore.get(targetEmail);
    const oneHourAgo = now - 60 * 60 * 1000;
    const recentSends = (existing?.sendTimestamps || []).filter((ts) => ts > oneHourAgo);

    if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      res.status(429).json({
        errorCode: 'RESEND_COOLDOWN',
        retryAfterSeconds: waitSeconds,
        message: `Please wait ${waitSeconds}s before requesting a new code.`,
      });
      return;
    }

    if (recentSends.length >= MAX_OTP_SENDS_PER_HOUR) {
      res.status(429).json({
        errorCode: 'RATE_LIMITED',
        message: 'Too many verification code requests. Please try again later.',
      });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashOtp(otpCode, salt);

    const dispatch = await sendOtpEmail(targetEmail, otpCode, displayName, purpose);
    if (!dispatch.ok) {
      if (dispatch.error === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        res.status(503).json({
          errorCode: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message:
            'Email OTP provider is not configured. Add GMAIL_RELAY_URL (or RESEND_API_KEY / SENDGRID_API_KEY) in server environment secrets.',
        });
        return;
      }
      res.status(502).json({
        errorCode: 'EMAIL_DISPATCH_FAILED',
        message: 'Unable to deliver verification email right now. Please check email provider settings.',
      });
      return;
    }

    passwordOtpStore.set(targetEmail, {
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
    });

    res.json({
      sent: true,
      maskedEmail: maskEmail(targetEmail),
      expiresInSeconds: OTP_TTL_MS / 1000,
      cooldownSeconds: RESEND_COOLDOWN_MS / 1000,
    });
  });

  // Reset password using 6-digit email OTP
  app.post('/api/auth/reset-password-otp', async (req, res) => {
    if (!adminApp || !hasServiceAccountCredentials) {
      res.status(501).json({
        errorCode: 'SERVICE_ACCOUNT_REQUIRED',
        message: 'FIREBASE_SERVICE_ACCOUNT_JSON is required to reset passwords.',
      });
      return;
    }

    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`pw_reset_submit:${ip}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({ message: 'Too many attempts. Please try again in 15 minutes.' });
      return;
    }

    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/^@+/, '') : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ message: 'Username and email do not match.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ message: 'Please enter a valid 6-digit verification code.' });
      return;
    }
    const pwErr = validateServerPasswordStrength(newPassword);
    if (pwErr) {
      res.status(400).json({ message: pwErr });
      return;
    }

    const dir = readDirectory();
    const entry = dir[rawUsername.toLowerCase()];
    if (!entry) {
      res.status(400).json({ message: 'Username and email do not match.' });
      return;
    }
    const realMatch = timingSafeEqualStr(entry.email.trim().toLowerCase(), email);
    const authMatch = entry.authEmail
      ? timingSafeEqualStr(entry.authEmail.trim().toLowerCase(), email)
      : false;
    if (!realMatch && !authMatch) {
      res.status(400).json({ message: 'Username and email do not match.' });
      return;
    }

    const targetEmail = entry.email.trim().toLowerCase();
    const record = passwordOtpStore.get(targetEmail);
    if (!record) {
      res.status(400).json({ message: 'No active verification code found. Please request a new code.' });
      return;
    }
    if (record.purpose !== 'reset' || record.targetUid !== entry.uid) {
      res.status(400).json({ message: 'Verification code does not match this password reset request.' });
      return;
    }
    if (record.used) {
      res.status(400).json({ message: 'This verification code has already been used. Please request a new one.' });
      return;
    }
    if (Date.now() > record.expiresAt) {
      passwordOtpStore.delete(targetEmail);
      res.status(400).json({ message: 'This verification code has expired. Please request a new code.' });
      return;
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.used = true;
      res.status(429).json({ message: 'Too many invalid attempts. Please request a new verification code.' });
      return;
    }

    const candidateHash = hashOtp(otp, record.salt);
    if (!timingSafeEqualStr(candidateHash, record.otpHash)) {
      record.attempts += 1;
      const remaining = MAX_OTP_ATTEMPTS - record.attempts;
      res.status(400).json({
        message:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many invalid attempts. Please request a new verification code.',
      });
      return;
    }

    record.used = true;
    try {
      await getAuth(adminApp).updateUser(entry.uid, { password: newPassword });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ message: 'Failed to update password. Please try again.' });
    }
  });

  // Change or set password for authenticated user via 6-digit email OTP
  app.post('/api/auth/change-password-otp', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }
    if (!adminApp || !hasServiceAccountCredentials) {
      res.status(501).json({
        errorCode: 'SERVICE_ACCOUNT_REQUIRED',
        message: 'FIREBASE_SERVICE_ACCOUNT_JSON is required to update passwords.',
      });
      return;
    }
    if (!checkRateLimit(`pw_change_submit:${decoded.uid}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({ message: 'Too many attempts. Please try again later.' });
      return;
    }

    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ message: 'Please enter a valid 6-digit verification code.' });
      return;
    }
    const pwErr = validateServerPasswordStrength(newPassword);
    if (pwErr) {
      res.status(400).json({ message: pwErr });
      return;
    }

    const dir = readDirectory();
    const entry = Object.values(dir).find((e) => e?.uid === decoded.uid && e.email);
    const targetEmail = (entry?.email || decoded.email || '').trim().toLowerCase();
    if (!targetEmail) {
      res.status(400).json({ message: 'Your account does not have an email address.' });
      return;
    }

    const record = passwordOtpStore.get(targetEmail);
    if (!record) {
      res.status(400).json({ message: 'No active verification code found. Please request a new code.' });
      return;
    }
    if (record.purpose !== 'change_password' || record.targetUid !== decoded.uid) {
      res.status(400).json({ message: 'Verification code does not match this account.' });
      return;
    }
    if (record.used) {
      res.status(400).json({ message: 'This verification code has already been used. Please request a new one.' });
      return;
    }
    if (Date.now() > record.expiresAt) {
      passwordOtpStore.delete(targetEmail);
      res.status(400).json({ message: 'This verification code has expired. Please request a new code.' });
      return;
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.used = true;
      res.status(429).json({ message: 'Too many invalid attempts. Please request a new verification code.' });
      return;
    }

    const candidateHash = hashOtp(otp, record.salt);
    if (!timingSafeEqualStr(candidateHash, record.otpHash)) {
      record.attempts += 1;
      const remaining = MAX_OTP_ATTEMPTS - record.attempts;
      res.status(400).json({
        message:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many invalid attempts. Please request a new verification code.',
      });
      return;
    }

    record.used = true;
    try {
      const authAdmin = getAuth(adminApp);
      await authAdmin.updateUser(decoded.uid, { password: newPassword });
      const customToken = await authAdmin.createCustomToken(decoded.uid).catch(() => undefined);
      res.json({ ok: true, ...(customToken ? { customToken } : {}) });
    } catch {
      res.status(500).json({ message: 'Failed to update password. Please try again.' });
    }
  });

  // Sync username -> email lookup directory (authenticated with Firebase ID token)
  app.post('/api/auth/sync-directory', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const previousUsername = typeof req.body?.previousUsername === 'string' ? req.body.previousUsername.trim() : '';
    const verificationProof = typeof req.body?.verificationProof === 'string' ? req.body.verificationProof : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider : 'password';
    const rawRealEmail = typeof req.body?.realEmail === 'string' ? req.body.realEmail.trim() : '';
    const hasDisplayName = typeof req.body?.displayName === 'string';
    const displayName = hasDisplayName ? (req.body.displayName as string).trim().slice(0, 60) : '';
    const hasAvatar = typeof req.body?.avatar === 'string';
    const avatar = hasAvatar ? (req.body.avatar as string).trim().slice(0, 1000) : '';

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      res.status(400).json({ message: 'Invalid username format.' });
      return;
    }

    const authEmail = decoded.email;
    if (!authEmail) {
      res.status(400).json({ message: 'Authenticated account must have an email.' });
      return;
    }

    const dir = readDirectory();
    const key = username.toLowerCase();
    const authEmailLower = authEmail.toLowerCase();

    if (dir[key] && dir[key].uid !== decoded.uid) {
      res.status(409).json({ message: 'Username is already claimed by another user.' });
      return;
    }

    let canonicalEmail = authEmail;
    if (rawRealEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawRealEmail)) {
      const realLower = rawRealEmail.toLowerCase();
      if (realLower === authEmailLower) {
        canonicalEmail = rawRealEmail;
      } else {
        const sameBase = baseEmailOf(authEmailLower) === baseEmailOf(realLower);
        const proofOk = verificationProof ? verifyProofToken(verificationProof, rawRealEmail, ['register', 'verify']) : false;
        if (!sameBase && !proofOk) {
          res.status(403).json({ message: 'Email does not match the authenticated account.' });
          return;
        }
        canonicalEmail = rawRealEmail;
      }
    } else if (
      dir[key]?.uid === decoded.uid &&
      dir[key]?.email &&
      baseEmailOf(dir[key].email) === baseEmailOf(authEmailLower)
    ) {
      canonicalEmail = dir[key].email;
    }

    const canonicalKey = canonicalEmailKey(canonicalEmail);
    const conflictingEntry = Object.values(dir).find(
      (entry) =>
        entry.uid !== decoded.uid &&
        canonicalEmailKey(entry.email || entry.authEmail || '') === canonicalKey
    );
    if (conflictingEntry && dir[key]?.uid !== decoded.uid) {
      res.status(409).json({
        errorCode: 'EMAIL_ALREADY_EXISTS',
        message: 'An account with this email already exists. Please sign in instead.',
      });
      return;
    }

    const isVerified =
      Boolean(decoded.email_verified) ||
      (verificationProof
        ? verifyProofToken(verificationProof, canonicalEmail, ['register', 'verify']) ||
          verifyProofToken(verificationProof, authEmail, ['register', 'verify'])
        : false);

    // Remove previous username mapping owned by this UID if renamed
    if (previousUsername && previousUsername.toLowerCase() !== key) {
      const prevKey = previousUsername.toLowerCase();
      if (dir[prevKey]?.uid === decoded.uid) {
        delete dir[prevKey];
      }
    }

    dir[key] = {
      uid: decoded.uid,
      username,
      usernameLowercase: key,
      email: canonicalEmail,
      authEmail,
      displayName: displayName || dir[key]?.displayName || username,
      avatar: hasAvatar ? avatar : dir[key]?.avatar || '',
      emailVerified: isVerified || Boolean(dir[key]?.emailVerified),
      provider,
      updatedAt: Date.now(),
    };

    writeDirectory(dir);
    res.json({ synced: true, emailVerified: dir[key].emailVerified });
  });

  // Secure Username + Password Login Verification (never leaks emails on failed lookup)
  app.post('/api/auth/login-username', async (req, res) => {
    const ip = req.ip || 'unknown';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/^@+/, '') : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ message: 'Username and password are required.' });
      return;
    }

    if (!checkRateLimit(`login:${ip}:${username.toLowerCase()}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({ message: 'Too many login attempts. Please try again in 15 minutes.' });
      return;
    }

    const dir = readDirectory();
    const entry = dir[username.toLowerCase()];

    if (!entry) {
      res.status(401).json({ message: 'Invalid username or password.' });
      return;
    }

    if (!firebaseConfig.apiKey) {
      res.status(500).json({ message: 'Firebase Web API key is not configured.' });
      return;
    }

    const targetAuthEmail = entry.authEmail || entry.email;

    // Verify password directly with Firebase Authentication Identity Toolkit
    const authResp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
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
      res.status(401).json({ message: 'Invalid username or password.' });
      return;
    }

    if (!entry.emailVerified) {
      res.status(403).json({
        errorCode: 'EMAIL_NOT_VERIFIED',
        email: entry.email,
        maskedEmail: maskEmail(entry.email),
        message: 'Please verify your email address before signing in.',
      });
      return;
    }

    res.json({ ok: true, email: targetAuthEmail, realEmail: entry.email });
  });

  // Remove a permanently deleted account from username/email directory (owner or @elecgic admin only)
  app.post('/api/auth/purge-directory', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    const rawTarget = typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : '';
    const targetUid = rawTarget || decoded.uid;
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ message: 'Invalid user ID.' });
      return;
    }

    const dir = readDirectory();
    if (targetUid !== decoded.uid) {
      let isCallerAdmin = dir['elecgic']?.uid === decoded.uid;
      if (!isCallerAdmin && firebaseConfig.projectId) {
        try {
          const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
          const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/usernames/elecgic`;
          const resp = await fetch(adminDocUrl);
          if (resp.ok) {
            const json = (await resp.json()) as { fields?: { uid?: { stringValue?: string } } };
            isCallerAdmin = json?.fields?.uid?.stringValue === decoded.uid;
          }
        } catch {
          // ignore lookup failure
        }
      }
      if (!isCallerAdmin) {
        res.status(403).json({ message: 'Only the account owner or administrator can purge this directory entry.' });
        return;
      }
    }

    let removedCount = 0;
    for (const key of Object.keys(dir)) {
      if (dir[key]?.uid === targetUid) {
        delete dir[key];
        removedCount += 1;
      }
    }
    if (removedCount > 0) {
      writeDirectory(dir);
    }

    res.json({ purged: true, removedCount });
  });

  app.get('/api/admin/storage-stats', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    let isCallerAdmin = false;
    const dir = readDirectory();
    if (dir['elecgic']?.uid === decoded.uid) {
      isCallerAdmin = true;
    }
    if (!isCallerAdmin && firebaseConfig.projectId) {
      try {
        const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
        const resp = await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/usernames/elecgic`
        );
        if (resp.ok) {
          const json = (await resp.json()) as { fields?: { uid?: { stringValue?: string } } };
          isCallerAdmin = json?.fields?.uid?.stringValue === decoded.uid;
        }
      } catch {
        // ignore lookup failure
      }
    }
    if (!isCallerAdmin) {
      res.status(403).json({ message: 'Administrator privileges required.' });
      return;
    }

    const quotaBytes = 10 * 1024 * 1024 * 1024;
    let b2Bytes = 0;
    let b2FileCount = 0;
    const b2Ready = isB2Configured();
    if (b2Ready) {
      try {
        let b2Auth = await getB2Auth();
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
            b2Auth = await getB2Auth();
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
        // non-fatal fallback
      }
    }

    let localBytes = 0;
    let localFileCount = 0;
    const walkUploads = (dirPath: string) => {
      if (!fs.existsSync(dirPath)) return;
      for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          walkUploads(full);
        } else if (entry.isFile()) {
          try {
            localBytes += fs.statSync(full).size;
            localFileCount += 1;
          } catch {
            // ignore
          }
        }
      }
    };
    try {
      walkUploads(UPLOAD_ROOT);
    } catch {
      // ignore
    }

    res.json({
      quotaBytes,
      b2Configured: b2Ready,
      b2Bytes,
      b2FileCount,
      localBytes,
      localFileCount,
    });
  });

  // Wipe all Chatly data (@elecgic admin only; chunked across firestore, kv, finalize)
  app.post('/api/admin/wipe-all-data', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    const confirmText = typeof req.body?.confirmText === 'string' ? req.body.confirmText.trim() : '';
    if (confirmText !== 'DELETE ALL CHATLY DATA') {
      res.status(400).json({ message: 'Confirmation phrase must be exactly "DELETE ALL CHATLY DATA".' });
      return;
    }

    const phase =
      req.body?.phase === 'firestore' || req.body?.phase === 'kv' || req.body?.phase === 'finalize'
        ? (req.body.phase as 'firestore' | 'kv' | 'finalize')
        : '';
    if (!phase) {
      res.status(400).json({ message: 'Invalid wipe phase.' });
      return;
    }

    const preserveConfigAndBuilds = req.body?.preserveConfigAndBuilds !== false;
    const keepCurrentAdmin = req.body?.keepCurrentAdmin === true;
    const groupIndexRaw = Number(req.body?.groupIndex);
    const groupIndex = Number.isFinite(groupIndexRaw) && groupIndexRaw >= 0 ? Math.floor(groupIndexRaw) : 0;

    if (!adminApp || !hasServiceAccountCredentials) {
      res.status(503).json({
        errorCode: 'SERVICE_ACCOUNT_REQUIRED',
        message: 'FIREBASE_SERVICE_ACCOUNT_JSON must be configured to wipe all Chatly data.',
      });
      return;
    }

    const projectId = firebaseConfig.projectId || parsedServiceAccount?.project_id || '';
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ message: 'Firebase project ID is not configured.' });
      return;
    }

    let accessToken = '';
    try {
      const tokenObj = await adminApp.options.credential?.getAccessToken();
      accessToken = tokenObj?.access_token || '';
      if (!accessToken) throw new Error('No access token returned.');
    } catch {
      res.status(500).json({ message: 'Failed to authenticate Firebase Admin service account.' });
      return;
    }

    const docBase = `projects/${projectId}/databases/${databaseId}/documents`;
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
      } else if (adminResp.status === 404) {
        const dir = readDirectory();
        isCallerAdmin = dir['elecgic']?.uid === decoded.uid;
      }
    } catch {
      res.status(503).json({ message: 'Unable to verify administrator privileges.' });
      return;
    }

    if (!isCallerAdmin) {
      res.status(403).json({ message: 'Only the @elecgic administrator can wipe all Chatly data.' });
      return;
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
      return rows.map((r) => r?.document?.name || '').filter(Boolean);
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

    if (phase === 'firestore') {
      let idx = groupIndex;
      let firestoreDeleted = 0;
      const toDelete: string[] = [];

      try {
        let scanned = 0;
        while (idx < groups.length && scanned < 4 && toDelete.length < 200) {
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
        res.status(500).json({ message: (err as Error)?.message || 'Failed to delete Firestore data.' });
        return;
      }

      res.json({
        ok: true,
        phase: 'firestore',
        nextGroupIndex: idx,
        totalGroups: groups.length,
        hasMore: idx < groups.length,
        firestoreDeleted,
      });
      return;
    }

    if (phase === 'kv') {
      const dir = readDirectory();
      const before = Object.keys(dir).length;
      if (keepCurrentAdmin && dir['elecgic']?.uid === decoded.uid) {
        writeDirectory({ elecgic: dir['elecgic'] });
      } else {
        writeDirectory({});
      }
      const after = keepCurrentAdmin && dir['elecgic']?.uid === decoded.uid ? 1 : 0;
      const kvDeleted = Math.max(0, before - after) + otpStore.size + passwordOtpStore.size;
      otpStore.clear();
      passwordOtpStore.clear();
      loginRateLimits.clear();
      res.json({ ok: true, phase: 'kv', hasMore: false, kvDeleted });
      return;
    }

    let authDeleted = 0;
    let firestoreDeleted = 0;
    try {
      const listed = await getAuth(adminApp).listUsers(500);
      const uidsToDelete = listed.users
        .map((u) => u.uid)
        .filter((uid) => uid !== decoded.uid);

      if (uidsToDelete.length > 0) {
        const result = await getAuth(adminApp).deleteUsers(uidsToDelete);
        authDeleted += result.successCount;
      }

      if (listed.pageToken) {
        res.json({
          ok: true,
          phase: 'finalize',
          hasMore: true,
          authDeleted,
          firestoreDeleted,
        });
        return;
      }

      if (!keepCurrentAdmin) {
        const adminDocsToDelete: string[] = [];
        for (const sub of ['private', 'blockedUsers', 'friends', 'sessions', 'profiles']) {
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
        await getAuth(adminApp).deleteUser(decoded.uid).then(() => {
          authDeleted += 1;
        });
      }
    } catch (err) {
      res.status(500).json({ message: (err as Error)?.message || 'Failed to finalize account deletion.' });
      return;
    }

    res.json({
      ok: true,
      phase: 'finalize',
      hasMore: false,
      done: true,
      authDeleted,
      firestoreDeleted,
    });
  });

  // WebRTC ICE server configuration (STUN + optional TURN)
  app.get('/api/rtc/ice-servers', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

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

    if (process.env.TURN_URL?.trim()) {
      iceServers.push({
        urls: process.env.TURN_URL.trim(),
        username: process.env.TURN_USERNAME?.trim() || undefined,
        credential: process.env.TURN_CREDENTIAL?.trim() || undefined,
      });
    }

    res.json({ iceServers });
  });

  // Safe authenticated link preview metadata endpoint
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

  const linkPreviewCache = new Map<string, { data: LinkPreviewPayload | null; expiresAt: number }>();
  const LINK_PREVIEW_TTL_MS = 30 * 60 * 1000;
  const LINK_PREVIEW_NEG_TTL_MS = 2 * 60 * 1000;
  const LINK_PREVIEW_MAX_CACHE = 300;
  const LINK_PREVIEW_MAX_BYTES = 512 * 1024;
  const LINK_PREVIEW_TIMEOUT_MS = 5000;
  const LINK_PREVIEW_MAX_REDIRECTS = 3;

  function setLinkPreviewCache(key: string, data: LinkPreviewPayload | null): void {
    if (linkPreviewCache.size >= LINK_PREVIEW_MAX_CACHE) {
      const oldestKey = linkPreviewCache.keys().next().value;
      if (oldestKey) linkPreviewCache.delete(oldestKey);
    }
    linkPreviewCache.set(key, {
      data,
      expiresAt: Date.now() + (data ? LINK_PREVIEW_TTL_MS : LINK_PREVIEW_NEG_TTL_MS),
    });
  }

  function isPrivateOrReservedIpv4(ip: string): boolean {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && parts[2] === 100))) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    if (a >= 224) return true;
    return false;
  }

  function isPrivateOrReservedIp(ip: string): boolean {
    const kind = net.isIP(ip);
    if (kind === 4) return isPrivateOrReservedIpv4(ip);
    if (kind === 6) {
      const lower = ip.toLowerCase();
      if (lower === '::' || lower === '::1') return true;
      if (lower.startsWith('::ffff:')) {
        const mapped = lower.slice('::ffff:'.length);
        if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
        return true;
      }
      if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
      if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
        return true;
      }
      if (lower.startsWith('ff')) return true;
      return false;
    }
    return true;
  }

  async function validatePublicHttpUrl(raw: string): Promise<URL | null> {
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
      host.endsWith('.internal')
    ) {
      return null;
    }

    if (net.isIP(host)) {
      return isPrivateOrReservedIp(host) ? null : parsed;
    }

    try {
      const records = await dns.lookup(host, { all: true, verbatim: true });
      if (!records.length) return null;
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return null;
        }
      }
      return parsed;
    } catch {
      return null;
    }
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

  function parseHtmlMeta(html: string): {
    title: string;
    description: string;
    image: string;
    siteName: string;
    type: string;
  } {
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
      title: (
        metaValues.get('og:title') ||
        metaValues.get('twitter:title') ||
        docTitle ||
        ''
      ).slice(0, 200),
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
            'User-Agent':
              'Mozilla/5.0 (compatible; EChatlyLinkPreview/1.0; +https://echatly.devs.li)',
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
        const validatedNext = await validatePublicHttpUrl(nextRaw);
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
        // Use what was read if stream ended abruptly after head tags
      } finally {
        clearTimeout(timer);
      }

      const merged = Buffer.concat(chunks);
      const html = merged.toString('utf-8');
      return { html, finalUrl: currentUrl };
    }
    return null;
  }

  app.get('/api/link-preview', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    if (!checkRateLimit(`link-preview:${decoded.uid}`, 40, 60 * 1000)) {
      res.status(429).json({ message: 'Too many link preview requests. Please wait a moment.' });
      return;
    }

    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const validatedUrl = await validatePublicHttpUrl(rawUrl);
    if (!validatedUrl) {
      res.status(400).json({ message: 'Invalid or unsupported URL.' });
      return;
    }

    const cacheKey = validatedUrl.toString();
    const cached = linkPreviewCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      if (!cached.data) {
        res.status(404).json({ message: 'No preview available for this link.' });
        return;
      }
      res.json(cached.data);
      return;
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
      const safeImage =
        sanitizeExternalUrl(oembed?.thumbnail_url || '') ||
        sanitizeExternalUrl(parsedMeta?.image || '', htmlResult?.finalUrl.toString()) ||
        fallbackThumb;
      const title = (oembed?.title || parsedMeta?.title || 'YouTube Video').slice(0, 200);
      const description = (
        parsedMeta?.description ||
        (oembed?.author_name ? oembed.author_name : '')
      ).slice(0, 280);

      const payload: LinkPreviewPayload = {
        url: validatedUrl.toString(),
        domain: validatedUrl.hostname.toLowerCase(),
        title,
        description,
        image: safeImage,
        siteName: 'YouTube',
        isVideo: true,
        videoId: yt.videoId,
        isShort: yt.isShort,
      };
      setLinkPreviewCache(cacheKey, payload);
      res.json(payload);
      return;
    }

    const htmlResult = await fetchSafeHtml(validatedUrl);
    if (!htmlResult) {
      setLinkPreviewCache(cacheKey, null);
      res.status(404).json({ message: 'No preview available for this link.' });
      return;
    }

    const meta = parseHtmlMeta(htmlResult.html);
    const safeImage = sanitizeExternalUrl(meta.image, htmlResult.finalUrl.toString());
    if (!meta.title && !meta.description && !safeImage) {
      setLinkPreviewCache(cacheKey, null);
      res.status(404).json({ message: 'No preview available for this link.' });
      return;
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
    setLinkPreviewCache(cacheKey, payload);
    res.json(payload);
  });

  // Fetch latest desktop release metadata from GitHub Releases (with local build-info fallback)
  function parseReleaseMetadataFromText(body: string): {
    version: string;
    buildCode: string;
    notes: string;
  } {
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

    const notes = noteLines.join('\n').trim().slice(0, 2000);
    return { version, buildCode, notes };
  }

  function extractBuildCodeFromFilename(text: string): string {
    const m = text.match(/build(\d{5}\.\d{5})_e?chatly_setup\.exe/i);
    return m?.[1] || '';
  }

  function readLocalDesktopBuildFallback(): {
    version: string;
    buildCode: string;
    headline: string;
    notes: string;
  } {
    let version = '';
    let buildCode = '';
    try {
      const pkgPath = path.resolve(__dirname, 'desktop', 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { version?: string };
        version = String(pkg.version || '').trim().replace(/^v/i, '');
      }
    } catch {
      // ignore missing/unreadable desktop/package.json
    }
    try {
      const infoPath = path.resolve(__dirname, 'desktop', 'build-info.json');
      if (fs.existsSync(infoPath)) {
        const info = JSON.parse(fs.readFileSync(infoPath, 'utf-8')) as {
          version?: string;
          buildCode?: string;
        };
        if (!version && info.version) version = String(info.version).trim().replace(/^v/i, '');
        if (info.buildCode) buildCode = String(info.buildCode).trim().slice(0, 64);
      }
    } catch {
      // ignore missing/unreadable desktop/build-info.json
    }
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

  app.get('/api/desktop/latest-release', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    if (!checkRateLimit(`latest-release:${decoded.uid}`, 20, 60 * 1000)) {
      res.status(429).json({ message: 'Too many requests. Please wait a moment.' });
      return;
    }

    const defaultRepo = process.env.GITHUB_RELEASE_REPO?.trim() || 'elecgic-1/CHATLY';
    let targetRepo = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(defaultRepo)
      ? defaultRepo
      : 'elecgic-1/CHATLY';
    let targetTag = '';
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const latestOnly = req.query.latest === '1';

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
        // ignore invalid optional URL and use default repo latest release
      }
    }

    const fallback = readLocalDesktopBuildFallback();
    const urlBuildCode = latestOnly ? '' : extractBuildCodeFromFilename(rawUrl);
    const ghHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ChatlyReleaseSync/1.0',
    };
    const ghToken = process.env.GITHUB_TOKEN?.trim();
    if (ghToken) {
      ghHeaders.Authorization = `Bearer ${ghToken}`;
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
      if (latest && !latest.draft) {
        release = latest;
      }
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
      const notes = parsedBody.notes || fallback.notes;

      res.json({
        source: 'github',
        repo: targetRepo,
        tag,
        downloadUrl,
        version,
        buildCode,
        headline,
        notes,
      });
      return;
    }

    // Public web fallback when api.github.com fails or hits unauthenticated IP rate limits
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
              // ignore expanded_assets failure and keep release tag url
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

            res.json({
              source: 'github',
              repo: targetRepo,
              tag,
              downloadUrl,
              version,
              buildCode,
              headline,
              notes: fallback.notes,
            });
            return;
          }
        }
      } catch {
        // fall through to local metadata fallback
      } finally {
        clearTimeout(timer);
      }
    }

    res.json({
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
  });

  app.get('/api/desktop/release-history', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }

    if (!checkRateLimit(`release-history:${decoded.uid}`, 12, 60 * 1000)) {
      res.status(429).json({ message: 'Too many requests. Please wait a moment.' });
      return;
    }

    const defaultRepo = process.env.GITHUB_RELEASE_REPO?.trim() || 'elecgic-1/CHATLY';
    const targetRepo = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(defaultRepo)
      ? defaultRepo
      : 'elecgic-1/CHATLY';
    const ghHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ChatlyReleaseSync/1.0',
    };
    const ghToken = process.env.GITHUB_TOKEN?.trim();
    if (ghToken) {
      ghHeaders.Authorization = `Bearer ${ghToken}`;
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
      // fall back to local build history
    } finally {
      clearTimeout(timer);
    }

    const fallback = readLocalDesktopBuildFallback();
    if (fallback.buildCode) {
      addBuild(fallback.buildCode, fallback.version, 0);
    }
    for (const hist of HISTORICAL_DESKTOP_BUILDS) {
      addBuild(hist.formatCode, hist.version, hist.publishedAtMs);
    }
    try {
      const historyPath = path.resolve(__dirname, 'desktop', 'build-history.json');
      if (fs.existsSync(historyPath)) {
        const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string' && item.trim()) {
              const clean = item.trim();
              const inferred =
                clean === fallback.buildCode
                  ? fallback.version
                  : inferVersionFromBuildCode(clean);
              addBuild(clean, inferred, 0);
            }
          }
        }
      }
    } catch {
      // ignore missing/unreadable desktop/build-history.json
    }

    res.json({
      repo: targetRepo,
      githubCount,
      builds: Array.from(byCode.values()),
    });
  });

  // Vite middleware in dev, static assets in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Chatly server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
