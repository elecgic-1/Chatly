import { ShieldAlert, UserMinus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';

export function KickNoticeModal() {
  const { kickNotice, dismissKickNotice } = useAuth();
  const { language } = useLanguage();

  if (!kickNotice) return null;

  const isBan = kickNotice.kind === 'group_ban';
  const isAdminKick = kickNotice.kind === 'admin_kick';

  return (
    <div
      className="fixed inset-0 z-[210] flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="kick-notice-title"
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-[#FFFFFF] dark:bg-[#181816] shadow-2xl p-6 text-center space-y-4 animate-chatly-in">
        <div
          className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center ${
            isBan
              ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
              : 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
          }`}
        >
          {isAdminKick || isBan ? (
            <ShieldAlert className="w-6 h-6" />
          ) : (
            <UserMinus className="w-6 h-6" />
          )}
        </div>

        <div className="space-y-1.5">
          <h2
            id="kick-notice-title"
            className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]"
          >
            {kickNotice.title}
          </h2>
          <p className="text-sm text-[#575652] dark:text-[#B4B3AC] leading-relaxed whitespace-pre-wrap">
            {kickNotice.message}
          </p>
        </div>

        <button
          type="button"
          onClick={dismissKickNotice}
          autoFocus
          className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          {language === 'vi' ? 'Đã hiểu' : 'OK'}
        </button>
      </div>
    </div>
  );
}
