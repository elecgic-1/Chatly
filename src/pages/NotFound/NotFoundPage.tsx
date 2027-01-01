import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ChatlyLogo } from '../../components/common/ChatlyLogo';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { isDesktopAppClient } from '../../services/users/userService';

export default function NotFoundPage() {
  const { firebaseUser } = useAuth();
  const { t } = useLanguage();
  const isDesktop = isDesktopAppClient();

  return (
    <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#111110] chat-canvas-bg flex flex-col items-center justify-center px-6 text-center">
      <div className="mb-8">
        <ChatlyLogo size="md" />
      </div>
      <p className="font-mono text-xs font-semibold uppercase tracking-widest text-[#2563EB] dark:text-[#60A5FA] mb-2 tabular-nums">
        {t('notFound.code')}
      </p>
      <h1 className="font-display text-4xl font-semibold tracking-tight text-[#141413] dark:text-[#F5F4F0] mb-3">
        {t('notFound.title')}
      </h1>
      <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92] max-w-md mb-8">
        {t('notFound.desc')}
      </p>
      <Link
        to={firebaseUser ? '/chat' : isDesktop ? '/login' : '/'}
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
      >
        <ArrowLeft className="w-4 h-4" />
        {firebaseUser
          ? t('common.backToMessages')
          : isDesktop
            ? t('auth.signIn')
            : t('notFound.backHome')}
      </Link>
    </div>
  );
}
