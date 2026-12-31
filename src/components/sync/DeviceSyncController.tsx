import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Laptop,
  Smartphone,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  X,
  AlertCircle,
  Loader2,
  FolderLock,
  ArrowRight,
} from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';
import { useToast } from '../../contexts/ToastContext';
import {
  getCurrentSessionId,
  getDeviceLabel,
  subscribeDeviceSessions,
} from '../../services/users/userService';
import {
  approveAndStreamHistorySync,
  declineHistorySyncSignal,
  markSyncPromptDismissed,
  skipHistorySyncAndStartFresh,
  startHistorySyncRequest,
  subscribeSyncSignal,
  type DeviceSyncState,
  type SyncProgress,
  type SyncSessionHandle,
  type SyncSignalPayload,
} from '../../services/sync/deviceSyncService';
import type { Conversation, DeviceSessionRecord } from '../../types/chatly';

interface DeviceSyncControllerProps {
  uid: string;
  conversations: Conversation[];
  syncState: DeviceSyncState | null;
  forceOpenRequestModal?: boolean;
  onRequestModalClose?: () => void;
  onSyncStateUpdated: (next: DeviceSyncState) => void;
}

const IDLE_PROGRESS: SyncProgress = {
  phase: 'idle',
  percent: 0,
  messageCount: 0,
  mediaCount: 0,
  convCount: 0,
};

function isMobileLabel(label?: string): boolean {
  const lower = (label || '').toLowerCase();
  return lower.includes('android') || lower.includes('ios') || lower.includes('iphone') || lower.includes('ipad');
}

function DeviceIcon({ label, className = 'w-5 h-5' }: { label?: string; className?: string }) {
  return isMobileLabel(label) ? <Smartphone className={className} /> : <Laptop className={className} />;
}

function formatPlatformShort(label: string | undefined, isVi: boolean): string {
  if (isMobileLabel(label)) return isVi ? 'Điện thoại' : 'Mobile';
  return 'PC / Web';
}

export function DeviceSyncController({
  uid,
  conversations,
  syncState,
  forceOpenRequestModal = false,
  onRequestModalClose,
  onSyncStateUpdated,
}: DeviceSyncControllerProps) {
  const { language } = useLanguage();
  const { showToast } = useToast();
  const isVi = language === 'vi';
  const mySessionId = getCurrentSessionId();
  const myDeviceLabel = getDeviceLabel();

  // Active other sessions (PC & Mobile) so the user can see which devices can sync
  const [otherDevices, setOtherDevices] = useState<DeviceSessionRecord[]>([]);

  // Receiver (new/target device) state
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestProgress, setRequestProgress] = useState<SyncProgress>(IDLE_PROGRESS);
  const requestHandleRef = useRef<SyncSessionHandle | null>(null);

  // Sender (source device — can be PC OR Mobile!) state
  const [incomingSignal, setIncomingSignal] = useState<SyncSignalPayload | null>(null);
  const [senderProgress, setSenderProgress] = useState<SyncProgress>(IDLE_PROGRESS);
  const [handledRequestId, setHandledRequestId] = useState<string | null>(null);
  const senderCleanupRef = useRef<(() => void) | null>(null);

  // Open automatically once on brand-new device when pending_sync and not dismissed
  useEffect(() => {
    if (syncState?.status === 'pending_sync' && !syncState.dismissedPrompt) {
      setRequestOpen(true);
    }
  }, [syncState?.status, syncState?.dismissedPrompt]);

  useEffect(() => {
    if (forceOpenRequestModal) {
      setRequestOpen(true);
      if (requestProgress.phase === 'done' || requestProgress.phase === 'declined' || requestProgress.phase === 'cancelled' || requestProgress.phase === 'error') {
        setRequestProgress(IDLE_PROGRESS);
      }
    }
  }, [forceOpenRequestModal]);

  // Load other active PC/Mobile sessions while request modal is open
  useEffect(() => {
    if (!uid || !requestOpen) return;
    const unsub = subscribeDeviceSessions(uid, (sessions) => {
      const now = Date.now();
      const staleMs = 45 * 24 * 60 * 60 * 1000;
      const others = sessions
        .filter((s) => {
          if (!s?.sessionId || s.sessionId === mySessionId || s.revoked) return false;
          const lastMs = s.lastActiveAt?.toMillis?.() || 0;
          return !lastMs || now - lastMs <= staleMs;
        })
        .sort((a, b) => (b.lastActiveAt?.toMillis?.() || 0) - (a.lastActiveAt?.toMillis?.() || 0));
      setOtherDevices(others);
    });
    return () => {
      unsub();
    };
  }, [uid, requestOpen, mySessionId]);

  // Listen for incoming sync requests on ANY trusted/synced device (PC OR Mobile!)
  useEffect(() => {
    if (!uid) return;
    const unsub = subscribeSyncSignal(uid, (sig) => {
      if (!sig) {
        if (senderProgress.phase === 'idle') {
          setIncomingSignal(null);
        }
        return;
      }
      // Ignore our own outgoing request
      if (sig.targetSessionId === mySessionId) return;

      // If another device already answered/cancelled/declined the pending modal we're showing, close it cleanly
      if (
        incomingSignal &&
        sig.requestId === incomingSignal.requestId &&
        sig.status !== 'pending' &&
        sig.sourceSessionId !== mySessionId &&
        senderProgress.phase === 'idle'
      ) {
        setIncomingSignal(null);
        setHandledRequestId(sig.requestId);
        return;
      }

      // Only trusted/synced devices can fulfill history sync requests
      if (syncState?.status === 'pending_sync') return;
      if (sig.status === 'pending' && sig.requestId !== handledRequestId) {
        setIncomingSignal(sig);
        setSenderProgress(IDLE_PROGRESS);
      }
    });
    return () => {
      unsub();
    };
  }, [uid, mySessionId, syncState?.status, handledRequestId, incomingSignal, senderProgress.phase]);

  // Cleanup active handles on unmount
  useEffect(() => {
    return () => {
      requestHandleRef.current?.cancel();
      senderCleanupRef.current?.();
    };
  }, []);

  const handleCloseRequestModal = () => {
    if (requestProgress.phase === 'waiting_approval' || requestProgress.phase === 'creating_offer') {
      requestHandleRef.current?.cancel();
      requestHandleRef.current = null;
    }
    setRequestOpen(false);
    if (syncState?.status === 'pending_sync') {
      markSyncPromptDismissed(uid);
      onSyncStateUpdated({ ...syncState, dismissedPrompt: true });
    }
    onRequestModalClose?.();
  };

  const handleStartSyncRequest = async () => {
    requestHandleRef.current?.cancel();
    const handle = await startHistorySyncRequest({
      uid,
      onProgress: (p) => {
        setRequestProgress(p);
        if (p.phase === 'done') {
          showToast(
            isVi
              ? `Đã đồng bộ ${p.messageCount} tin nhắn và ${p.mediaCount} tệp media.`
              : `Synced ${p.messageCount} messages and ${p.mediaCount} media files.`,
            'success'
          );
          onSyncStateUpdated({
            status: 'synced',
            anchorMs: syncState?.anchorMs || 0,
            syncedAtMs: Date.now(),
            syncedFromLabel: p.sourceLabel || syncState?.syncedFromLabel,
            dismissedPrompt: true,
          });
        }
      },
    });
    requestHandleRef.current = handle;
  };

  const handleSkipSync = () => {
    requestHandleRef.current?.cancel();
    requestHandleRef.current = null;
    const next = skipHistorySyncAndStartFresh(uid);
    onSyncStateUpdated(next);
    setRequestOpen(false);
    setRequestProgress(IDLE_PROGRESS);
    onRequestModalClose?.();
  };

  const handleApproveIncoming = async () => {
    if (!incomingSignal) return;
    setHandledRequestId(incomingSignal.requestId);
    const cleanup = await approveAndStreamHistorySync({
      uid,
      signal: incomingSignal,
      conversations,
      onProgress: (p) => {
        setSenderProgress(p);
        if (p.phase === 'done') {
          showToast(
            isVi
              ? `Đã gửi ${p.messageCount} tin nhắn sang thiết bị mới.`
              : `Sent ${p.messageCount} messages to your new device.`,
            'success'
          );
          window.setTimeout(() => {
            setIncomingSignal(null);
            setSenderProgress(IDLE_PROGRESS);
          }, 1600);
        }
      },
    });
    senderCleanupRef.current = cleanup;
  };

  const handleDeclineIncoming = async () => {
    if (!incomingSignal) return;
    setHandledRequestId(incomingSignal.requestId);
    await declineHistorySyncSignal(uid, incomingSignal);
    setIncomingSignal(null);
    setSenderProgress(IDLE_PROGRESS);
  };

  const isBusyReceiving =
    requestProgress.phase === 'creating_offer' ||
    requestProgress.phase === 'waiting_approval' ||
    requestProgress.phase === 'connecting' ||
    requestProgress.phase === 'transferring';

  const isBusySending =
    senderProgress.phase === 'connecting' || senderProgress.phase === 'transferring';

  return (
    <>
      {/* 1. Request History Sync Modal (supports PC <-> Mobile, PC <-> PC, Mobile <-> Mobile) */}
      {requestOpen &&
        createPortal(
          <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-4">
            <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-white dark:bg-[#181816] shadow-2xl">
              <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 sm:pt-6 pb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#141413] dark:text-[#F5F4F0]">
                      {isVi ? 'Đồng bộ lịch sử giữa các thiết bị' : 'Sync history across devices'}
                    </h3>
                    <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92]">
                      {isVi
                        ? 'Hỗ trợ đầy đủ PC ↔ Mobile · PC ↔ PC · Mobile ↔ Mobile'
                        : 'Full 2-way: PC ↔ Mobile · PC ↔ PC · Mobile ↔ Mobile'}
                    </p>
                  </div>
                </div>
                {!isBusyReceiving && (
                  <button
                    type="button"
                    onClick={handleCloseRequestModal}
                    className="p-1.5 rounded-lg text-[#6E6E68] hover:bg-[#EFEFEC] dark:hover:bg-[#242421] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="px-5 sm:px-6 pb-5 sm:pb-6 space-y-4">
                {requestProgress.phase === 'idle' && (
                  <>
                    <p className="text-sm text-[#3A3A36] dark:text-[#D1D0C8] leading-relaxed">
                      {isVi
                        ? 'Không giới hạn như Zalo (chỉ từ điện thoại lên PC) — bạn có thể nhận lịch sử trực tiếp (P2P) từ bất kỳ PC hoặc điện thoại nào đã đăng nhập và nhấn Đồng ý.'
                        : 'Unlike one-way sync, you can pull chat history directly (P2P) from any signed-in PC or mobile device — just approve the prompt on the other device.'}
                    </p>

                    {otherDevices.length > 0 && (
                      <div className="rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#111110] p-3 space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6E6E68] dark:text-[#9A9A92]">
                          {isVi ? 'Thiết bị khác đang đăng nhập' : 'Other signed-in devices'}
                        </p>
                        <div className="space-y-1.5 max-h-32 overflow-y-auto">
                          {otherDevices.slice(0, 6).map((dev) => (
                            <div
                              key={dev.sessionId}
                              className="flex items-center justify-between gap-2 text-xs text-[#141413] dark:text-[#F5F4F0]"
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <DeviceIcon
                                  label={dev.deviceLabel}
                                  className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0"
                                />
                                <span className="truncate">{dev.deviceLabel}</span>
                              </span>
                              <span className="text-[10px] text-[#6E6E68] dark:text-[#9A9A92] shrink-0">
                                {formatPlatformShort(dev.deviceLabel, isVi)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex items-start gap-2.5 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#111110] p-3 text-xs text-[#575652] dark:text-[#B4B3AC]">
                      <FolderLock className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                      <span>
                        {isVi
                          ? 'Tin nhắn mới luôn đồng bộ tức thì giữa mọi máy. Riêng "Tài liệu của tôi" luôn xem được ngay mà không cần đồng bộ.'
                          : 'New messages sync instantaneously across every device. "My Document" is always accessible immediately without syncing.'}
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleStartSyncRequest()}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>{isVi ? 'Đồng bộ ngay' : 'Sync now'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleSkipSync}
                        className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] bg-[#F7F7F5] dark:bg-[#0C0C0B] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] text-sm font-medium text-[#141413] dark:text-[#F5F4F0] transition-colors cursor-pointer"
                      >
                        {isVi ? 'Chỉ xem tin mới' : 'Start fresh'}
                      </button>
                    </div>
                  </>
                )}

                {isBusyReceiving && (
                  <div className="space-y-4 py-2">
                    {requestProgress.pairCode && (
                      <div className="rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/6 px-4 py-3 text-center">
                        <p className="text-[11px] uppercase tracking-wider text-[#575652] dark:text-[#B4B3AC] mb-1">
                          {isVi ? 'Mã xác nhận trên thiết bị cũ' : 'Verification code'}
                        </p>
                        <p className="font-mono text-2xl font-bold tracking-[0.18em] text-[#2563EB] dark:text-[#60A5FA]">
                          {requestProgress.pairCode}
                        </p>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#141413] dark:text-[#F5F4F0]">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                          {requestProgress.phase === 'waiting_approval'
                            ? isVi
                              ? 'Đang chờ thiết bị cũ xác nhận…'
                              : 'Waiting for your old device to approve…'
                            : requestProgress.phase === 'transferring'
                              ? isVi
                                ? `Đang nhận lịch sử (${requestProgress.messageCount} tin · ${requestProgress.mediaCount} tệp)…`
                                : `Receiving history (${requestProgress.messageCount} msgs · ${requestProgress.mediaCount} files)…`
                              : isVi
                                ? 'Đang kết nối thiết bị cũ…'
                                : 'Connecting to your old device…'}
                        </span>
                        <span className="font-mono text-[#6E6E68] dark:text-[#9A9A92] tabular-nums">
                          {requestProgress.percent}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#EFEFEC] dark:bg-[#262622] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                          style={{ width: `${requestProgress.percent}%` }}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        requestHandleRef.current?.cancel();
                        requestHandleRef.current = null;
                      }}
                      className="w-full py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                    >
                      {isVi ? 'Hủy yêu cầu' : 'Cancel'}
                    </button>
                  </div>
                )}

                {requestProgress.phase === 'done' && (
                  <div className="space-y-4 py-2 text-center">
                    <div className="w-12 h-12 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                        {isVi ? 'Đồng bộ hoàn tất!' : 'Sync complete!'}
                      </p>
                      <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] mt-1">
                        {isVi
                          ? `Đã nhận ${requestProgress.messageCount} tin nhắn (${requestProgress.convCount} cuộc trò chuyện) và ${requestProgress.mediaCount} tệp media.`
                          : `Received ${requestProgress.messageCount} messages (${requestProgress.convCount} chats) and ${requestProgress.mediaCount} media files.`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleCloseRequestModal}
                      className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer"
                    >
                      {isVi ? 'Bắt đầu nhắn tin' : 'Start chatting'}
                    </button>
                  </div>
                )}

                {(requestProgress.phase === 'error' ||
                  requestProgress.phase === 'declined' ||
                  requestProgress.phase === 'cancelled') && (
                  <div className="space-y-4 py-2">
                    <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/25 bg-rose-500/8 p-3 text-xs text-rose-600 dark:text-rose-400">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {requestProgress.phase === 'declined'
                          ? isVi
                            ? 'Thiết bị cũ đã từ chối yêu cầu đồng bộ.'
                            : 'Your old device declined the sync request.'
                          : requestProgress.phase === 'cancelled'
                            ? isVi
                              ? 'Đã hủy yêu cầu đồng bộ.'
                              : 'Sync request cancelled.'
                            : requestProgress.error ||
                              (isVi ? 'Không thể kết nối tới thiết bị cũ.' : 'Could not connect to old device.')}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleStartSyncRequest()}
                        className="flex-1 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer"
                      >
                        {isVi ? 'Thử lại' : 'Try again'}
                      </button>
                      <button
                        type="button"
                        onClick={handleSkipSync}
                        className="px-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-sm font-medium text-[#141413] dark:text-[#F5F4F0] cursor-pointer"
                      >
                        {isVi ? 'Bỏ qua' : 'Skip'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 2. Source Device (PC OR Mobile) Approve Incoming Sync Request Modal */}
      {incomingSignal &&
        createPortal(
          <div className="fixed inset-0 z-[135] flex items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-4">
            <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#E4E4E0] dark:border-[#2C2C28] bg-white dark:bg-[#181816] shadow-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                  <DeviceIcon label={incomingSignal.targetLabel} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-semibold text-[#141413] dark:text-[#F5F4F0]">
                    {isVi ? 'Yêu cầu đồng bộ tin nhắn' : 'Message sync request'}
                  </h3>
                  <p className="text-xs text-[#6E6E68] dark:text-[#9A9A92] truncate">
                    {incomingSignal.targetLabel}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-center gap-2 rounded-xl border border-[#E4E4E0] dark:border-[#282825] bg-[#F7F7F5] dark:bg-[#111110] px-3 py-2 text-[11px] font-medium text-[#141413] dark:text-[#F5F4F0]">
                <span className="inline-flex items-center gap-1">
                  <DeviceIcon label={myDeviceLabel} className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{formatPlatformShort(myDeviceLabel, isVi)}</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#6E6E68]" />
                <span className="inline-flex items-center gap-1">
                  <DeviceIcon label={incomingSignal.targetLabel} className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{formatPlatformShort(incomingSignal.targetLabel, isVi)}</span>
                </span>
              </div>

              <div className="rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/6 px-4 py-2.5 text-center">
                <p className="text-[11px] text-[#575652] dark:text-[#B4B3AC]">
                  {isVi ? 'Kiểm tra mã xác nhận khớp với thiết bị nhận:' : 'Confirm this code matches the receiving device:'}
                </p>
                <p className="font-mono text-xl font-bold tracking-[0.18em] text-[#2563EB] dark:text-[#60A5FA] mt-0.5">
                  {incomingSignal.pairCode}
                </p>
              </div>

              {senderProgress.phase === 'idle' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleApproveIncoming()}
                    className="flex-1 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold cursor-pointer"
                  >
                    {isVi ? 'Đồng ý đồng bộ' : 'Approve & sync'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeclineIncoming()}
                    className="px-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-sm font-medium text-[#575652] dark:text-[#B4B3AC] hover:bg-[#EFEFEC] dark:hover:bg-[#232320] cursor-pointer"
                  >
                    {isVi ? 'Từ chối' : 'Decline'}
                  </button>
                </div>
              )}

              {isBusySending && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#141413] dark:text-[#F5F4F0]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                      {isVi
                        ? `Đang gửi (${senderProgress.messageCount} tin · ${senderProgress.mediaCount} tệp)…`
                        : `Sending (${senderProgress.messageCount} msgs · ${senderProgress.mediaCount} files)…`}
                    </span>
                    <span className="font-mono tabular-nums text-[#6E6E68]">
                      {senderProgress.percent}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#EFEFEC] dark:bg-[#262622] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                      style={{ width: `${senderProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {senderProgress.phase === 'done' && (
                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isVi ? 'Đã gửi lịch sử thành công!' : 'History sent!'}</span>
                </div>
              )}

              {senderProgress.phase === 'error' && (
                <div className="space-y-2">
                  <p className="text-xs text-rose-600 dark:text-rose-400">
                    {senderProgress.error || (isVi ? 'Lỗi khi gửi dữ liệu.' : 'Transfer failed.')}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setIncomingSignal(null);
                      setSenderProgress(IDLE_PROGRESS);
                    }}
                    className="w-full py-2 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-xs font-semibold cursor-pointer"
                  >
                    {isVi ? 'Đóng' : 'Close'}
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
