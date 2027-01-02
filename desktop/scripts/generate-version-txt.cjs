const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DESKTOP_DIR = path.resolve(__dirname, '..');
const PACKAGE_JSON_PATH = path.join(DESKTOP_DIR, 'package.json');
const BUILD_INFO_PATH = path.join(DESKTOP_DIR, 'build-info.json');
const BUILD_HISTORY_PATH = path.join(DESKTOP_DIR, 'build-history.json');
const CONFIG_JSON_PATH = path.join(DESKTOP_DIR, 'config.json');
const RELEASE_DIR = path.join(DESKTOP_DIR, 'release');

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function sanitizeCode(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 64);
}

function getCalVerPrefix() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: '2-digit',
    month: 'numeric',
  }).formatToParts(new Date());
  const yy = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear()).slice(-2);
  const m = String(Number(parts.find((p) => p.type === 'month')?.value || new Date().getMonth() + 1));
  return `${yy}.${m}`;
}

function formatDisplayVersion(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '');
  const m = clean.match(/^(\d+)\.(\d+)\.0$/);
  return m ? `${m[1]}.${m[2]}` : clean;
}

function toSemverVersion(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '');
  const m2 = clean.match(/^(\d+)\.(\d+)$/);
  if (m2) return `${Number(m2[1])}.${Number(m2[2])}.0`;
  const m3 = clean.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (m3) return `${Number(m3[1])}.${Number(m3[2])}.${Number(m3[3])}`;
  return clean;
}

function computeNextCalVer(currentVersion) {
  const prefix = getCalVerPrefix();
  const clean = formatDisplayVersion(currentVersion);
  const match = clean.match(/^(\d{2})\.(\d{1,2})(?:\.(\d+))?$/);
  if (match && `${match[1]}.${Number(match[2])}` === prefix) {
    const patch = match[3] ? Number(match[3]) : 0;
    return `${prefix}.${patch + 1}`;
  }
  return prefix;
}

function getCurrentYyMm() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: '2-digit',
    month: '2-digit',
  }).formatToParts(new Date());
  const yy = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear()).slice(-2);
  const mm = parts.find((p) => p.type === 'month')?.value || String(new Date().getMonth() + 1).padStart(2, '0');
  return { yy, mm };
}

function collectUsedBuilds(existingCode) {
  const used = new Set();
  const add = (val) => {
    const clean = sanitizeCode(val).toLowerCase();
    if (clean) used.add(clean);
  };

  add(existingCode);

  const history = readJson(BUILD_HISTORY_PATH, []);
  if (Array.isArray(history)) {
    for (const item of history) add(item);
  }

  const envUsed = String(process.env.CHATLY_USED_BUILDS || '');
  if (envUsed) {
    for (const part of envUsed.split(/[\s,;]+/)) add(part);
  }

  if (fs.existsSync(RELEASE_DIR)) {
    try {
      for (const file of fs.readdirSync(RELEASE_DIR)) {
        if (!file.endsWith('.txt')) continue;
        const content = fs.readFileSync(path.join(RELEASE_DIR, file), 'utf8');
        const m = content.match(/^(?:Build|Format Code)\s*:\s*(\S+)/im);
        if (m?.[1]) add(m[1]);
      }
    } catch {
      // ignore unreadable release directory entries
    }
  }

  return used;
}

function recordBuildInHistory(buildCode) {
  const clean = sanitizeCode(buildCode);
  if (!clean) return;
  const raw = readJson(BUILD_HISTORY_PATH, []);
  const list = Array.isArray(raw) ? raw.map((x) => sanitizeCode(x)).filter(Boolean) : [];
  if (!list.some((item) => item.toLowerCase() === clean.toLowerCase())) {
    list.push(clean);
    fs.writeFileSync(BUILD_HISTORY_PATH, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  }
}

function generateBuildCode(version, usedSet) {
  const clean = formatDisplayVersion(version);
  const match = clean.match(/^(\d{2})\.(\d{1,2})(?:\.\d+)?$/);
  const fallback = getCurrentYyMm();
  const yy = match ? match[1] : fallback.yy;
  const mm = match ? String(Number(match[2])).padStart(2, '0') : fallback.mm;
  const prefix = `${yy}${mm}0`;

  const takenSuffixes = new Set();
  for (const code of usedSet) {
    const m = code.match(new RegExp(`^${prefix}\\.(\\d{5})$`));
    if (m?.[1]) takenSuffixes.add(m[1]);
  }

  for (let attempt = 0; attempt < 200; attempt += 1) {
    const suffix = String(crypto.randomInt(10000, 100000));
    if (!takenSuffixes.has(suffix)) {
      return `${prefix}.${suffix}`;
    }
  }

  // Deterministic fallback if almost all 90,000 slots in the month are taken
  for (let n = 10000; n < 100000; n += 1) {
    const suffix = String(n);
    if (!takenSuffixes.has(suffix)) {
      return `${prefix}.${suffix}`;
    }
  }

  throw new Error(`No unused 5-digit build suffix left for ${prefix}.`);
}

const bumpOnly = process.argv.includes('--bump');
const syncOnly = process.argv.includes('--sync');
const pkg = readJson(PACKAGE_JSON_PATH, {});

if (bumpOnly) {
  const prevVersion = formatDisplayVersion(pkg.version || '');
  const nextVersion = computeNextCalVer(prevVersion);
  pkg.version = toSemverVersion(nextVersion);
  fs.writeFileSync(PACKAGE_JSON_PATH, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  console.log(`[EChatly] Bumped version: v${prevVersion || '0.0'} -> v${nextVersion}`);
  process.exit(0);
}

const version = formatDisplayVersion(pkg.version || '27.1');
const existingInfo = readJson(BUILD_INFO_PATH, {});
const envCode = sanitizeCode(process.env.CHATLY_BUILD_CODE);
const existingCode = sanitizeCode(existingInfo.buildCode);
const existingVersion = formatDisplayVersion(existingInfo.version || '');
const usedBuilds = collectUsedBuilds(existingCode);

let buildCode = envCode;
if (buildCode && syncOnly && usedBuilds.has(buildCode.toLowerCase())) {
  console.error(
    `[EChatly] Build "${buildCode}" already exists in history for this month. Choose a different 5-digit suffix or leave build_code empty.`
  );
  process.exit(1);
}
if (!buildCode) {
  if (syncOnly) {
    // Always generate a fresh unique Build number for every new build when not explicitly provided.
    buildCode = generateBuildCode(version, usedBuilds);
  } else if (existingCode && existingVersion === version) {
    // Keep the exact Build number that was baked into the installer during --sync.
    buildCode = existingCode;
  } else {
    buildCode = generateBuildCode(version, usedBuilds);
  }
}

const nextInfo = { version, buildCode };
fs.writeFileSync(BUILD_INFO_PATH, `${JSON.stringify(nextInfo, null, 2)}\n`, 'utf8');
recordBuildInHistory(buildCode);

if (syncOnly) {
  console.log(`[EChatly] Synced build-info.json -> v${version} (${buildCode})`);
  process.exit(0);
}

const targetExeName = `build${buildCode}_echatly_setup.exe`;
const installerBasePath = path.join(RELEASE_DIR, 'build_echatly_setup.exe');
const targetExePath = path.join(RELEASE_DIR, targetExeName);
if (fs.existsSync(installerBasePath)) {
  if (fs.existsSync(targetExePath)) {
    fs.unlinkSync(targetExePath);
  }
  fs.renameSync(installerBasePath, targetExePath);
  console.log(`[EChatly] Renamed installer -> ${targetExeName}`);
}
const blockmapBasePath = `${installerBasePath}.blockmap`;
const targetBlockmapPath = `${targetExePath}.blockmap`;
if (fs.existsSync(blockmapBasePath)) {
  if (fs.existsSync(targetBlockmapPath)) {
    fs.unlinkSync(targetBlockmapPath);
  }
  fs.renameSync(blockmapBasePath, targetBlockmapPath);
}

const config = readJson(CONFIG_JSON_PATH, {});
const appUrl = String(config.appUrl || 'https://echatly.devs.li').trim();
const outFileName = `chatly_version_code_v${version}.txt`;
const outPath = path.join(RELEASE_DIR, outFileName);
const builtAt = new Date().toISOString();

const lines = [
  '========================================',
  '  ECHATLY DESKTOP - BUILD NUMBER',
  '========================================',
  `Version     : v${version}`,
  `Build       : ${buildCode}`,
  `Installer   : ${targetExeName}`,
  `Server URL  : ${appUrl}`,
  `Built (UTC) : ${builtAt}`,
  '----------------------------------------',
  'Paste Build above into Admin -> Release & Updates.',
  'Old Desktop apps (<= v1.0.5 without a Build, or with an older Build)',
  'will show the update popup once for this Build.',
  '',
];

fs.mkdirSync(RELEASE_DIR, { recursive: true });
fs.writeFileSync(outPath, lines.join('\r\n'), 'utf8');
console.log(`[EChatly] Wrote ${path.relative(DESKTOP_DIR, outPath)} (${buildCode})`);
