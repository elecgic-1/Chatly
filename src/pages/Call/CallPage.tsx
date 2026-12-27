import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CallModal } from '../../components/chat/CallModal';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { prefetchIceServers, subscribeCallSession } from '../../services/calls/webrtcService';
import { sendCallLogMessage } from '../../services/messages/messageService';
import type { CallSession, CallType } from '../../types/chatly';

function notifyCallWindowClosed() {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('chatly_call_sync');
      ch.postMessage({ type: 'call-window-closed' });
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

function closeStandaloneCallWindow(navigate: ReturnType<typeof useNavigate>) {
  notifyCallWindowClosed();
  if (window.chatlyDesktop?.closeCallWindow) {
    window.chatlyDesktop.closeCallWindow().catch(() => {
      window.close();
    });
    return;
  }
  if (window.opener) {
    window.close();
    return;
  }
  navigate('/chat', { replace: true });
}

export default function CallPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { profile, privateInfo } = useAuth();
  const { t } = useLanguage();

  const mode = searchParams.get('mode') === 'incoming' ? 'incoming' : 'outgoing';
  const callIdParam = searchParams.get('callId') || '';
  const autoAccept = searchParams.get('autoAccept') === '1';

  const outgoingTarget = useMemo(() => {
    if (mode !== 'outgoing') return null;
    const conversationId = searchParams.get('conversationId') || '';
    const calleeId = searchParams.get('calleeId') || '';
    if (!conversationId || !calleeId) return null;
    const calleeName = searchParams.get('calleeName') || t('chat.chatlyUser');
    const calleeAvatar = searchParams.get('calleeAvatar') || undefined;
    const callType: CallType = searchParams.get('callType') === 'video' ? 'video' : 'voice';
    const participantIds = (searchParams.get('participants') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      conversationId,
      calleeId,
      calleeName,
      calleeAvatar,
      participantIds: participantIds.length > 0 ? participantIds : [calleeId],
      callType,
    };
  }, [mode, searchParams, t]);

  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [loadingIncoming, setLoadingIncoming] = useState(mode === 'incoming');

  useEffect(() => {
    if (mode !== 'incoming') return;
    if (!callIdParam) {
      closeStandaloneCallWindow(navigate);
      return;
    }

    let resolved = false;
    const unsub = subscribeCallSession(callIdParam, (session) => {
      setLoadingIncoming(false);
      if (!session) {
        if (!resolved) {
          closeStandaloneCallWindow(navigate);
        }
        return;
      }
      if (
        !resolved &&
        (session.status === 'rejected' ||
          session.status === 'ended' ||
          session.status === 'missed')
      ) {
        closeStandaloneCallWindow(navigate);
        return;
      }
      if (!resolved) {
        resolved = true;
        setIncomingCall(session);
      }
    });

    return () => unsub();
  }, [mode, callIdParam, navigate]);

  useEffect(() => {
    const titleName =
      outgoingTarget?.calleeName || incomingCall?.callerName || 'EChatly';
    document.title = `${titleName} — ${t('call.windowTitle')}`;
  }, [outgoingTarget?.calleeName, incomingCall?.callerName, t]);

  const didApplyInitialPopupSizeRef = useRef(false);

  useEffect(() => {
    prefetchIceServers();
  }, []);

  useEffect(() => {
    if (didApplyInitialPopupSizeRef.current) return;
    if (window.opener && !window.chatlyDesktop?.openCallWindow) {
      didApplyInitialPopupSizeRef.current = true;
      const targetCallType =
        outgoingTarget?.callType ||
        incomingCall?.callType ||
        (searchParams.get('callType') === 'video' ? 'video' : 'voice');
      const w = targetCallType === 'video' ? 840 : 440;
      const h = targetCallType === 'video' ? 620 : 560;
      try {
        // Only size the popup once on initial open so subsequent updates never reset user resizing
        if (Math.abs(window.outerWidth - w) > 80 || Math.abs(window.outerHeight - h) > 80) {
          window.resizeTo(w, h);
        }
      } catch {
        // ignore browser resize restrictions
      }
    }
  }, [outgoingTarget?.callType, incomingCall?.callType, searchParams]);

  useEffect(() => {
    const handlePageHide = () => notifyCallWindowClosed();
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, []);

  useEffect(() => {
    if (mode === 'outgoing' && !outgoingTarget) {
      closeStandaloneCallWindow(navigate);
    }
  }, [mode, outgoingTarget, navigate]);

  if (!profile) return null;

  if (mode === 'incoming' && loadingIncoming && !incomingCall) {
    return (
      <div className="min-h-dvh h-dvh w-full bg-[#111110] text-[#F5F4F0] flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
        <p className="text-sm text-[#9A9A92]">{t('call.connecting')}</p>
      </div>
    );
  }

  if (!outgoingTarget && !incomingCall) {
    return null;
  }

  const soundEnabled = privateInfo?.settings?.soundEnabled !== false;

  return (
    <CallModal
      variant="window"
      autoAccept={autoAccept}
      currentUid={profile.uid}
      currentDisplayName={profile.displayName}
      currentAvatar={profile.avatar}
      incomingCall={incomingCall}
      outgoingTarget={outgoingTarget}
      soundEnabled={soundEnabled}
      onCallLog={(convId, summary) => {
        sendCallLogMessage({
          conversationId: convId,
          senderId: profile.uid,
          senderName: profile.displayName,
          summary,
        }).catch(() => {});
      }}
      onClose={() => closeStandaloneCallWindow(navigate)}
    />
  );
}
