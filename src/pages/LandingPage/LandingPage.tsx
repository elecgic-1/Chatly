import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  Download,
  Mic,
  Moon,
  Pause,
  Phone,
  Play,
  Search,
  Send,
  Sparkles,
  Sun,
  Users,
  Video,
  X,
} from 'lucide-react';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { fetchPublicDesktopDownloadUrl } from '../../services/admin/adminService';
import { CHAT_THEMES, getChatTheme } from '../../utils/validation';
import type { ChatThemeId } from '../../types/chatly';

type InfoModalType = 'about' | 'privacy' | 'terms' | 'contact' | null;
type MockThreadId = 'design' | 'minh' | 'trip';

const HERO_WAVE_BARS = [24, 52, 78, 44, 90, 62, 34, 82, 96, 58, 42, 72, 84, 48, 30, 60, 74, 38];

export default function LandingPage() {
  const { language, setLanguage, t } = useLanguage();
  const { resolvedTheme, setTheme } = useTheme();
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [syncImgFailed, setSyncImgFailed] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalType>(null);
  const [previewThemeId, setPreviewThemeId] = useState<ChatThemeId>('signal');
  const [activeThreadId, setActiveThreadId] = useState<MockThreadId>('design');
  const [playingVoice, setPlayingVoice] = useState(false);
  const [selectedVote, setSelectedVote] = useState<string>('obsidian');
  const [downloadUrl, setDownloadUrl] = useState('');

  const mockThreads: Record<
    MockThreadId,
    {
      name: string;
      initials: string;
      color: string;
      status: string;
      preview: string;
      time: string;
      unread?: number;
      incoming: string;
      incomingMeta: string;
      pollQuestion?: string;
      pollOptions?: { id: string; label: string; baseVotes: number }[];
    }
  > = {
    design: {
      name: 'Design & Launch',
      initials: 'DL',
      color: 'bg-[#141413] text-white dark:bg-[#2563EB]',
      status: t('landing.mockDesignStatus'),
      preview: t('landing.mockDesignPreview'),
      time: '14:13',
      unread: 2,
      incoming: t('landing.mockDesignIncoming'),
      incomingMeta: 'Minh Lam · 14:12',
      pollQuestion: t('landing.mockDesignPollQ'),
      pollOptions: [
        { id: 'paper', label: t('landing.mockDesignOpt1'), baseVotes: 5 },
        { id: 'obsidian', label: t('landing.mockDesignOpt2'), baseVotes: 7 },
      ],
    },
    minh: {
      name: 'Minh Lam',
      initials: 'ML',
      color: 'bg-[#335C67] text-white',
      status: t('landing.mockMinhStatus'),
      preview: t('landing.mockMinhPreview'),
      time: '13:48',
      incoming: t('landing.mockMinhIncoming'),
      incomingMeta: 'Minh Lam · 13:48',
    },
    trip: {
      name: 'Da Lat Trip',
      initials: 'DT',
      color: 'bg-[#7C5A3D] text-white',
      status: t('landing.mockTripStatus'),
      preview: t('landing.mockTripPreview'),
      time: '11:05',
      incoming: t('landing.mockTripIncoming'),
      incomingMeta: 'An Nguyen · 11:04',
    },
  };

  const isDesktopApp =
    typeof window !== 'undefined' && Boolean(window.chatlyDesktop?.isDesktop);

  useEffect(() => {
    if (isDesktopApp) return;
    let cancelled = false;
    fetchPublicDesktopDownloadUrl().then((url) => {
      if (!cancelled && url) setDownloadUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [isDesktopApp]);

  const activePreviewTheme = getChatTheme(previewThemeId);
  const activeThread = mockThreads[activeThreadId];

  useEffect(() => {
    if (!infoModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [infoModal]);

  return (
    <div className="min-h-dvh bg-[#ECECE8] dark:bg-[#090908] text-[#141413] dark:text-[#F5F4F0]">
      {/* Floating Centered Glass Top Nav */}
      <div className="sticky top-0 z-30 px-3 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 pointer-events-none">
        <header className="pointer-events-auto max-w-5xl mx-auto h-14 px-3 sm:px-4 rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF]/88 dark:bg-[#141413]/88 backdrop-blur-md shadow-[0_6px_24px_rgba(20,20,19,0.05)] dark:shadow-[0_8px_28px_rgba(0,0,0,0.45)] flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="whitespace-nowrap shrink-0 pl-1">
            <ChatlyLogo size="sm" />
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
            <a href="#showcase" className="hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors whitespace-nowrap">
              {t('landing.workspace')}
            </a>
            <a href="#features" className="hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors whitespace-nowrap">
              {t('landing.features')}
            </a>
            <a href="#privacy" className="hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors whitespace-nowrap">
              {t('landing.privacy')}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLanguage(language === 'en' ? 'vi' : 'en')}
              aria-label={t('lang.label')}
              className="px-2 py-1.5 rounded-xl border border-[#D8D8D2] dark:border-[#2C2C28] text-[11px] font-mono font-semibold text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors cursor-pointer"
            >
              {language === 'en' ? 'VI' : 'EN'}
            </button>
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              aria-label={t('common.toggleTheme')}
              className="p-2 rounded-xl text-[#6E6E68] dark:text-[#9A9A92] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] hover:text-[#141413] dark:hover:text-[#F5F4F0] transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {!isDesktopApp && downloadUrl && (
              <a
                href={downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D8D8D2] dark:border-[#2C2C28] text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {t('nav.downloadForWindows')}
              </a>
            )}
            <Link
              to="/login"
              className="hidden sm:inline-flex px-3 py-1.5 rounded-xl text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] transition-colors whitespace-nowrap"
            >
              {t('landing.signIn')}
            </Link>
            <Link
              to="/register"
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {t('landing.getStarted')}
            </Link>
          </div>
        </header>
      </div>

      <main>
        {/* Centered Flagship Hero */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-10 sm:pt-16 text-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="max-w-3xl mx-auto"
          >
            <h1
              className="font-display font-bold tracking-[-0.035em] text-[#141413] dark:text-[#F5F4F0] leading-[1.03] mb-5"
              style={{ fontSize: 'clamp(1.95rem, 6.8vw, 4.75rem)', textWrap: 'balance' }}
            >
              {t('landing.heroTitle')}
            </h1>
            <p className="text-base sm:text-lg text-[#575652] dark:text-[#B4B3AC] max-w-xl mx-auto leading-relaxed mb-8">
              {t('landing.heroSubtitle')}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#141413] dark:bg-[#F5F4F0] hover:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white dark:text-[#141413] dark:hover:text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {t('landing.createAccount')}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center justify-center px-6 py-3 rounded-2xl border border-[#D8D8D2] dark:border-[#2C2C28] bg-[#FFFFFF] dark:bg-[#141413] hover:bg-[#F7F7F5] dark:hover:bg-[#1E1E1B] text-[#141413] dark:text-[#F5F4F0] text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {t('landing.openChatly')}
              </Link>
              {!isDesktopApp && downloadUrl && (
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl border border-[#2563EB]/35 dark:border-[#60A5FA]/35 bg-[#2563EB]/8 hover:bg-[#2563EB]/14 text-[#2563EB] dark:text-[#60A5FA] text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  {t('nav.downloadForWindows')}
                </a>
              )}
            </div>
          </motion.div>
        </section>

        {/* Interactive Floating Workspace Showcase */}
        <section id="showcase" className="max-w-6xl mx-auto px-4 sm:px-6 pb-20">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.08 }}
            className="rounded-[28px] border border-[#D8D8D2] dark:border-[#282825] bg-[#E2E2DC]/80 dark:bg-[#0C0C0B] p-2.5 sm:p-3 shadow-[0_24px_70px_rgba(20,20,19,0.1)] dark:shadow-[0_28px_80px_rgba(0,0,0,0.6)]"
          >
            {/* Mock Top Command Bar */}
            <div className="min-h-12 py-2 px-3 mb-2 rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] flex flex-wrap items-center justify-between gap-2 sm:gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="hidden sm:flex items-center gap-1.5 pr-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]/80" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D8D8D2] dark:bg-[#32322D]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D8D8D2] dark:bg-[#32322D]" />
                </div>
                <ChatlyLogo size="sm" />
                <div className="hidden md:flex items-center gap-1 text-[11px] font-medium pl-2">
                  <span className="px-2.5 py-1 rounded-lg bg-[#F4F4F1] dark:bg-[#232320] text-[#141413] dark:text-[#F5F4F0]">
                    {t('nav.inbox')}
                  </span>
                  <span className="px-2.5 py-1 text-[#6E6E68] dark:text-[#9A9A92]">{t('nav.groups')}</span>
                  <span className="px-2.5 py-1 text-[#6E6E68] dark:text-[#9A9A92]">{t('landing.navAlerts')}</span>
                </div>
              </div>

              <div className="hidden sm:flex items-center justify-between gap-3 px-3 py-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] text-[11px] text-[#85847E] w-56">
                <span className="inline-flex items-center gap-1.5">
                  <Search className="w-3 h-3" /> {t('landing.findPeopleShort')}
                </span>
                <kbd className="font-mono text-[10px]">⌘K</kbd>
              </div>

              <div className="flex items-center gap-1.5">
                {Object.values(CHAT_THEMES).map((themeObj) => {
                  const selected = themeObj.id === previewThemeId;
                  return (
                    <button
                      key={themeObj.id}
                      type="button"
                      title={t('det.setTheme', { name: themeObj.name })}
                      onClick={() => setPreviewThemeId(themeObj.id)}
                      style={{ backgroundColor: themeObj.swatch }}
                      className={`w-4 h-4 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                        selected ? 'scale-125 ring-2 ring-offset-1 ring-[#141413] dark:ring-white dark:ring-offset-[#141413]' : 'opacity-70 hover:opacity-100'
                      }`}
                    >
                      {selected && <Check className="w-2.5 h-2.5 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mock Dual Floating Panes */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
              {/* Mock Inbox Card */}
              <div className="lg:col-span-4 rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#FFFFFF] dark:bg-[#141413] p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between px-1 pb-1">
                  <span className="font-display text-sm font-semibold">{t('nav.inbox')}</span>
                  <span className="font-mono text-[11px] text-[#9A9A92]">{t('landing.activeCount')}</span>
                </div>
                <div className="space-y-1">
                  {(Object.keys(mockThreads) as MockThreadId[]).map((id) => {
                    const thread = mockThreads[id];
                    const selected = activeThreadId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveThreadId(id)}
                        className={`relative w-full flex items-center gap-3 p-2.5 rounded-xl text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-[#F4F4F1] dark:bg-[#232320] ring-1 ring-[#E4E4E0] dark:ring-[#32322D]'
                            : 'hover:bg-[#F7F7F5] dark:hover:bg-[#1B1B19]'
                        }`}
                      >
                        {selected && (
                          <span className="absolute left-1 top-1/2 -translate-y-1/2 w-1 h-5 rounded-full bg-[#2563EB] dark:bg-[#3B82F6]" />
                        )}
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-display font-semibold shrink-0 ${
                            selected ? 'ml-1.5 ' : ''
                          }${thread.color}`}
                        >
                          {thread.initials}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold truncate">{thread.name}</span>
                            <span className="font-mono text-[10px] text-[#9A9A92] tabular-nums">
                              {thread.time}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] truncate">
                              {thread.preview}
                            </span>
                            {thread.unread && !selected && (
                              <span className="min-w-4 h-4 px-1 rounded-full bg-[#2563EB] text-white font-mono text-[9px] font-semibold flex items-center justify-center tabular-nums">
                                {thread.unread}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-auto pt-3 border-t border-[#EFEFEC] dark:border-[#232320] grid grid-cols-2 gap-1.5">
                  <span className="py-1.5 rounded-xl bg-[#141413] dark:bg-[#F5F4F0] text-white dark:text-[#141413] text-[11px] font-semibold text-center">
                    {t('sidebar.newChat')}
                  </span>
                  <span className="py-1.5 rounded-xl border border-[#E4E4E0] dark:border-[#2C2C28] text-[11px] font-semibold text-center flex items-center justify-center gap-1">
                    <Users className="w-3 h-3" /> {t('landing.groupShort')}
                  </span>
                </div>
              </div>

              {/* Mock Chat Stage Card */}
              <div className="lg:col-span-8 rounded-2xl border border-[#DFDFDA] dark:border-[#242421] bg-[#F7F7F5] dark:bg-[#111110] chat-canvas-bg overflow-hidden flex flex-col justify-between min-h-[380px]">
                {/* Glass header */}
                <div className="px-4 py-2.5 bg-[#FFFFFF]/90 dark:bg-[#141413]/90 border-b border-[#E4E4E0] dark:border-[#242421] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-display font-semibold shrink-0 ${activeThread.color}`}
                    >
                      {activeThread.initials}
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-sm font-semibold truncate">
                        {activeThread.name}
                      </p>
                      <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] truncate">
                        {activeThread.status}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F1] dark:bg-[#0C0C0B] border border-[#E4E4E0] dark:border-[#242421]">
                    <span className="p-1.5 text-[#141413] dark:text-[#F5F4F0]">
                      <Phone className="w-3.5 h-3.5" />
                    </span>
                    <span className="p-1.5 text-[#141413] dark:text-[#F5F4F0]">
                      <Video className="w-3.5 h-3.5" />
                    </span>
                    <span className="p-1.5 text-[#6E6E68] dark:text-[#9A9A92]">
                      <Search className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>

                {/* Messages */}
                <div className="p-4 sm:p-5 space-y-4 flex-1">
                  <div className="flex items-end gap-2.5">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold shrink-0 ${activeThread.color}`}
                    >
                      {activeThread.initials}
                    </div>
                    <div className="max-w-[78%] rounded-2xl rounded-bl-sm bg-[#FFFFFF] dark:bg-[#181816] border border-[#E4E4E0] dark:border-[#282825] px-4 py-2.5 text-left">
                      <p className="text-[10.5px] font-mono text-[#9A9A92] mb-1">
                        {activeThread.incomingMeta}
                      </p>
                      <p className="text-xs sm:text-sm leading-relaxed">{activeThread.incoming}</p>
                    </div>
                  </div>

                  {/* Interactive Voice Note */}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setPlayingVoice((p) => !p)}
                      className={`rounded-2xl rounded-br-sm px-4 py-2.5 text-white transition-colors cursor-pointer ${activePreviewTheme.bubbleBg}`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                          {playingVoice ? (
                            <Pause className="w-3.5 h-3.5 fill-white" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                          )}
                        </span>
                        <div className="flex items-end gap-[3px] h-5">
                          {HERO_WAVE_BARS.map((h, i) => (
                            <span
                              key={i}
                              className={`w-[3px] rounded-full transition-colors ${
                                playingVoice
                                  ? i < 13
                                    ? 'bg-white'
                                    : 'bg-white/40'
                                  : i < 8
                                    ? 'bg-white'
                                    : 'bg-white/40'
                              }`}
                              style={{ height: `${Math.round((h / 100) * 18)}px` }}
                            />
                          ))}
                        </div>
                        <span className="font-mono text-[10.5px] tabular-nums text-white/90">
                          0:18
                        </span>
                      </div>
                    </button>
                  </div>

                  {/* Interactive Poll on Design thread */}
                  {activeThread.pollQuestion && activeThread.pollOptions && (
                    <div className="max-w-xs rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] p-3.5 text-left ml-9">
                      <p className="font-display text-xs font-semibold mb-2.5">
                        {activeThread.pollQuestion}
                      </p>
                      <div className="space-y-1.5">
                        {activeThread.pollOptions.map((opt) => {
                          const active = selectedVote === opt.id;
                          const votes = opt.baseVotes + (active ? 1 : 0);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSelectedVote(opt.id)}
                              className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl border text-[11px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'border-[#2563EB]/45 bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                                  : 'border-[#E4E4E0] dark:border-[#2C2C28] text-[#6E6E68] dark:text-[#D5D4CE]'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <span className="font-mono tabular-nums">{votes}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Detached Mock Composer Dock */}
                <div className="px-3 pb-3">
                  <div className="rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] px-3 py-2 flex items-center gap-2 shadow-[0_6px_18px_rgba(20,20,19,0.05)]">
                    <Sparkles className="w-4 h-4 text-[#9A9A92] shrink-0" />
                    <Mic className="w-4 h-4 text-[#9A9A92] shrink-0" />
                    <span className="flex-1 text-xs text-[#9A9A92] text-left truncate">
                      {t('landing.mockComposer')}
                    </span>
                    <span
                      className={`p-1.5 rounded-xl text-white shrink-0 ${activePreviewTheme.bubbleBg}`}
                    >
                      <Send className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </section>

        {/* Editorial Alternating Feature Rows */}
        <section id="features" className="bg-[#FFFFFF] dark:bg-[#111110] border-y border-[#E4E4E0] dark:border-[#242421] py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-6 rounded-3xl overflow-hidden border border-[#E4E4E0] dark:border-[#242421] bg-[#EFEFEC] dark:bg-[#181816] aspect-[16/10]">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_chatly_editorial_1797639880974.jpg"
                    alt="EChatly"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center paper-grid-bg">
                    <ChatlyLogo size="lg" />
                  </div>
                )}
              </div>
              <div className="lg:col-span-6 space-y-4">
                <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#60A5FA]">
                  {t('landing.feat1Kicker')}
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.025em] leading-tight">
                  {t('landing.feat1Title')}
                </h2>
                <p className="text-sm sm:text-base text-[#575652] dark:text-[#B4B3AC] leading-relaxed">
                  {t('landing.feat1Desc')}
                </p>
              </div>
            </div>

            <div
              id="privacy"
              className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center"
            >
              <div className="lg:col-span-6 order-2 lg:order-1 space-y-4">
                <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#60A5FA]">
                  {t('landing.feat2Kicker')}
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.025em] leading-tight">
                  {t('landing.feat2Title')}
                </h2>
                <p className="text-sm sm:text-base text-[#575652] dark:text-[#B4B3AC] leading-relaxed">
                  {t('landing.feat2Desc')}
                </p>
                <div className="pt-4 grid grid-cols-3 gap-6 border-t border-[#E4E4E0] dark:border-[#242421]">
                  <div>
                    <p className="font-display font-bold text-xl tabular-nums">OTP</p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">{t('landing.stat1Desc')}</p>
                  </div>
                  <div>
                    <p className="font-display font-bold text-xl">WebRTC</p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">{t('landing.stat2Desc')}</p>
                  </div>
                  <div>
                    <p className="font-display font-bold text-xl">Electron</p>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">{t('landing.stat3Desc')}</p>
                  </div>
                </div>
              </div>
              <div className="lg:col-span-6 order-1 lg:order-2 rounded-3xl overflow-hidden border border-[#E4E4E0] dark:border-[#242421] bg-[#EFEFEC] dark:bg-[#181816] aspect-[16/10]">
                {!syncImgFailed ? (
                  <img
                    src="/src/assets/images/feature_chatly_sync_1797305370015.jpg"
                    alt="EChatly"
                    referrerPolicy="no-referrer"
                    onError={() => setSyncImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center paper-grid-bg">
                    <ChatlyLogo size="lg" />
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Dark Obsidian Contrast Callout */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-16">
          <div className="rounded-[28px] bg-[#141413] dark:bg-[#181816] border border-[#282825] px-8 py-12 sm:px-14 sm:py-16 flex flex-col md:flex-row items-start md:items-center justify-between gap-8 text-[#F5F4F0]">
            <div className="max-w-xl">
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.025em] mb-3">
                {t('landing.ctaTitle')}
              </h2>
              <p className="text-sm sm:text-base text-[#B4B3AC]">
                {t('landing.ctaDesc')}
              </p>
            </div>
            <Link
              to="/register"
              className="inline-flex items-center gap-2 px-7 py-3.5 rounded-2xl bg-[#2563EB] hover:bg-[#3B82F6] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {t('landing.startChatting')}
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#DFDFDA] dark:border-[#242421] py-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <ChatlyLogo size="sm" />
            <span className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
              {t('landing.tagline')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-[#6E6E68] dark:text-[#9A9A92]">
            <button type="button" onClick={() => setInfoModal('about')} className="hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer">
              {t('landing.about')}
            </button>
            <button type="button" onClick={() => setInfoModal('privacy')} className="hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer">
              {t('landing.privacy')}
            </button>
            <button type="button" onClick={() => setInfoModal('terms')} className="hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer">
              {t('landing.terms')}
            </button>
            <button type="button" onClick={() => setInfoModal('contact')} className="hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer">
              {t('landing.contact')}
            </button>
          </div>
        </div>
      </footer>

      {infoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0C0B]/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="max-w-lg w-full rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-6 shadow-2xl animate-chatly-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F5F4F0]">
                {infoModal === 'about' && t('landing.aboutTitle')}
                {infoModal === 'privacy' && t('landing.privacyTitle')}
                {infoModal === 'terms' && t('landing.termsTitle')}
                {infoModal === 'contact' && t('landing.contactTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                aria-label={t('landing.closeModal')}
                className="p-1.5 rounded-lg text-[#6E6E68] hover:text-[#141413] dark:hover:text-[#F5F4F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm text-[#575652] dark:text-[#B4B3AC] leading-relaxed">
              {infoModal === 'about' && <p>{t('landing.aboutBody')}</p>}
              {infoModal === 'privacy' && <p>{t('landing.privacyBody')}</p>}
              {infoModal === 'terms' && <p>{t('landing.termsBody')}</p>}
              {infoModal === 'contact' && <p>{t('landing.contactBody')}</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
