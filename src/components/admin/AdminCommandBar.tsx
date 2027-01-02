import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CornerDownLeft,
  ExternalLink,
  Loader2,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../common/Avatar';
import { logoutCurrentUser } from '../../services/auth/authService';
import {
  ADMIN_USERNAME,
  banUserAdmin,
  fetchAdminConfig,
  fetchAllUsersAdmin,
  fetchBannedUsersAdmin,
  fetchLatestDesktopRelease,
  formatBanDurationRemaining,
  formatBanSecondsLabel,
  isBanActive,
  kickUserAdmin,
  resolveUserByUsernameAdmin,
  saveAdminConfig,
  syncLatestReleaseFromGithubAdmin,
  unbanUserAdmin,
  wipeAllChatlyDataAdmin,
  type LatestDesktopReleaseInfo,
  type WipeAllDataProgress,
} from '../../services/admin/adminService';
import type { BannedUserRecord, UserPublicProfile } from '../../types/chatly';

interface RootCommandSpec {
  id: string;
  word: string;
  trigger: string;
  template: string;
  syntax: string;
  descVi: string;
  descEn: string;
}

interface SubCommandSpec {
  id: string;
  parent: '/server' | '/release';
  word: string;
  trigger: string;
  syntax: string;
  descVi: string;
  descEn: string;
}

const ROOT_COMMANDS: RootCommandSpec[] = [
  {
    id: 'kick',
    word: 'kick',
    trigger: '/kick',
    template: '/kick ',
    syntax: '/kick <username> [tin nhắn]',
    descVi: 'Kick tài khoản và thu hồi mọi phiên đăng nhập',
    descEn: 'Kick user and revoke all active sessions',
  },
  {
    id: 'ban',
    word: 'ban',
    trigger: '/ban',
    template: '/ban ',
    syntax: '/ban <username> [giây] [tin nhắn]',
    descVi: 'Ban tài khoản (nhập số giây, bỏ trống = 0 / vĩnh viễn)',
    descEn: 'Ban user (seconds, omitted = 0 / permanent)',
  },
  {
    id: 'unban',
    word: 'unban',
    trigger: '/unban',
    template: '/unban ',
    syntax: '/unban <username>',
    descVi: 'Gỡ ban cho tài khoản',
    descEn: 'Remove account ban',
  },
  {
    id: 'server',
    word: 'server',
    trigger: '/server',
    template: '/server ',
    syntax: '/server <close|open|delete>',
    descVi: 'Đóng, mở hoặc xoá dữ liệu EChatly',
    descEn: 'Close, open, or delete EChatly data',
  },
  {
    id: 'release',
    word: 'release',
    trigger: '/release',
    template: '/release ',
    syntax: '/release <check|sync>',
    descVi: 'Kiểm tra hoặc đồng bộ bản desktop từ GitHub',
    descEn: 'Check or sync latest desktop release from GitHub',
  },
];

const SUB_COMMANDS: SubCommandSpec[] = [
  {
    id: 'server-close',
    parent: '/server',
    word: 'close',
    trigger: '/server close',
    syntax: 'close',
    descVi: 'Đóng EChatly (bật chế độ bảo trì)',
    descEn: 'Close EChatly (enable maintenance mode)',
  },
  {
    id: 'server-open',
    parent: '/server',
    word: 'open',
    trigger: '/server open',
    syntax: 'open',
    descVi: 'Mở lại EChatly (tắt chế độ bảo trì)',
    descEn: 'Open EChatly (disable maintenance mode)',
  },
  {
    id: 'server-delete',
    parent: '/server',
    word: 'delete',
    trigger: '/server delete',
    syntax: 'delete',
    descVi: 'Xoá toàn bộ dữ liệu EChatly (có hộp thoại xác nhận)',
    descEn: 'Delete all EChatly data (opens confirmation dialog)',
  },
  {
    id: 'release-check',
    parent: '/release',
    word: 'check',
    trigger: '/release check',
    syntax: 'check',
    descVi: 'Kiểm tra version và build desktop mới nhất',
    descEn: 'Check latest desktop version and build',
  },
  {
    id: 'release-sync',
    parent: '/release',
    word: 'sync',
    trigger: '/release sync',
    syntax: 'sync',
    descVi: 'Đồng bộ bản desktop mới nhất từ GitHub',
    descEn: 'Sync latest desktop release & builds from GitHub',
  },
];

interface DurationPreset {
  value: string;
  descVi: string;
  descEn: string;
}

const DURATION_PRESETS: DurationPreset[] = [
  { value: '0', descVi: 'Vĩnh viễn (mặc định nếu bỏ trống)', descEn: 'Permanent (default if omitted)' },
  { value: '30', descVi: '30 giây', descEn: '30 seconds' },
  { value: '60', descVi: '60 giây (1 phút)', descEn: '60 seconds (1 minute)' },
  { value: '600', descVi: '600 giây (10 phút)', descEn: '600 seconds (10 minutes)' },
  { value: '3600', descVi: '3600 giây (1 giờ)', descEn: '3600 seconds (1 hour)' },
  { value: '86400', descVi: '86400 giây (24 giờ)', descEn: '86400 seconds (24 hours)' },
  { value: '604800', descVi: '604800 giây (7 ngày)', descEn: '604800 seconds (7 days)' },
];

type SuggestionItem =
  | {
      kind: 'command' | 'subcommand';
      key: string;
      label: string;
      matchQuery: string;
      syntax: string;
      desc: string;
      insertValue: string;
    }
  | {
      kind: 'user';
      key: string;
      label: string;
      matchQuery: string;
      username: string;
      displayName: string;
      avatar?: string;
      badge?: string;
      insertValue: string;
    }
  | {
      kind: 'duration';
      key: string;
      label: string;
      matchQuery: string;
      durationValue: string;
      desc: string;
      insertValue: string;
    };

function renderHighlightedText(text: string, query: string) {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <span className="bg-[#2563EB]/18 dark:bg-[#60A5FA]/25 text-[#1D4ED8] dark:text-[#93C5FD] font-bold rounded-[2px]">
        {text.slice(idx, idx + query.length)}
      </span>
      {text.slice(idx + query.length)}
    </>
  );
}

interface CommandResultState {
  status: 'success' | 'error' | 'info';
  title: string;
  subtitle?: string;
  releaseInfo?: LatestDesktopReleaseInfo;
  publishedVersion?: string;
  publishedBuild?: string;
}

function parseBanDurationToken(token: string): number | null {
  const clean = token.trim();
  if (!clean || !/^\d+$/.test(clean)) return null;
  const num = Number.parseInt(clean, 10);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(num, 315_360_000);
}

interface AdminCommandBarProps {
  onCommandSuccess?: () => void;
}

export function AdminCommandBar({ onCommandSuccess }: AdminCommandBarProps) {
  const navigate = useNavigate();
  const { firebaseUser } = useAuth();
  const { language } = useLanguage();
  const { showToast } = useToast();
  const isVi = language === 'vi';
  const actorUid = firebaseUser?.uid || '';

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [value, setValue] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [dismissedForValue, setDismissedForValue] = useState<string | null>(null);
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CommandResultState | null>(null);

  // Lazy-cached user & ban directory for instant client-side autocomplete
  const [cachedUsers, setCachedUsers] = useState<UserPublicProfile[]>([]);
  const [cachedBans, setCachedBans] = useState<BannedUserRecord[]>([]);
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const [loadingDirectory, setLoadingDirectory] = useState(false);

  // Wipe confirmation modal state (/server delete)
  const [wipeModalOpen, setWipeModalOpen] = useState(false);
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [wipePreserveConfig, setWipePreserveConfig] = useState(true);
  const [wipeKeepCurrentAdmin, setWipeKeepCurrentAdmin] = useState(true);
  const [wipeRunning, setWipeRunning] = useState(false);
  const [wipeProgress, setWipeProgress] = useState<WipeAllDataProgress | null>(null);
  const [wipeError, setWipeError] = useState('');

  const ensureDirectoryLoaded = useCallback(
    async (force = false) => {
      if (!actorUid) return;
      if (loadingDirectory) return;
      if (directoryLoaded && !force) return;
      setLoadingDirectory(true);
      try {
        const [usersList, bansList] = await Promise.all([
          fetchAllUsersAdmin(150).catch(() => [] as UserPublicProfile[]),
          fetchBannedUsersAdmin().catch(() => [] as BannedUserRecord[]),
        ]);
        setCachedUsers(usersList);
        setCachedBans(bansList);
        setDirectoryLoaded(true);
      } finally {
        setLoadingDirectory(false);
      }
    },
    [actorUid, directoryLoaded, loadingDirectory]
  );

  // IDE / Minecraft-style command parser, live syntax hint, and instant contextual autocomplete
  const autocomplete = useMemo(() => {
    const raw = value;
    const withSlash = raw.startsWith('/') ? raw : raw.trim() ? `/${raw}` : '';
    const hasTrailingSpace = /\s$/.test(withSlash);
    const trimmed = withSlash.trim();
    const parts = trimmed ? trimmed.split(/\s+/) : [];
    const firstCmd = (parts[0] || '').toLowerCase();
    const activeRoot = ROOT_COMMANDS.find((c) => c.trigger === firstCmd) || null;
    const tokenIndex = parts.length === 0 ? 0 : hasTrailingSpace ? parts.length : parts.length - 1;

    let syntaxTokens: string[] = [];
    let activeHint = '';
    if (activeRoot) {
      syntaxTokens = activeRoot.syntax.split(/\s+/);
      if (firstCmd === '/kick') {
        if (tokenIndex === 1) {
          activeHint = isVi ? 'Chọn hoặc nhập @username cần kick' : 'Pick or type target @username';
        } else if (tokenIndex >= 2) {
          activeHint = isVi
            ? 'Tin nhắn tuỳ chọn — nhấn Enter để thực thi'
            : 'Optional reason message — press Enter to run';
        }
      } else if (firstCmd === '/ban') {
        if (tokenIndex === 1) {
          activeHint = isVi ? 'Chọn hoặc nhập @username cần ban' : 'Pick or type target @username';
        } else if (tokenIndex === 2) {
          activeHint = isVi
            ? 'Số giây (bỏ trống = 0 / vĩnh viễn) — Enter để chạy ngay'
            : 'Duration in seconds (empty = 0 / permanent)';
        } else if (tokenIndex >= 3) {
          activeHint = isVi
            ? 'Tin nhắn tuỳ chọn — nhấn Enter để thực thi'
            : 'Optional reason message — press Enter to run';
        }
      } else if (firstCmd === '/unban') {
        activeHint = isVi
          ? 'Chọn hoặc nhập @username đang bị ban'
          : 'Pick or type banned @username';
      } else if (firstCmd === '/server') {
        activeHint = isVi
          ? 'Chọn thao tác: close / open / delete'
          : 'Choose action: close / open / delete';
      } else if (firstCmd === '/release') {
        activeHint = isVi
          ? 'Chọn thao tác: check / sync'
          : 'Choose action: check / sync';
      }
    }

    const baseResult = {
      syntaxTokens,
      activeTokenIdx: Math.min(tokenIndex, Math.max(0, syntaxTokens.length - 1)),
      activeHint,
    };

    // Stage 1: Root commands (shown immediately on "/" or while typing command prefix)
    if (parts.length === 0 || (parts.length === 1 && !hasTrailingSpace)) {
      const cmdQuery = firstCmd.replace(/^\/+/, '');
      const matching = cmdQuery
        ? ROOT_COMMANDS.filter(
            (c) => c.word.startsWith(cmdQuery) || c.word.includes(cmdQuery)
          ).sort((a, b) => {
            const ap = a.word.startsWith(cmdQuery) ? 0 : 1;
            const bp = b.word.startsWith(cmdQuery) ? 0 : 1;
            return ap - bp || a.word.localeCompare(b.word);
          })
        : ROOT_COMMANDS;

      // Exact single root command without trailing space -> hide list? No, keep hint & let Tab add space or Enter warn/show; wait:
      // Hide popup only if exact match with NO other prefix alternatives so user can press space/tab or keep typing
      const exactOnly =
        cmdQuery.length > 0 && matching.length === 1 && matching[0].word === cmdQuery;

      const items: SuggestionItem[] = exactOnly
        ? []
        : matching.map((c) => ({
            kind: 'command',
            key: `cmd-${c.id}`,
            label: c.trigger,
            matchQuery: cmdQuery,
            syntax: c.syntax,
            desc: isVi ? c.descVi : c.descEn,
            insertValue: c.template,
          }));

      return {
        ...baseResult,
        stage: 'command' as const,
        headerLabel: isVi ? 'Lệnh' : 'Commands',
        items,
      };
    }

    // Stage 2a: Subcommands for /server and /release (immediately after space too)
    if (
      (firstCmd === '/server' || firstCmd === '/release') &&
      ((parts.length === 1 && hasTrailingSpace) || (parts.length === 2 && !hasTrailingSpace))
    ) {
      const subQuery = parts.length === 2 && !hasTrailingSpace ? (parts[1] || '').toLowerCase() : '';
      const scopedSubs = SUB_COMMANDS.filter((s) => s.parent === firstCmd);
      const matchingSubs = subQuery
        ? scopedSubs
            .filter((s) => s.word.startsWith(subQuery) || s.word.includes(subQuery))
            .sort((a, b) => {
              const ap = a.word.startsWith(subQuery) ? 0 : 1;
              const bp = b.word.startsWith(subQuery) ? 0 : 1;
              return ap - bp || a.word.localeCompare(b.word);
            })
        : scopedSubs;

      // If user typed exact complete subcommand (e.g. /server close), hide list so Enter runs immediately
      if (subQuery && scopedSubs.some((s) => s.word === subQuery)) {
        return {
          ...baseResult,
          stage: 'subcommand' as const,
          headerLabel: isVi ? 'Tham số' : 'Subcommands',
          items: [] as SuggestionItem[],
        };
      }

      const items: SuggestionItem[] = matchingSubs.map((s) => ({
        kind: 'subcommand',
        key: `sub-${s.id}`,
        label: s.word,
        matchQuery: subQuery,
        syntax: s.trigger,
        desc: isVi ? s.descVi : s.descEn,
        insertValue: s.trigger,
      }));

      return {
        ...baseResult,
        stage: 'subcommand' as const,
        headerLabel: isVi ? 'Lệnh con' : 'Subcommands',
        items,
      };
    }

    const isUserCmd = firstCmd === '/kick' || firstCmd === '/ban' || firstCmd === '/unban';

    // Stage 2b: Username autocomplete for /kick, /ban, /unban (immediately after space too)
    if (
      isUserCmd &&
      ((parts.length === 1 && hasTrailingSpace) || (parts.length === 2 && !hasTrailingSpace))
    ) {
      const rawUserToken = parts.length === 2 && !hasTrailingSpace ? parts[1] || '' : '';
      const userQuery = rawUserToken.replace(/^@+/, '').toLowerCase();

      const activeBansMap = new Map<string, BannedUserRecord>();
      for (const b of cachedBans) {
        if (isBanActive(b)) {
          activeBansMap.set(b.uid, b);
        }
      }

      const usersByUid = new Map<string, UserPublicProfile>();
      for (const u of cachedUsers) {
        usersByUid.set(u.uid, u);
      }

      interface CandidateUser {
        uid: string;
        username: string;
        usernameLower: string;
        displayName: string;
        displayNameLower: string;
        avatar?: string;
        badge?: string;
        isBannedFirst?: boolean;
      }

      const candidates: CandidateUser[] = [];
      const seenUids = new Set<string>();

      if (firstCmd === '/unban') {
        for (const ban of activeBansMap.values()) {
          const profileMatch = usersByUid.get(ban.uid);
          const uname = ban.username || profileMatch?.username || '';
          if (!uname) continue;
          seenUids.add(ban.uid);
          candidates.push({
            uid: ban.uid,
            username: uname,
            usernameLower: uname.toLowerCase(),
            displayName: ban.displayName || profileMatch?.displayName || uname,
            displayNameLower: (ban.displayName || profileMatch?.displayName || uname).toLowerCase(),
            avatar: profileMatch?.avatar,
            badge: formatBanDurationRemaining(ban),
            isBannedFirst: true,
          });
        }
        for (const u of cachedUsers) {
          if (seenUids.has(u.uid)) continue;
          const uname = u.username || '';
          const unameLower = (u.usernameLowercase || uname).toLowerCase();
          if (!uname || u.uid === actorUid || unameLower === ADMIN_USERNAME) continue;
          const dname = u.displayName || uname;
          candidates.push({
            uid: u.uid,
            username: uname,
            usernameLower: unameLower,
            displayName: dname,
            displayNameLower: (u.displayNameLowercase || dname).toLowerCase(),
            avatar: u.avatar,
          });
        }
      } else {
        for (const u of cachedUsers) {
          const uname = u.username || '';
          const unameLower = (u.usernameLowercase || uname).toLowerCase();
          if (!uname || u.uid === actorUid || unameLower === ADMIN_USERNAME) continue;
          const dname = u.displayName || uname;
          const activeBan = activeBansMap.get(u.uid);
          candidates.push({
            uid: u.uid,
            username: uname,
            usernameLower: unameLower,
            displayName: dname,
            displayNameLower: (u.displayNameLowercase || dname).toLowerCase(),
            avatar: u.avatar,
            badge: activeBan ? 'BANNED' : undefined,
          });
        }
      }

      // If exact username already typed, hide list so Enter executes immediately
      if (userQuery && candidates.some((c) => c.usernameLower === userQuery)) {
        return {
          ...baseResult,
          stage: 'username' as const,
          headerLabel: isVi ? 'Tài khoản' : 'Users',
          items: [] as SuggestionItem[],
        };
      }

      const filtered = candidates
        .filter((c) => {
          if (!userQuery) return true;
          return c.usernameLower.includes(userQuery) || c.displayNameLower.includes(userQuery);
        })
        .sort((a, b) => {
          const aBan = a.isBannedFirst ? 0 : 1;
          const bBan = b.isBannedFirst ? 0 : 1;
          if (aBan !== bBan) return aBan - bBan;
          if (userQuery) {
            const aPrefix = a.usernameLower.startsWith(userQuery) ? 0 : 1;
            const bPrefix = b.usernameLower.startsWith(userQuery) ? 0 : 1;
            if (aPrefix !== bPrefix) return aPrefix - bPrefix;
          }
          return a.usernameLower.localeCompare(b.usernameLower);
        })
        .slice(0, 12);

      const items: SuggestionItem[] = filtered.map((c) => ({
        kind: 'user',
        key: `user-${c.uid}`,
        label: `@${c.username}`,
        matchQuery: userQuery,
        username: c.username,
        displayName: c.displayName,
        avatar: c.avatar,
        badge: c.badge,
        insertValue:
          firstCmd === '/unban'
            ? `/unban @${c.username}`
            : `${firstCmd} @${c.username} `,
      }));

      return {
        ...baseResult,
        stage: 'username' as const,
        headerLabel:
          firstCmd === '/unban'
            ? isVi
              ? 'Tài khoản gỡ ban'
              : 'Banned users'
            : isVi
              ? 'Tài khoản'
              : 'Users',
        items,
      };
    }

    // Stage 3: Numeric seconds presets for /ban <username> <giây> (immediately after space too)
    if (
      firstCmd === '/ban' &&
      ((parts.length === 2 && hasTrailingSpace) || (parts.length === 3 && !hasTrailingSpace))
    ) {
      const targetUser = parts[1];
      const durQuery = parts.length === 3 && !hasTrailingSpace ? (parts[2] || '').toLowerCase() : '';

      // If user typed a non-numeric message token (e.g. "spam"), don't show duration suggestions
      if (durQuery && !/^\d+$/.test(durQuery)) {
        return {
          ...baseResult,
          stage: 'message' as const,
          headerLabel: '',
          items: [] as SuggestionItem[],
        };
      }

      if (durQuery && DURATION_PRESETS.some((p) => p.value === durQuery)) {
        return {
          ...baseResult,
          stage: 'duration' as const,
          headerLabel: isVi ? 'Thời hạn (giây)' : 'Duration (seconds)',
          items: [] as SuggestionItem[],
        };
      }

      const matchingDurations = durQuery
        ? DURATION_PRESETS.filter((p) => p.value.startsWith(durQuery))
        : DURATION_PRESETS;

      const items: SuggestionItem[] = matchingDurations.map((p) => ({
        kind: 'duration',
        key: `dur-${p.value}`,
        label: p.value,
        matchQuery: durQuery,
        durationValue: p.value,
        desc: isVi ? p.descVi : p.descEn,
        insertValue: `/ban ${targetUser} ${p.value} `,
      }));

      return {
        ...baseResult,
        stage: 'duration' as const,
        headerLabel: isVi ? 'Thời hạn (giây)' : 'Duration (seconds)',
        items,
      };
    }

    return {
      ...baseResult,
      stage: activeRoot ? ('message' as const) : ('idle' as const),
      headerLabel: '',
      items: [] as SuggestionItem[],
    };
  }, [value, cachedUsers, cachedBans, actorUid, isVi]);

  const isListDismissed = dismissedForValue !== null && dismissedForValue === value;
  const visibleItems = isListDismissed ? [] : autocomplete.items;
  const activeSuggestion = visibleItems[highlightIndex] || visibleItems[0] || null;

  // Compute inline ghost completion suffix (IDE / Minecraft style tab preview)
  const ghostSuffix = useMemo(() => {
    if (!activeSuggestion || !value || running) return '';
    const candidate = activeSuggestion.insertValue;
    if (candidate.toLowerCase().startsWith(value.toLowerCase()) && candidate.length > value.length) {
      return candidate.slice(value.length);
    }
    return '';
  }, [activeSuggestion, value, running]);

  const showSyntaxBar =
    (dropdownOpen || mobilePaletteOpen) &&
    !isListDismissed &&
    value.trim().startsWith('/') &&
    autocomplete.syntaxTokens.length > 0;

  // Ensure directory is loaded whenever user opens dropdown or types /kick, /ban, /unban
  useEffect(() => {
    const low = value.trim().toLowerCase();
    if (
      dropdownOpen ||
      mobilePaletteOpen ||
      low.startsWith('/kick') ||
      low.startsWith('/ban') ||
      low.startsWith('/unban')
    ) {
      void ensureDirectoryLoaded();
    }
  }, [value, dropdownOpen, mobilePaletteOpen, ensureDirectoryLoaded]);

  // Reset highlight whenever the list updates
  useEffect(() => {
    setHighlightIndex(0);
  }, [value, autocomplete.stage]);

  // Keep highlighted option scrolled into view on ArrowUp / ArrowDown
  useEffect(() => {
    const el = itemRefs.current[highlightIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIndex]);

  // Global "/" shortcut when focus is outside editable elements, and Ctrl+/ / Cmd+/ anytime
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        if (window.innerWidth < 1024) {
          setMobilePaletteOpen(true);
          setTimeout(() => mobileInputRef.current?.focus(), 20);
        } else {
          setDropdownOpen(true);
          inputRef.current?.focus();
          if (!value) setValue('/');
        }
        return;
      }

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const active = document.activeElement as HTMLElement | null;
        const tag = active?.tagName?.toLowerCase() || '';
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          Boolean(active?.isContentEditable);
        if (isEditable) return;
        e.preventDefault();
        if (window.innerWidth < 1024) {
          setMobilePaletteOpen(true);
          setTimeout(() => {
            setValue((prev) => prev || '/');
            mobileInputRef.current?.focus();
          }, 20);
        } else {
          setDropdownOpen(true);
          setValue((prev) => prev || '/');
          setTimeout(() => inputRef.current?.focus(), 0);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [value]);

  // Click outside closes desktop dropdown and result card
  useEffect(() => {
    if (!dropdownOpen && !result) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setDropdownOpen(false);
        setResult(null);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [dropdownOpen, result]);

  const selectSuggestion = (item: SuggestionItem) => {
    setValue(item.insertValue);
    setDismissedForValue(null);
    setResult(null);
    if (mobilePaletteOpen) {
      mobileInputRef.current?.focus();
    } else {
      setDropdownOpen(true);
      inputRef.current?.focus();
    }
  };

  const executeCommand = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || running) return;
    if (!actorUid) {
      showToast(
        isVi ? 'Chưa đăng nhập tài khoản admin.' : 'Admin authentication required.',
        'error'
      );
      return;
    }

    const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    const tokens = withSlash.split(/\s+/);
    const cmd = tokens[0].toLowerCase();

    const fail = (title: string, subtitle?: string) => {
      setResult({ status: 'error', title, subtitle });
      showToast(title, 'error', subtitle);
    };

    if (cmd === '/kick') {
      const targetArg = tokens[1];
      if (!targetArg) {
        fail(
          isVi ? 'Thiếu username cho /kick' : 'Missing username for /kick',
          '/kick <username> [tin nhắn]'
        );
        return;
      }
      const message = withSlash.replace(/^\/\S+\s+\S+\s*/, '').trim();
      setRunning(true);
      try {
        const target = await resolveUserByUsernameAdmin(targetArg);
        if (!target) {
          fail(
            isVi
              ? `Không tìm thấy @${targetArg.replace(/^@+/, '')}`
              : `User @${targetArg.replace(/^@+/, '')} not found`
          );
          return;
        }
        if (target.uid === actorUid || target.usernameLowercase === ADMIN_USERNAME) {
          fail(isVi ? 'Không thể kick tài khoản admin.' : 'Cannot kick the admin account.');
          return;
        }
        const revoked = await kickUserAdmin(actorUid, target, message);
        const title = isVi
          ? `Đã kick @${target.username}`
          : `Kicked @${target.username}`;
        const subtitle = isVi
          ? `Đã thu hồi ${revoked} phiên đăng nhập${message ? ` · "${message}"` : ''}`
          : `Revoked ${revoked} active session(s)${message ? ` · "${message}"` : ''}`;
        setResult({ status: 'success', title, subtitle });
        showToast(title, 'success', subtitle);
        setValue('');
        onCommandSuccess?.();
      } catch (err) {
        fail(
          isVi ? 'Không thể kick tài khoản' : 'Failed to kick user',
          err instanceof Error ? err.message : undefined
        );
      } finally {
        setRunning(false);
      }
      return;
    }

    if (cmd === '/ban') {
      const targetArg = tokens[1];
      if (!targetArg) {
        fail(
          isVi ? 'Thiếu username cho /ban' : 'Missing username for /ban',
          '/ban <username> [thời hạn] [tin nhắn]'
        );
        return;
      }
      const afterUser = withSlash.replace(/^\/\S+\s+\S+\s*/, '');
      let durationSeconds = 0;
      let message = '';
      if (tokens[2] !== undefined) {
        const parsed = parseBanDurationToken(tokens[2]);
        if (parsed !== null) {
          durationSeconds = parsed;
          message = afterUser.replace(/^\S+\s*/, '').trim();
        } else {
          durationSeconds = 0;
          message = afterUser.trim();
        }
      }

      setRunning(true);
      try {
        const target = await resolveUserByUsernameAdmin(targetArg);
        if (!target) {
          fail(
            isVi
              ? `Không tìm thấy @${targetArg.replace(/^@+/, '')}`
              : `User @${targetArg.replace(/^@+/, '')} not found`
          );
          return;
        }
        if (target.uid === actorUid || target.usernameLowercase === ADMIN_USERNAME) {
          fail(isVi ? 'Không thể ban tài khoản admin.' : 'Cannot ban the admin account.');
          return;
        }
        await banUserAdmin(actorUid, target, message, durationSeconds);
        const durLabel = formatBanSecondsLabel(durationSeconds);
        const title = `BAN @${target.username} (${durLabel})`;
        const subtitle = message || (isVi ? 'Không kèm tin nhắn' : 'No message provided');
        setResult({ status: 'success', title, subtitle });
        showToast(title, 'success', subtitle);
        setValue('');
        void ensureDirectoryLoaded(true);
        onCommandSuccess?.();
      } catch (err) {
        fail(
          isVi ? 'Không thể ban tài khoản' : 'Failed to ban user',
          err instanceof Error ? err.message : undefined
        );
      } finally {
        setRunning(false);
      }
      return;
    }

    if (cmd === '/unban') {
      const targetArg = tokens[1];
      if (!targetArg) {
        fail(
          isVi ? 'Thiếu username cho /unban' : 'Missing username for /unban',
          '/unban <username>'
        );
        return;
      }
      const cleanLower = targetArg.trim().replace(/^@+/, '').toLowerCase();
      setRunning(true);
      try {
        const target = await resolveUserByUsernameAdmin(cleanLower);
        let targetUid = target?.uid || '';
        let targetUsername = target?.username || cleanLower;

        if (!targetUid) {
          const bannedList = await fetchBannedUsersAdmin().catch(() => []);
          const matchedBan = bannedList.find(
            (b) => (b.username || '').trim().toLowerCase() === cleanLower
          );
          if (matchedBan) {
            targetUid = matchedBan.uid;
            targetUsername = matchedBan.username || cleanLower;
          }
        }

        if (!targetUid) {
          fail(isVi ? `Không tìm thấy @${cleanLower}` : `User @${cleanLower} not found`);
          return;
        }

        await unbanUserAdmin(actorUid, targetUid, `@${targetUsername}`);
        const title = `UNBAN @${targetUsername}`;
        setResult({ status: 'success', title });
        showToast(title, 'success');
        setValue('');
        void ensureDirectoryLoaded(true);
        onCommandSuccess?.();
      } catch (err) {
        fail(
          isVi ? 'Không thể gỡ ban' : 'Failed to unban user',
          err instanceof Error ? err.message : undefined
        );
      } finally {
        setRunning(false);
      }
      return;
    }

    if (cmd === '/server') {
      const sub = (tokens[1] || '').toLowerCase();
      if (sub === 'close' || sub === 'open') {
        const nextClosed = sub === 'close';
        setRunning(true);
        try {
          const cfg = await fetchAdminConfig();
          await saveAdminConfig(actorUid, {
            maintenanceMode: nextClosed,
            maintenanceMessage: cfg.maintenanceMessage,
            minDesktopVersion: cfg.minDesktopVersion,
            desktopDownloadUrl: cfg.desktopDownloadUrl,
            latestDesktopVersion: cfg.latestDesktopVersion ?? '',
            updateTitle: cfg.updateTitle ?? '',
            updateNotes: cfg.updateNotes ?? '',
            updateNoticeId: cfg.updateNoticeId ?? '',
            lockedFormatCodes: cfg.lockedFormatCodes ?? [],
          });
          const title = nextClosed
            ? isVi
              ? 'Đã đóng EChatly'
              : 'EChatly closed'
            : isVi
              ? 'Đã mở lại EChatly'
              : 'EChatly opened';
          const subtitle = nextClosed
            ? isVi
              ? 'Chế độ bảo trì đang bật cho người dùng thường.'
              : 'Maintenance mode is now enabled.'
            : isVi
              ? 'Hệ thống đã hoạt động bình thường trở lại.'
              : 'System is now open to all users.';
          setResult({ status: nextClosed ? 'info' : 'success', title, subtitle });
          showToast(title, nextClosed ? 'info' : 'success', subtitle);
          setValue('');
          onCommandSuccess?.();
        } catch (err) {
          fail(
            isVi ? 'Không thể cập nhật trạng thái máy chủ' : 'Failed to update server state',
            err instanceof Error ? err.message : undefined
          );
        } finally {
          setRunning(false);
        }
        return;
      }

      if (sub === 'delete') {
        setValue('');
        setDropdownOpen(false);
        setMobilePaletteOpen(false);
        setWipeConfirmText('');
        setWipeError('');
        setWipeProgress(null);
        setWipeModalOpen(true);
        return;
      }

      fail(
        isVi ? 'Lệnh /server không hợp lệ' : 'Invalid /server subcommand',
        '/server close | /server open | /server delete'
      );
      return;
    }

    if (cmd === '/release') {
      const sub = (tokens[1] || '').toLowerCase();
      if (sub === 'check') {
        setRunning(true);
        try {
          const cfg = await fetchAdminConfig();
          const info = await fetchLatestDesktopRelease(cfg.desktopDownloadUrl, {
            latestOnly: true,
          });
          const title =
            info.source === 'github'
              ? isVi
                ? 'Bản desktop mới nhất từ GitHub'
                : 'Latest GitHub desktop release'
              : isVi
                ? 'Bản desktop hiện tại (Local)'
                : 'Latest desktop release (Local)';
          const summaryLine = `v${info.version || '—'} · Build ${info.buildCode || '—'}`;
          setResult({
            status: 'info',
            title,
            subtitle: summaryLine,
            releaseInfo: info,
            publishedVersion: cfg.latestDesktopVersion || '',
            publishedBuild: cfg.updateNoticeId || '',
          });
          showToast(`${title}: ${summaryLine}`, 'info');
          setValue('');
        } catch (err) {
          fail(
            isVi ? 'Không thể kiểm tra bản release' : 'Failed to check latest release',
            err instanceof Error ? err.message : undefined
          );
        } finally {
          setRunning(false);
        }
        return;
      }

      if (sub === 'sync') {
        setRunning(true);
        try {
          const summary = await syncLatestReleaseFromGithubAdmin(actorUid);
          const { latestRelease, syncedBuildsCount, publishedUpdated } = summary;
          const verStr = `v${latestRelease.version || '—'}`;
          const buildStr = latestRelease.buildCode || '—';
          const title = isVi
            ? `Đã đồng bộ từ GitHub (${verStr})`
            : `Synced from GitHub (${verStr})`;
          const subtitle = isVi
            ? `Build ${buildStr} · Đã đồng bộ ${syncedBuildsCount} build${
                publishedUpdated ? ' · Đã cập nhật thông báo bản mới' : ''
              }`
            : `Build ${buildStr} · Synced ${syncedBuildsCount} builds${
                publishedUpdated ? ' · Updated published release' : ''
              }`;
          setResult({
            status: 'success',
            title,
            subtitle,
            releaseInfo: latestRelease,
            publishedVersion: latestRelease.version,
            publishedBuild: latestRelease.buildCode,
          });
          showToast(title, 'success', subtitle);
          setValue('');
          onCommandSuccess?.();
        } catch (err) {
          fail(
            isVi ? 'Đồng bộ GitHub thất bại' : 'GitHub release sync failed',
            err instanceof Error ? err.message : undefined
          );
        } finally {
          setRunning(false);
        }
        return;
      }

      fail(
        isVi ? 'Lệnh /release không hợp lệ' : 'Invalid /release subcommand',
        '/release check | /release sync'
      );
      return;
    }

    fail(
      isVi ? `Lệnh không tồn tại: ${cmd}` : `Unknown command: ${cmd}`,
      isVi
        ? 'Hỗ trợ: /kick, /ban, /unban, /server, /release'
        : 'Supported: /kick, /ban, /unban, /server, /release'
    );
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const items = visibleItems;

    if (e.key === 'Escape') {
      e.preventDefault();
      if (items.length > 0 || showSyntaxBar) {
        // First Escape dismisses autocomplete popup (VS Code / Minecraft style), keeping typed command
        setDismissedForValue(value);
        return;
      }
      setDropdownOpen(false);
      setMobilePaletteOpen(false);
      setResult(null);
      inputRef.current?.blur();
      return;
    }

    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      setHighlightIndex((prev) => (prev + 1) % items.length);
      return;
    }

    if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      setHighlightIndex((prev) => (prev - 1 + items.length) % items.length);
      return;
    }

    if (e.key === 'ArrowRight' && ghostSuffix && activeSuggestion) {
      const target = e.currentTarget;
      const atEnd =
        target.selectionStart === value.length && target.selectionEnd === value.length;
      if (atEnd) {
        e.preventDefault();
        selectSuggestion(activeSuggestion);
        return;
      }
    }

    if (e.key === 'Tab' && items.length > 0) {
      e.preventDefault();
      const targetItem = items[highlightIndex] || items[0];
      if (targetItem) selectSuggestion(targetItem);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = value.trim();
      const selected = items[highlightIndex] || items[0];

      // In Minecraft/IDE style, Enter completes the highlighted suggestion when the user is still picking a token;
      // exception: on /ban @user <space> or /kick @user <space> (optional arg), pressing Enter immediately if input ends with space + full args can execute,
      // otherwise complete the highlighted item cleanly.
      if (selected && !isListDismissed) {
        const allowDirectExec =
          autocomplete.stage === 'duration' && /\s$/.test(value);
        if (!allowDirectExec) {
          selectSuggestion(selected);
          return;
        }
      }

      if (!trimmed || trimmed === '/') return;
      void executeCommand(trimmed);
    }
  };

  const renderPanelContent = () => {
    const { headerLabel, syntaxTokens, activeTokenIdx, activeHint } = autocomplete;
    const items = visibleItems;
    itemRefs.current = [];
    if (!result && items.length === 0 && !showSyntaxBar) return null;

    return (
      <div className="space-y-2">
        {result && (
          <div
            className={`rounded-xl border p-3 text-xs space-y-1.5 ${
              result.status === 'error'
                ? 'border-rose-500/35 bg-rose-500/8 text-rose-700 dark:text-rose-300'
                : result.status === 'success'
                  ? 'border-emerald-500/35 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                  : 'border-[#2563EB]/30 bg-[#2563EB]/8 text-[#1E40AF] dark:text-[#93C5FD]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {result.status === 'error' ? (
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="font-semibold leading-snug">{result.title}</p>
                  {result.subtitle && (
                    <p className="text-[11px] opacity-85 mt-0.5 break-words">{result.subtitle}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResult(null)}
                aria-label={isVi ? 'Đóng kết quả' : 'Dismiss result'}
                className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {result.releaseInfo && (
              <div className="mt-2 pt-2 border-t border-current/15 grid grid-cols-2 gap-2 text-[11px] text-[#141413] dark:text-[#F5F4F0]">
                <div className="rounded-lg bg-white/75 dark:bg-[#111110]/75 px-2.5 py-1.5 border border-[#E4E4E0] dark:border-[#282825]">
                  <span className="block text-[10px] text-[#6E6E68] dark:text-[#9A9A92]">
                    Version
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    v{result.releaseInfo.version || '—'}
                  </span>
                </div>
                <div className="rounded-lg bg-white/75 dark:bg-[#111110]/75 px-2.5 py-1.5 border border-[#E4E4E0] dark:border-[#282825]">
                  <span className="block text-[10px] text-[#6E6E68] dark:text-[#9A9A92]">
                    Build
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {result.releaseInfo.buildCode || '—'}
                  </span>
                </div>
                <div className="col-span-2 flex items-center justify-between gap-2 text-[10.5px] text-[#575652] dark:text-[#B4B3AC]">
                  <span className="truncate font-mono">
                    {result.releaseInfo.source === 'github' ? 'GitHub' : 'Local'} ·{' '}
                    {result.releaseInfo.repo}
                    {result.publishedVersion
                      ? ` · App: v${result.publishedVersion}${
                          result.publishedBuild ? ` (${result.publishedBuild})` : ''
                        }`
                      : ''}
                  </span>
                  {result.releaseInfo.downloadUrl && (
                    <a
                      href={result.releaseInfo.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] hover:underline font-semibold shrink-0"
                    >
                      <span>Link</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Minecraft / VS Code live signature helper */}
        {showSyntaxBar && (
          <div className="px-2.5 py-2 rounded-xl bg-[#F4F4F1] dark:bg-[#111110] border border-[#E4E4E0] dark:border-[#282825]">
            <div className="flex flex-wrap items-center gap-1 font-mono text-[11.5px]">
              {syntaxTokens.map((tok, i) => {
                const isActive = i === activeTokenIdx;
                const isDone = i < activeTokenIdx;
                return (
                  <span
                    key={`${tok}-${i}`}
                    className={`px-1 py-0.5 rounded ${
                      isActive
                        ? 'bg-[#2563EB]/14 text-[#1D4ED8] dark:bg-[#60A5FA]/20 dark:text-[#93C5FD] font-semibold'
                        : isDone
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-[#85847E] dark:text-[#787870]'
                    }`}
                  >
                    {tok}
                  </span>
                );
              })}
            </div>
            {activeHint && (
              <p className="mt-1 text-[10.5px] text-[#6E6E68] dark:text-[#9A9A92] leading-snug">
                {activeHint}
              </p>
            )}
          </div>
        )}

        {items.length > 0 && (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[#85847E]">
              <span>
                {headerLabel} ({items.length})
              </span>
              {loadingDirectory &&
                (autocomplete.stage === 'username' || autocomplete.stage === 'command') && (
                  <Loader2 className="w-3 h-3 animate-spin" />
                )}
            </div>

            <div className="max-h-64 overflow-y-auto space-y-0.5 pr-0.5">
              {items.map((item, idx) => {
                const active = idx === highlightIndex;

                if (item.kind === 'command' || item.kind === 'subcommand') {
                  const tag = item.kind === 'command' ? 'cmd' : 'sub';
                  return (
                    <button
                      key={item.key}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onClick={() => selectSuggestion(item)}
                      className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2563EB]/12 text-[#141413] dark:text-[#F5F4F0]'
                          : 'hover:bg-[#F4F4F1] dark:hover:bg-[#1E1E1B] text-[#141413] dark:text-[#F5F4F0]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[9.5px] uppercase px-1.5 py-0.5 rounded bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] shrink-0">
                          {tag}
                        </span>
                        <div className="min-w-0">
                          <p className="font-mono text-[11.5px] font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                            {item.kind === 'command' ? (
                              <>
                                /{renderHighlightedText(item.label.slice(1), item.matchQuery)}
                              </>
                            ) : (
                              renderHighlightedText(item.label, item.matchQuery)
                            )}
                          </p>
                          <p className="text-[10.5px] text-[#6E6E68] dark:text-[#9A9A92] truncate">
                            {item.desc}
                          </p>
                        </div>
                      </div>
                      <CornerDownLeft
                        className={`w-3 h-3 shrink-0 ${
                          active ? 'text-[#2563EB] dark:text-[#60A5FA]' : 'text-[#A0A098] opacity-40'
                        }`}
                      />
                    </button>
                  );
                }

                if (item.kind === 'user') {
                  return (
                    <button
                      key={item.key}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onClick={() => selectSuggestion(item)}
                      className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2563EB]/12 text-[#141413] dark:text-[#F5F4F0]'
                          : 'hover:bg-[#F4F4F1] dark:hover:bg-[#1E1E1B] text-[#141413] dark:text-[#F5F4F0]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[9.5px] uppercase px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 shrink-0">
                          usr
                        </span>
                        <Avatar src={item.avatar} name={item.displayName} size="2xs" />
                        <div className="min-w-0 flex items-baseline gap-1.5">
                          <span className="font-mono text-[11.5px] font-semibold text-[#141413] dark:text-[#F5F4F0] truncate">
                            @{renderHighlightedText(item.username, item.matchQuery)}
                          </span>
                          <span className="text-[10.5px] text-[#6E6E68] dark:text-[#9A9A92] truncate">
                            {renderHighlightedText(item.displayName, item.matchQuery)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.badge && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/12 text-rose-600 dark:text-rose-400 font-mono text-[9.5px] font-semibold">
                            {item.badge}
                          </span>
                        )}
                        <CornerDownLeft
                          className={`w-3 h-3 ${
                            active ? 'text-[#2563EB] dark:text-[#60A5FA]' : 'text-[#A0A098] opacity-40'
                          }`}
                        />
                      </div>
                    </button>
                  );
                }

                if (item.kind !== 'duration') return null;

                return (
                  <button
                    key={item.key}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setHighlightIndex(idx)}
                    onClick={() => selectSuggestion(item)}
                    className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2563EB]/12 text-[#141413] dark:text-[#F5F4F0]'
                        : 'hover:bg-[#F4F4F1] dark:hover:bg-[#1E1E1B] text-[#141413] dark:text-[#F5F4F0]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[9.5px] uppercase px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-400 shrink-0">
                        sec
                      </span>
                      <Clock className="w-3 h-3 text-[#6E6E68] dark:text-[#9A9A92] shrink-0" />
                      <div className="min-w-0 flex items-baseline gap-2">
                        <span className="font-mono text-[11.5px] font-semibold text-[#141413] dark:text-[#F5F4F0]">
                          {renderHighlightedText(item.durationValue, item.matchQuery)}
                        </span>
                        <span className="text-[10.5px] text-[#6E6E68] dark:text-[#9A9A92] truncate">
                          {item.desc}
                        </span>
                      </div>
                    </div>
                    <CornerDownLeft
                      className={`w-3 h-3 shrink-0 ${
                        active ? 'text-[#2563EB] dark:text-[#60A5FA]' : 'text-[#A0A098] opacity-40'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between px-2 pt-1.5 mt-1 border-t border-[#EFEFEC] dark:border-[#242421] font-mono text-[10px] text-[#85847E]">
              <span>↑↓ {isVi ? 'đổi' : 'move'} · Tab/Enter {isVi ? 'chọn' : 'accept'}</span>
              <span>→ ghost · Esc {isVi ? 'đóng' : 'hide'}</span>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Desktop Inline "/" Command Bar */}
      <div ref={containerRef} className="relative">
        <div
          className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border transition-colors w-36 xl:w-44 2xl:w-52 ${
            dropdownOpen
              ? 'border-[#2563EB] dark:border-[#60A5FA] bg-white dark:bg-[#141413] shadow-sm'
              : 'border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#C8C8C0] dark:hover:border-[#3A3A35]'
          }`}
        >
          {running ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          ) : (
            <Terminal className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          )}
          <div className="relative flex-1 min-w-0 overflow-hidden">
            {ghostSuffix && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center font-mono text-xs whitespace-pre select-none"
              >
                <span className="text-transparent">{value}</span>
                <span className="text-[#85847E]/60 dark:text-[#787870]">{ghostSuffix}</span>
              </div>
            )}
            <input
              ref={inputRef}
              type="text"
              value={value}
              disabled={running}
              onFocus={() => {
                setDropdownOpen(true);
                setDismissedForValue(null);
                if (!value) setValue('/');
              }}
              onChange={(e) => {
                setValue(e.target.value);
                setDismissedForValue(null);
                setDropdownOpen(true);
              }}
              onKeyDown={handleInputKeyDown}
              placeholder={isVi ? '/lệnh nhanh...' : '/quick command...'}
              aria-label={isVi ? 'Dòng lệnh nhanh admin' : 'Admin quick command bar'}
              spellCheck={false}
              autoComplete="off"
              className="relative w-full min-w-0 bg-transparent font-mono text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none disabled:opacity-60"
            />
          </div>
          {value && !running ? (
            <button
              type="button"
              onClick={() => {
                setValue('');
                setResult(null);
                inputRef.current?.focus();
              }}
              aria-label={isVi ? 'Xoá lệnh' : 'Clear command'}
              className="p-0.5 rounded text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          ) : (
            <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[#E4E4E0] dark:border-[#2C2C28] bg-white dark:bg-[#181816] text-[#9A9A92] shrink-0">
              /
            </kbd>
          )}
        </div>

        {/* Tablet/Mobile Compact Trigger */}
        <button
          type="button"
          onClick={() => {
            setMobilePaletteOpen(true);
            setTimeout(() => {
              setValue((prev) => prev || '/');
              mobileInputRef.current?.focus();
            }, 20);
          }}
          title={isVi ? 'Dòng lệnh nhanh (/)' : 'Quick command (/)'}
          aria-label={isVi ? 'Dòng lệnh nhanh (/)' : 'Quick command (/)'}
          className="lg:hidden inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:border-[#2563EB]/50 text-[#2563EB] dark:text-[#60A5FA] font-mono text-xs font-bold cursor-pointer shrink-0"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span>/</span>}
        </button>

        {/* Desktop IDE/Minecraft-style Command Suggestions, Syntax Helper & Result Popover */}
        {(result !== null || (dropdownOpen && (visibleItems.length > 0 || showSyntaxBar))) && (
          <div className="hidden lg:block absolute right-0 top-full mt-2 w-[430px] max-w-[90vw] z-50 rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-white dark:bg-[#181816] p-2.5 shadow-2xl animate-chatly-in">
            {renderPanelContent()}
          </div>
        )}
      </div>

      {/* Tablet/Mobile Command Palette Modal */}
      {mobilePaletteOpen &&
        createPortal(
          <div
            onClick={() => setMobilePaletteOpen(false)}
            className="fixed inset-0 z-[110] flex items-start justify-center bg-black/50 backdrop-blur-xs pt-16 p-3"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-white dark:bg-[#181816] p-3.5 shadow-2xl space-y-3 animate-chatly-in"
            >
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#2563EB] dark:border-[#60A5FA] bg-[#F7F7F5] dark:bg-[#0C0C0B]">
                {running ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                ) : (
                  <Terminal className="w-4 h-4 text-[#2563EB] shrink-0" />
                )}
                <div className="relative flex-1 min-w-0 overflow-hidden">
                  {ghostSuffix && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center font-mono text-xs whitespace-pre select-none"
                    >
                      <span className="text-transparent">{value}</span>
                      <span className="text-[#85847E]/60 dark:text-[#787870]">{ghostSuffix}</span>
                    </div>
                  )}
                  <input
                    ref={mobileInputRef}
                    type="text"
                    value={value}
                    disabled={running}
                    onChange={(e) => {
                      setValue(e.target.value);
                      setDismissedForValue(null);
                    }}
                    onKeyDown={handleInputKeyDown}
                    placeholder={isVi ? '/lệnh nhanh admin...' : '/admin command...'}
                    spellCheck={false}
                    autoComplete="off"
                    className="relative w-full min-w-0 bg-transparent font-mono text-xs text-[#141413] dark:text-[#F5F4F0] placeholder:text-[#85847E] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={running || !value.trim()}
                  onClick={() => void executeCommand(value)}
                  className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                >
                  Run
                </button>
                <button
                  type="button"
                  onClick={() => setMobilePaletteOpen(false)}
                  aria-label={isVi ? 'Đóng' : 'Close'}
                  className="p-1 rounded-lg text-[#85847E] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderPanelContent()}
            </div>
          </div>,
          document.body
        )}

      {/* /server delete Confirmation Modal */}
      {wipeModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[140] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-rose-500/35 bg-[#FFFFFF] dark:bg-[#181816] p-5 sm:p-6 shadow-2xl space-y-4 animate-chatly-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-rose-700 dark:text-rose-300">
                      Delete all EChatly data
                    </h2>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-0.5 leading-relaxed">
                      {isVi
                        ? 'Hành động này không thể hoàn tác. Mọi tài khoản, tin nhắn, nhóm, bạn bè và danh bạ trên KV sẽ bị xóa vĩnh viễn.'
                        : 'This action cannot be undone. All accounts, messages, groups, friends, and KV directory entries will be permanently deleted.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={wipeRunning}
                  onClick={() => setWipeModalOpen(false)}
                  aria-label={isVi ? 'Đóng' : 'Close'}
                  className="p-1.5 rounded-lg text-[#85847E] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-3.5 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={wipePreserveConfig}
                    disabled={wipeRunning}
                    onChange={(e) => setWipePreserveConfig(e.target.checked)}
                    className="mt-0.5 accent-[#2563EB]"
                  />
                  <span className="text-[#141413] dark:text-[#F5F4F0] leading-relaxed">
                    {isVi ? (
                      <>
                        Giữ lại <strong>adminConfig</strong> &amp; <strong>desktopBuilds</strong>{' '}
                        (cấu hình app, version lock và lịch sử build CHLY-)
                      </>
                    ) : (
                      <>
                        Preserve <strong>adminConfig</strong> &amp; <strong>desktopBuilds</strong>{' '}
                        (app settings, version locks, and CHLY- build history)
                      </>
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={wipeKeepCurrentAdmin}
                    disabled={wipeRunning}
                    onChange={(e) => setWipeKeepCurrentAdmin(e.target.checked)}
                    className="mt-0.5 accent-[#2563EB]"
                  />
                  <span className="text-[#141413] dark:text-[#F5F4F0] leading-relaxed">
                    {isVi ? (
                      <>
                        Giữ lại tài khoản admin hiện tại (<strong>@{ADMIN_USERNAME}</strong>). Bỏ
                        tích để xóa sạch hoàn toàn kể cả bạn.
                      </>
                    ) : (
                      <>
                        Keep my current admin account (<strong>@{ADMIN_USERNAME}</strong>). Leave
                        unchecked to delete everything including your account.
                      </>
                    )}
                  </span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#575652] dark:text-[#B4B3AC]">
                  {isVi ? (
                    <>
                      Nhập chính xác{' '}
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        DELETE ALL CHATLY DATA
                      </span>{' '}
                      để xác nhận:
                    </>
                  ) : (
                    <>
                      Type{' '}
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        DELETE ALL CHATLY DATA
                      </span>{' '}
                      to confirm:
                    </>
                  )}
                </label>
                <input
                  type="text"
                  value={wipeConfirmText}
                  disabled={wipeRunning}
                  onChange={(e) => setWipeConfirmText(e.target.value)}
                  placeholder="DELETE ALL CHATLY DATA"
                  autoComplete="off"
                  className="w-full rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-rose-500 disabled:opacity-50"
                />
              </div>

              {wipeProgress && (
                <div className="rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] p-3 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600 dark:text-rose-400" />
                    <span>
                      {wipeProgress.phase === 'firestore'
                        ? isVi
                          ? `Đang xóa Firestore (${Math.min(wipeProgress.groupIndex + 1, wipeProgress.totalGroups)}/${wipeProgress.totalGroups})...`
                          : `Deleting Firestore (${Math.min(wipeProgress.groupIndex + 1, wipeProgress.totalGroups)}/${wipeProgress.totalGroups})...`
                        : wipeProgress.phase === 'kv'
                          ? isVi
                            ? 'Đang xóa danh bạ Cloudflare KV...'
                            : 'Deleting Cloudflare KV directory...'
                          : isVi
                            ? 'Đang xóa tài khoản Firebase Auth...'
                            : 'Deleting Firebase Auth accounts...'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[#6E6E68] dark:text-[#9A9A92]">
                    Firestore: {wipeProgress.firestoreDeleted} · KV: {wipeProgress.kvDeleted} ·
                    Auth: {wipeProgress.authDeleted}
                  </p>
                </div>
              )}

              {wipeError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 break-words">
                  {wipeError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={wipeRunning}
                  onClick={() => setWipeModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold hover:bg-[#F4F4F1] dark:hover:bg-[#232320] cursor-pointer disabled:opacity-50"
                >
                  {isVi ? 'Huỷ' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={wipeRunning || wipeConfirmText.trim() !== 'DELETE ALL CHATLY DATA'}
                  onClick={async () => {
                    setWipeError('');
                    setWipeRunning(true);
                    try {
                      const res = await wipeAllChatlyDataAdmin({
                        confirmText: wipeConfirmText.trim(),
                        preserveConfigAndBuilds: wipePreserveConfig,
                        keepCurrentAdmin: wipeKeepCurrentAdmin,
                        onProgress: setWipeProgress,
                      });
                      setWipeModalOpen(false);
                      showToast(
                        isVi ? 'Đã xóa sạch dữ liệu EChatly' : 'All EChatly data deleted',
                        'success',
                        `Firestore: ${res.firestoreDeleted} · KV: ${res.kvDeleted} · Auth: ${res.authDeleted}`
                      );
                      if (res.keptCurrentAdmin) {
                        onCommandSuccess?.();
                      } else {
                        await logoutCurrentUser().catch(() => {});
                        navigate('/register', { replace: true });
                      }
                    } catch (err: unknown) {
                      setWipeError(
                        (err as Error)?.message ||
                          (isVi ? 'Không thể xóa dữ liệu.' : 'Failed to delete EChatly data.')
                      );
                    } finally {
                      setWipeRunning(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {wipeRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  {wipeRunning
                    ? isVi
                      ? 'Đang xóa...'
                      : 'Deleting...'
                    : isVi
                      ? 'Xóa vĩnh viễn tất cả'
                      : 'Delete everything'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
