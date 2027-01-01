import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, LogOut, Trash2, X } from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';

interface LogoutConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (options: { clearLocalData: boolean }) => Promise<void> | void;
}

export function LogoutConfirmModal({ open, onClose, onConfirm }: LogoutConfirmModalProps) {
  const { language } = useLanguage();
  const isVi = language === 'vi';
  const [clearLocalData, setClearLocalData] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setClearLocalData(false);
      setBusy(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm({ clearLocalData });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="logout-confirm-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#DFDFDA] dark:border-[#282825] bg-white dark:bg-[#181816] p-5 sm:p-6 shadow-2xl space-y-4 animate-chatly-in"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <LogOut className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="logout-confirm-title"
                className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]"
              >
                {isVi ? 'Đăng xuất khỏi EChatly?' : 'Log out of EChatly?'}
              </h3>
              <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1 leading-relaxed">
                {isVi
                  ? 'Bạn có chắc muốn đăng xuất khỏi tài khoản trên thiết bị này không?'
                  : 'Are you sure you want to sign out of your account on this device?'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={isVi ? 'Đóng' : 'Close'}
            className="p-1.5 rounded-lg text-[#6E6E68] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <label
          className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
            clearLocalData
              ? 'border-rose-500/45 bg-rose-500/6 dark:bg-rose-500/10'
              : 'border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#111110] hover:border-[#D2D2CA] dark:hover:border-[#3A3A35]'
          }`}
        >
          <input
            type="checkbox"
            checked={clearLocalData}
            disabled={busy}
            onChange={(e) => setClearLocalData(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-[#C8C8C0] text-rose-600 accent-rose-600 cursor-pointer shrink-0"
          />
          <div className="min-w-0 space-y-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#141413] dark:text-[#F5F4F0]">
              <Trash2
                className={`w-3.5 h-3.5 shrink-0 ${
                  clearLocalData ? 'text-rose-600 dark:text-rose-400' : 'text-[#6E6E68] dark:text-[#9A9A92]'
                }`}
              />
              <span>
                {isVi
                  ? 'Xoá tất cả dữ liệu trên thiết bị này'
                  : 'Delete all data on this device'}
              </span>
            </span>
            <p className="text-[11px] leading-relaxed text-[#6E6E68] dark:text-[#9A9A92]">
              {isVi
                ? 'Xoá toàn bộ tin nhắn, ảnh/video/file đã lưu trên máy và gỡ thiết bị khỏi danh sách đã đăng nhập. Lần tới đăng nhập lại sẽ cần đồng bộ lại dữ liệu từ thiết bị khác. Riêng "Tài liệu của tôi" vẫn giữ trên cloud.'
                : 'Deletes all locally stored messages, media/files, and removes this device from your signed-in list. Next sign-in will require syncing data again from another device. "My Document" stays safe on cloud.'}
            </p>
          </div>
        </label>

        {!clearLocalData && (
          <p className="text-[11px] text-[#6E6E68] dark:text-[#9A9A92] px-0.5">
            {isVi
              ? 'Nếu không chọn, dữ liệu trò chuyện đã lưu trên máy sẽ được giữ lại để mở ngay khi bạn đăng nhập lại.'
              : 'If unchecked, locally saved chat history and media stay on this device for your next sign-in.'}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-white dark:bg-transparent text-xs font-semibold text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] transition-colors cursor-pointer disabled:opacity-50"
          >
            {isVi ? 'Huỷ' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : clearLocalData ? (
              <Trash2 className="w-3.5 h-3.5" />
            ) : (
              <LogOut className="w-3.5 h-3.5" />
            )}
            <span>
              {clearLocalData
                ? isVi
                  ? 'Xoá dữ liệu & Đăng xuất'
                  : 'Delete & Log out'
                : isVi
                  ? 'Đăng xuất'
                  : 'Log out'}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
