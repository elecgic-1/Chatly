import { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  RefreshCw,
  Volume2,
  Minimize2,
  Maximize2,
  GripHorizontal,
  ExternalLink,
  MonitorUp,
  MonitorOff,
} from 'lucide-react';
import { Avatar } from '../common/Avatar';
import {
  answerIncomingCall,
  fetchIceServers,
  prefetchIceServers,
  sendCallAnswer,
  sendCallOffer,
  startOutgoingCall,
  subscribeCallSession,
  subscribeRemoteIceCandidates,
  updateCallStatus,
} from '../../services/calls/webrtcService';
import type { CallSession, CallType } from '../../types/chatly';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { startCallRingtoneLoop } from '../../utils/validation';
import { encodeCallLog } from '../../utils/callLog';
import {
  ScreenSharePickerModal,
  type DesktopScreenSource,
} from './ScreenSharePickerModal';

interface OutgoingCallTarget {
  conversationId: string;
  calleeId: string;
  calleeName: string;
  calleeAvatar?: string;
  participantIds: string[];
  callType: CallType;
}

interface CallModalProps {
  currentUid: string;
  currentDisplayName: string;
  currentAvatar?: string;
  incomingCall: CallSession | null;
  outgoingTarget: OutgoingCallTarget | null;
  soundEnabled?: boolean;
  variant?: 'modal' | 'window';
  autoAccept?: boolean;
  onHandOffToWindow?: (autoAccept: boolean) => boolean;
  onCallLog?: (conversationId: string, summary: string) => void;
  onClose: () => void;
}

type CallPhase = 'ringing' | 'connecting' | 'connected' | 'reconnecting' | 'failed';

const HARDWARE_FALLBACK_ERRORS = new Set([
  'NotFoundError',
  'DevicesNotFoundError',
  'NotReadableError',
  'TrackStartError',
  'OverconstrainedError',
  'AbortError',
]);

export function CallModal({
  currentUid,
  currentDisplayName,
  currentAvatar,
  incomingCall,
  outgoingTarget,
  soundEnabled = true,
  variant = 'modal',
  autoAccept = false,
  onHandOffToWindow,
  onCallLog,
  onClose,
}: CallModalProps) {
  const { showToast } = useToast();
  const { t } = useLanguage();
  const [activeCallId, setActiveCallId] = useState<string | null>(incomingCall?.id || null);
  const [callState, setCallState] = useState<CallSession | null>(incomingCall);
  const [acceptedLocally, setAcceptedLocally] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [callPhase, setCallPhase] = useState<CallPhase>('ringing');
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [durationSec, setDurationSec] = useState(0);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [screenPickerOpen, setScreenPickerOpen] = useState(false);
  const [screenSources, setScreenSources] = useState<DesktopScreenSource[]>([]);
  const [loadingScreenSources, setLoadingScreenSources] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [floating, setFloating] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraTrackBackupRef = useRef<MediaStreamTrack | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastAppliedOfferSdpRef = useRef<string>(incomingCall?.offer?.sdp || '');
  const lastAppliedAnswerSdpRef = useRef<string>('');
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const activeCallIdRef = useRef<string | null>(incomingCall?.id || null);
  const loggedRef = useRef(false);
  const closedRef = useRef(false);
  const durationRef = useRef(0);

  const activeCallType: CallType = outgoingTarget?.callType || incomingCall?.callType || 'voice';
  const partnerName =
    outgoingTarget?.calleeName || incomingCall?.callerName || t('chat.chatlyUser');
  const partnerAvatar = outgoingTarget?.calleeAvatar || incomingCall?.callerAvatar;

  const isIncomingRinging =
    Boolean(incomingCall) &&
    !outgoingTarget &&
    !acceptedLocally &&
    callState?.status !== 'accepted';

  const connected = callPhase === 'connected';
  const isOutgoingRinging =
    Boolean(outgoingTarget) &&
    !incomingCall &&
    callPhase === 'ringing' &&
    callState?.status !== 'accepted' &&
    !connected;

  const formatDuration = (secs: number) =>
    `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;

  useEffect(() => {
    durationRef.current = durationSec;
  }, [durationSec]);

  useEffect(() => {
    if (isIncomingRinging || outgoingTarget) {
      prefetchIceServers();
    }
  }, [isIncomingRinging, outgoingTarget]);

  useEffect(() => {
    if (!soundEnabled) return;
    if (isIncomingRinging) {
      return startCallRingtoneLoop('incoming');
    }
    if (isOutgoingRinging) {
      return startCallRingtoneLoop('outgoing');
    }
  }, [isIncomingRinging, isOutgoingRinging, soundEnabled]);

  const syncMediaElements = () => {
    if (localVideoRef.current && localStreamRef.current) {
      if (localVideoRef.current.srcObject !== localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current && remoteStreamRef.current) {
      if (remoteAudioRef.current.srcObject !== remoteStreamRef.current) {
        remoteAudioRef.current.srcObject = remoteStreamRef.current;
      }
      remoteAudioRef.current
        .play()
        .then(() => setAudioBlocked(false))
        .catch((err: unknown) => {
          const name = (err as { name?: string })?.name;
          if (name === 'NotAllowedError') {
            setAudioBlocked(true);
          }
        });
    }
  };

  useEffect(() => {
    syncMediaElements();
  }, [isIncomingRinging, connected, activeCallId, activeCallType, hasRemoteVideo, isScreenSharing, floating]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('chatly:screen-share-change', { detail: { active: isScreenSharing } })
    );
    return () => {
      if (isScreenSharing) {
        window.dispatchEvent(
          new CustomEvent('chatly:screen-share-change', { detail: { active: false } })
        );
      }
    };
  }, [isScreenSharing]);

  useEffect(() => {
    if (variant !== 'modal' || !window.chatlyDesktop?.setAlwaysOnTop) return;
    if (floating) {
      window.chatlyDesktop.setAlwaysOnTop(true).catch(() => {});
    }
    return () => {
      if (floating) {
        window.chatlyDesktop?.setAlwaysOnTop?.(false).catch(() => {});
      }
    };
  }, [variant, floating]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragStartRef.current) return;
      const dx = e.clientX - dragStartRef.current.pointerX;
      const dy = e.clientY - dragStartRef.current.pointerY;
      setDragOffset({
        x: Math.min(20, Math.max(-(window.innerWidth - 340), dragStartRef.current.originX + dx)),
        y: Math.min(20, Math.max(-(window.innerHeight - 240), dragStartRef.current.originY + dy)),
      });
    };
    const onPointerUp = () => {
      dragStartRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const cleanupMedia = () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    if (cameraTrackBackupRef.current) {
      cameraTrackBackupRef.current.stop();
      cameraTrackBackupRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    lastAppliedOfferSdpRef.current = '';
    lastAppliedAnswerSdpRef.current = '';
    pendingIceRef.current = [];
    setIsScreenSharing(false);
    setHasRemoteVideo(false);
  };

  const safeClose = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    cleanupMedia();
    onClose();
  };

  const postCallLogOnce = (conversationId: string | undefined, summary: string) => {
    if (loggedRef.current || !conversationId) return;
    loggedRef.current = true;
    onCallLog?.(conversationId, summary);
  };

  const acquireMediaStream = async (callType: CallType): Promise<MediaStream | null> => {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error(t('call.httpsRequired'));
    }

    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    const videoConstraints: MediaTrackConstraints = {
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    };

    if (callType === 'video') {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          throw new Error(t('call.permDenied'));
        }
        if (HARDWARE_FALLBACK_ERRORS.has(name)) {
          try {
            const audioOnly = await navigator.mediaDevices.getUserMedia({
              audio: audioConstraints,
              video: false,
            });
            setCameraOff(true);
            const camReason =
              name === 'NotReadableError' || name === 'TrackStartError'
                ? t('call.camBusy')
                : name === 'NotFoundError' || name === 'DevicesNotFoundError'
                  ? t('call.noWebcam')
                  : t('call.camFallback');
            showToast(t('call.camUnavailable'), 'info', camReason);
            return audioOnly;
          } catch (audioErr) {
            const audioErrName = (audioErr as { name?: string })?.name || '';
            if (audioErrName === 'NotAllowedError' || audioErrName === 'PermissionDeniedError') {
              throw new Error(t('call.micPermDenied'));
            }
            try {
              const videoOnly = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: videoConstraints,
              });
              setMuted(true);
              showToast(t('call.micUnavailable'), 'info', t('call.camOnly'));
              return videoOnly;
            } catch {
              setMuted(true);
              setCameraOff(true);
              showToast(t('call.listenOnlyTitle'), 'info', t('call.listenOnlyBoth'));
              return null;
            }
          }
        }
        throw err;
      }
    }

    try {
      return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
    } catch (err) {
      const name = (err as { name?: string })?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error(t('call.micPermDenied'));
      }
      if (HARDWARE_FALLBACK_ERRORS.has(name)) {
        setMuted(true);
        showToast(t('call.listenOnlyTitle'), 'info', t('call.listenOnlyMic'));
        return null;
      }
      throw err;
    }
  };

  const createPeerConnection = async (callType: CallType, isCaller: boolean) => {
    // Acquire media and fetch/read cached ICE servers in parallel to cut setup latency
    const [stream, iceServers] = await Promise.all([
      acquireMediaStream(callType),
      fetchIceServers(),
    ]);
    if (closedRef.current) {
      stream?.getTracks().forEach((t) => t.stop());
      throw new Error('Call cancelled.');
    }

    const pc = new RTCPeerConnection({
      iceServers,
      iceCandidatePoolSize: 10,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    pcRef.current = pc;

    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;

    const refreshRemoteVideo = () => {
      const videoTracks = remoteStream.getVideoTracks();
      const active = videoTracks.some((t) => t.readyState === 'live' && !t.muted);
      setHasRemoteVideo(active);
    };

    pc.ontrack = (event) => {
      const incomingTracks =
        event.streams && event.streams.length > 0
          ? event.streams.flatMap((s) => s.getTracks())
          : [event.track];

      incomingTracks.forEach((track) => {
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
        if (track.kind === 'video') {
          track.onmute = refreshRemoteVideo;
          track.onunmute = () => {
            refreshRemoteVideo();
            syncMediaElements();
          };
          track.onended = refreshRemoteVideo;
          setHasRemoteVideo(!track.muted);
        }
      });

      syncMediaElements();
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        setCallPhase('connected');
      } else if (state === 'connecting') {
        setCallPhase((prev) => (prev === 'connected' ? 'connected' : 'connecting'));
      } else if (state === 'disconnected') {
        setCallPhase('reconnecting');
      } else if (state === 'failed') {
        setCallPhase('failed');
        showToast(t('call.connFailedTitle'), 'error', t('call.connFailedDesc'));
      }
    };

    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      if (iceState === 'connected' || iceState === 'completed') {
        setCallPhase('connected');
      } else if (iceState === 'checking') {
        setCallPhase((prev) => (prev === 'connected' ? 'connected' : 'connecting'));
      } else if (iceState === 'disconnected') {
        setCallPhase((prev) => (prev === 'connected' ? 'reconnecting' : prev));
      } else if (iceState === 'failed') {
        setCallPhase('failed');
      }
    };

    localStreamRef.current = stream;
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    }

    // Guarantee SDP m-lines exist when caller lacks mic/camera so partner can still send media
    if (isCaller) {
      const hasAudio = Boolean(stream?.getAudioTracks().length);
      const hasVideo = Boolean(stream?.getVideoTracks().length);
      if (!hasAudio) {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }
      if (callType === 'video' && !hasVideo) {
        pc.addTransceiver('video', { direction: 'recvonly' });
      }
    }

    syncMediaElements();
    return pc;
  };

  // Start outgoing call automatically
  useEffect(() => {
    if (!outgoingTarget) return;
    let effectCancelled = false;

    (async () => {
      try {
        const pc = await createPeerConnection(outgoingTarget.callType, true);
        if (effectCancelled || closedRef.current) {
          pc.close();
          return;
        }
        const callId = await startOutgoingCall({
          conversationId: outgoingTarget.conversationId,
          callerId: currentUid,
          callerName: currentDisplayName,
          callerAvatar: currentAvatar,
          calleeId: outgoingTarget.calleeId,
          participantIds: outgoingTarget.participantIds,
          callType: outgoingTarget.callType,
          pc,
          onCallIdReady: (readyId) => {
            if (!effectCancelled && !closedRef.current) {
              activeCallIdRef.current = readyId;
              setActiveCallId(readyId);
            }
          },
        });
        if (effectCancelled || closedRef.current) {
          await updateCallStatus(callId, 'ended');
          return;
        }
        activeCallIdRef.current = callId;
        setActiveCallId(callId);
      } catch (err: unknown) {
        if (!effectCancelled && (err as Error)?.message !== 'Call cancelled.') {
          showToast(
            t('call.startFailed'),
            'error',
            (err as Error).message || t('call.allowPerms')
          );
        }
        if (!effectCancelled) {
          safeClose();
        }
      }
    })();

    return () => {
      effectCancelled = true;
    };
  }, [outgoingTarget]);

  // 45-second unanswered ring timeout for outgoing calls
  useEffect(() => {
    if (!outgoingTarget || !activeCallId || callState?.status === 'accepted' || connected) {
      return;
    }
    const timer = window.setTimeout(async () => {
      if (closedRef.current) return;
      await updateCallStatus(activeCallId, 'missed');
      postCallLogOnce(
        outgoingTarget.conversationId,
        encodeCallLog({
          v: 1,
          callType: outgoingTarget.callType,
          status: 'missed',
          callerId: currentUid,
          calleeId: outgoingTarget.calleeId,
          durationSec: 0,
        })
      );
      showToast(t('call.noAnswer'), 'info', t('call.didNotAnswer', { name: outgoingTarget.calleeName }));
      safeClose();
    }, 45_000);
    return () => window.clearTimeout(timer);
  }, [outgoingTarget, activeCallId, callState?.status, connected]);

  // Listen to call signaling updates & ICE candidates
  useEffect(() => {
    const id = activeCallId || incomingCall?.id;
    if (!id) return;

    const unsubCall = subscribeCallSession(id, async (session) => {
      setCallState(session);
      if (!session) return;

      if (
        session.status === 'rejected' ||
        session.status === 'ended' ||
        session.status === 'missed'
      ) {
        safeClose();
        return;
      }

      if (
        session.status === 'accepted' &&
        session.answer?.sdp &&
        pcRef.current &&
        session.answer.sdp !== lastAppliedAnswerSdpRef.current &&
        session.answer.sdp !== pcRef.current.localDescription?.sdp &&
        pcRef.current.signalingState === 'have-local-offer'
      ) {
        lastAppliedAnswerSdpRef.current = session.answer.sdp;
        setCallPhase((prev) => (prev === 'connected' ? 'connected' : 'connecting'));
        try {
          const pc = pcRef.current;
          if (!pc) return;
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: session.answer.type as RTCSdpType,
              sdp: session.answer.sdp,
            })
          );
          if (pcRef.current !== pc || closedRef.current) return;
          const queued = pendingIceRef.current.splice(0, pendingIceRef.current.length);
          if (queued.length > 0) {
            await Promise.allSettled(
              queued.map((c) => pc.addIceCandidate(new RTCIceCandidate(c)))
            );
          }
          syncMediaElements();
        } catch {
          setCallPhase('failed');
        }
        return;
      }

      // Handle mid-call renegotiation offers (e.g. screen sharing added on a voice call)
      if (
        session.status === 'accepted' &&
        session.offer?.sdp &&
        pcRef.current &&
        session.offer.sdp !== lastAppliedOfferSdpRef.current &&
        session.offer.sdp !== pcRef.current.localDescription?.sdp
      ) {
        const pc = pcRef.current;
        if (pc.signalingState === 'have-local-offer') {
          const isPolite = currentUid === session.calleeId;
          if (!isPolite) return;
          await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        if (pc.signalingState !== 'stable') return;

        lastAppliedOfferSdpRef.current = session.offer.sdp;
        try {
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: session.offer.type as RTCSdpType,
              sdp: session.offer.sdp,
            })
          );
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          lastAppliedAnswerSdpRef.current = answer.sdp || '';
          await sendCallAnswer(id, answer);
          syncMediaElements();
        } catch {
          // Ignore transient renegotiation failure
        }
      }
    });

    const unsubIce = subscribeRemoteIceCandidates(id, currentUid, async (candidate) => {
      if (pcRef.current && pcRef.current.remoteDescription) {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        pendingIceRef.current.push(candidate);
      }
    });

    return () => {
      unsubCall();
      unsubIce();
    };
  }, [activeCallId, incomingCall?.id, currentUid]);

  // Call duration timer (starts once peer connection connects)
  useEffect(() => {
    if (!connected) return;
    const timer = window.setInterval(() => {
      setDurationSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [connected]);

  useEffect(() => {
    return () => {
      closedRef.current = true;
      cleanupMedia();
    };
  }, []);

  const autoAcceptedRef = useRef(false);
  const hangupOnWindowCloseRef = useRef<() => void>(() => {});
  hangupOnWindowCloseRef.current = () => {
    if (closedRef.current) return;
    if (isIncomingRinging) {
      void handleReject();
    } else {
      void handleEnd();
    }
  };

  useEffect(() => {
    if (variant !== 'window') return;
    const offHangup = window.chatlyDesktop?.onCallHangupRequested?.(() => {
      hangupOnWindowCloseRef.current();
    });
    const onPageHide = () => {
      hangupOnWindowCloseRef.current();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      offHangup?.();
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [variant]);

  useEffect(() => {
    if (
      autoAccept &&
      !autoAcceptedRef.current &&
      isIncomingRinging &&
      incomingCall &&
      !accepting
    ) {
      autoAcceptedRef.current = true;
      void handleAccept();
    }
  });

  if (!outgoingTarget && !incomingCall) return null;

  const handleAccept = async () => {
    if (!incomingCall || accepting) return;
    if (variant === 'modal' && onHandOffToWindow?.(true)) {
      closedRef.current = true;
      cleanupMedia();
      return;
    }
    setAccepting(true);
    setAcceptedLocally(true);
    setCallPhase('connecting');

    try {
      const pc = await createPeerConnection(incomingCall.callType, false);
      if (closedRef.current) {
        pc.close();
        return;
      }
      activeCallIdRef.current = incomingCall.id;
      setActiveCallId(incomingCall.id);
      lastAppliedOfferSdpRef.current = incomingCall.offer?.sdp || '';
      await answerIncomingCall({
        call: incomingCall,
        currentUid,
        pc,
      });
      lastAppliedAnswerSdpRef.current = pc.localDescription?.sdp || '';
      const queued = pendingIceRef.current.splice(0, pendingIceRef.current.length);
      if (queued.length > 0) {
        await Promise.allSettled(queued.map((c) => pc.addIceCandidate(new RTCIceCandidate(c))));
      }
      syncMediaElements();
    } catch (err: unknown) {
      if ((err as Error)?.message !== 'Call cancelled.') {
        showToast(
          t('call.errorTitle'),
          'error',
          (err as Error).message || t('call.unableAccess')
        );
      }
      await updateCallStatus(incomingCall.id, 'ended');
      safeClose();
    } finally {
      setAccepting(false);
    }
  };

  const handleReject = async () => {
    if (incomingCall) {
      await updateCallStatus(incomingCall.id, 'rejected');
      postCallLogOnce(
        incomingCall.conversationId,
        encodeCallLog({
          v: 1,
          callType: incomingCall.callType,
          status: 'rejected',
          callerId: incomingCall.callerId,
          calleeId: incomingCall.calleeId,
          durationSec: 0,
        })
      );
    }
    safeClose();
  };

  const handleEnd = async () => {
    const id = activeCallIdRef.current || activeCallId || incomingCall?.id;
    const convId = outgoingTarget?.conversationId || incomingCall?.conversationId;
    if (id) {
      await updateCallStatus(id, 'ended');
    }
    const callerId = outgoingTarget ? currentUid : incomingCall?.callerId || currentUid;
    const calleeId = outgoingTarget
      ? outgoingTarget.calleeId
      : incomingCall?.calleeId || currentUid;
    const wasAnswered =
      durationRef.current > 0 || callState?.status === 'accepted' || acceptedLocally;
    const status = wasAnswered
      ? 'completed'
      : outgoingTarget
        ? 'cancelled'
        : 'rejected';
    postCallLogOnce(
      convId,
      encodeCallLog({
        v: 1,
        callType: activeCallType,
        status,
        callerId,
        calleeId,
        durationSec: durationRef.current > 0 ? Math.round(durationRef.current) : 0,
      })
    );
    safeClose();
  };

  const toggleMute = () => {
    const stream = localStreamRef.current;
    if (!stream || stream.getAudioTracks().length === 0) {
      showToast(t('call.noMicTitle'), 'info', t('call.noMicDesc'));
      return;
    }
    const nextMuted = !muted;
    stream.getAudioTracks().forEach((tr) => {
      tr.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  };

  const toggleCamera = async () => {
    const stream = localStreamRef.current;
    const videoTracks = stream ? stream.getVideoTracks() : [];

    if (videoTracks.length === 0) {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        showToast(t('call.camUnavailable'), 'error', t('call.camUnsupported'));
        return;
      }
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        const newTrack = camStream.getVideoTracks()[0];
        if (!newTrack) {
          showToast(t('call.noCameraTitle'), 'info', t('call.camNoTrack'));
          return;
        }
        const targetStream = stream || new MediaStream();
        targetStream.addTrack(newTrack);
        localStreamRef.current = targetStream;

        const pc = pcRef.current;
        if (pc) {
          const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (videoSender) {
            await videoSender.replaceTrack(newTrack);
          } else {
            const videoTransceiver = pc
              .getTransceivers()
              .find((tr) => tr.receiver.track?.kind === 'video');
            if (videoTransceiver) {
              await videoTransceiver.sender.replaceTrack(newTrack);
              videoTransceiver.direction = 'sendrecv';
            } else {
              pc.addTrack(newTrack, targetStream);
            }
          }
        }
        setCameraOff(false);
        syncMediaElements();
      } catch (err: unknown) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          showToast(t('call.camBlockedTitle'), 'error', t('call.camBlockedWin'));
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          showToast(t('call.camInUseTitle'), 'error', t('call.camInUseWin'));
        } else {
          showToast(t('call.noCameraTitle'), 'info', t('call.camCheckWin'));
        }
      }
      return;
    }

    const nextOff = !cameraOff;
    videoTracks.forEach((tr) => {
      tr.enabled = !nextOff;
    });
    setCameraOff(nextOff);
  };

  const switchCamera = async () => {
    if (!pcRef.current || activeCallType !== 'video' || isScreenSharing) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
      });
      const newTrack = newStream.getVideoTracks()[0];
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && newTrack) {
        await sender.replaceTrack(newTrack);
      }
      localStreamRef.current?.getVideoTracks().forEach((tr) => {
        tr.stop();
        localStreamRef.current?.removeTrack(tr);
      });
      if (localStreamRef.current && newTrack) {
        localStreamRef.current.addTrack(newTrack);
      }
      setFacingMode(nextFacing);
      syncMediaElements();
    } catch {
      showToast(t('call.switchUnavailable'), 'info', t('call.onlyOneCam'));
    }
  };

  const stopScreenShare = async () => {
    const screenStream = screenStreamRef.current;
    const screenTracks = screenStream ? screenStream.getTracks() : [];
    screenTracks.forEach((tr) => {
      tr.onended = null;
      tr.stop();
      localStreamRef.current?.removeTrack(tr);
    });
    screenStreamRef.current = null;
    setIsScreenSharing(false);

    const pc = pcRef.current;
    if (!pc) return;

    const screenSender =
      pc.getSenders().find((s) => s.track && screenTracks.includes(s.track)) ||
      pc.getSenders().find((s) => s.track?.kind === 'video');

    const backupCam = cameraTrackBackupRef.current;
    if (backupCam && backupCam.readyState === 'live') {
      const targetStream = localStreamRef.current || new MediaStream();
      if (!targetStream.getTracks().some((tr) => tr.id === backupCam.id)) {
        targetStream.addTrack(backupCam);
      }
      localStreamRef.current = targetStream;
      if (screenSender) {
        await screenSender.replaceTrack(backupCam).catch(() => {});
      }
      cameraTrackBackupRef.current = null;
    } else if (screenSender) {
      await screenSender.replaceTrack(null).catch(() => {});
    }
    syncMediaElements();
  };

  const startDisplayMediaCapture = async () => {
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      showToast(t('call.screenShareUnsupported'), 'error');
      return;
    }
    const pc = pcRef.current;
    if (!pc) return;

    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) {
        screenStream.getTracks().forEach((tr) => tr.stop());
        return;
      }

      screenStreamRef.current = screenStream;
      screenTrack.onended = () => {
        void stopScreenShare();
      };

      const targetStream = localStreamRef.current || new MediaStream();
      const existingVideoTracks = targetStream.getVideoTracks();
      if (existingVideoTracks.length > 0) {
        cameraTrackBackupRef.current = existingVideoTracks[0];
        existingVideoTracks.forEach((tr) => targetStream.removeTrack(tr));
      }
      targetStream.addTrack(screenTrack);
      localStreamRef.current = targetStream;

      const existingVideoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      const existingVideoTransceiver = pc
        .getTransceivers()
        .find((tr) => tr.receiver.track?.kind === 'video');

      let needsRenegotiate = false;
      if (existingVideoSender) {
        await existingVideoSender.replaceTrack(screenTrack);
      } else if (existingVideoTransceiver) {
        await existingVideoTransceiver.sender.replaceTrack(screenTrack);
        if (existingVideoTransceiver.direction !== 'sendrecv') {
          existingVideoTransceiver.direction = 'sendrecv';
          needsRenegotiate = true;
        }
      } else {
        pc.addTrack(screenTrack, targetStream);
        needsRenegotiate = true;
      }

      if (needsRenegotiate && activeCallIdRef.current) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        lastAppliedOfferSdpRef.current = offer.sdp || '';
        await sendCallOffer(activeCallIdRef.current, offer);
      }

      setIsScreenSharing(true);
      syncMediaElements();
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name || '';
      const rawMsg = ((err as Error)?.message || '').toLowerCase();
      if (name === 'AbortError') {
        return;
      }
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      if (name === 'NotAllowedError') {
        if (rawMsg.includes('permissions policy') || rawMsg.includes('disallowed') || inIframe) {
          showToast(t('call.screenShareFailed'), 'error', t('call.screenShareIframeBlocked'));
        }
        return;
      }
      if (name === 'NotSupportedError' || rawMsg.includes('not supported')) {
        const hint = window.chatlyDesktop
          ? t('call.screenShareDesktopUpdate')
          : inIframe
            ? t('call.screenShareIframeBlocked')
            : t('call.screenShareUnsupported');
        showToast(t('call.screenShareFailed'), 'error', hint);
        return;
      }
      showToast(t('call.screenShareFailed'), 'error', (err as Error)?.message || undefined);
    }
  };

  const loadScreenSources = async () => {
    if (!window.chatlyDesktop?.getScreenSources) return;
    setLoadingScreenSources(true);
    try {
      const list = await window.chatlyDesktop.getScreenSources();
      setScreenSources(Array.isArray(list) ? list : []);
    } catch {
      setScreenSources([]);
    } finally {
      setLoadingScreenSources(false);
    }
  };

  const handleSelectScreenSource = async (sourceId: string) => {
    setScreenPickerOpen(false);
    try {
      await window.chatlyDesktop?.selectScreenSource?.(sourceId);
    } catch {
      // fall through
    }
    await startDisplayMediaCapture();
  };

  const toggleScreenShare = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.chatlyDesktop?.getScreenSources &&
      window.chatlyDesktop?.selectScreenSource
    ) {
      setScreenPickerOpen(true);
      await loadScreenSources();
      return;
    }
    await startDisplayMediaCapture();
  };

  const formattedTimer = formatDuration(durationSec);
  const statusSubtitle = isIncomingRinging
    ? activeCallType === 'video'
      ? t('call.incomingVideo')
      : t('call.incomingVoice')
    : callPhase === 'connected'
      ? formattedTimer
      : callPhase === 'reconnecting'
        ? t('call.reconnecting')
        : callPhase === 'failed'
          ? t('call.connectionFailed')
          : callState?.status === 'accepted' || acceptedLocally || callPhase === 'connecting'
            ? t('call.connecting')
            : outgoingTarget
              ? t('call.ringing')
              : t('call.connecting');

  const canScreenShare =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
  const showVideoStage =
    !isIncomingRinging && (activeCallType === 'video' || hasRemoteVideo || isScreenSharing);

  const isFloatingMini = variant === 'modal' && floating;

  if (isFloatingMini) {
    return (
      <div className="fixed inset-0 z-50 pointer-events-none">
        <audio ref={remoteAudioRef} autoPlay playsInline className="sr-only" />
        <div
          style={{ transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)` }}
          className="pointer-events-auto fixed bottom-4 right-4 w-[312px] sm:w-[340px] rounded-2xl border border-[#282825] bg-[#181816]/96 backdrop-blur-md text-[#F5F4F0] shadow-2xl overflow-hidden"
          role="dialog"
          aria-modal="false"
        >
          <div
            onPointerDown={(e) => {
              dragStartRef.current = {
                pointerX: e.clientX,
                pointerY: e.clientY,
                originX: dragOffset.x,
                originY: dragOffset.y,
              };
            }}
            className="px-3 py-2 bg-[#111110] border-b border-[#282825] flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="flex items-center gap-2 min-w-0">
              <GripHorizontal className="w-4 h-4 text-[#7F7E77] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{partnerName}</p>
                <p className="text-[11px] text-[#9A9A92] font-mono tabular-nums truncate">
                  {statusSubtitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setFloating(false)}
              title={t('call.expandWindow')}
              aria-label={t('call.expandWindow')}
              className="p-1.5 rounded-lg text-[#9A9A92] hover:text-[#F5F4F0] hover:bg-[#232320] cursor-pointer shrink-0"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {showVideoStage ? (
            <div className="relative aspect-video bg-[#0C0C0B] flex items-center justify-center">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full ${activeCallType === 'voice' ? 'object-contain' : 'object-cover'}`}
              />
              {(!connected || !hasRemoteVideo) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0C0C0B]/75">
                  <Avatar src={partnerAvatar} name={partnerName} size="lg" />
                </div>
              )}
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="absolute bottom-2 right-2 w-20 aspect-video rounded-lg object-cover border border-[#2C2C28] bg-[#181816] shadow-md"
              />
            </div>
          ) : (
            <div className="px-4 py-3 flex items-center gap-3">
              <Avatar src={partnerAvatar} name={partnerName} size="md" />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{partnerName}</p>
                <p className="text-xs text-[#9A9A92] font-mono tabular-nums">{statusSubtitle}</p>
              </div>
            </div>
          )}

          <div className="px-3 py-2.5 bg-[#111110] border-t border-[#282825] flex items-center justify-center gap-2">
            {isIncomingRinging ? (
              <>
                <button
                  type="button"
                  disabled={accepting}
                  onClick={handleReject}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  {t('call.decline')}
                </button>
                <button
                  type="button"
                  disabled={accepting}
                  onClick={handleAccept}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  <Phone className="w-3.5 h-3.5" />
                  {accepting ? t('call.connecting') : t('call.accept')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? t('call.unmute') : t('call.mute')}
                  className={`p-2.5 rounded-full transition-colors cursor-pointer ${
                    muted ? 'bg-[#DC2626]/20 text-[#F87171]' : 'bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0]'
                  }`}
                >
                  {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                {activeCallType === 'video' && (
                  <button
                    type="button"
                    onClick={toggleCamera}
                    aria-label={cameraOff ? t('call.cameraOn') : t('call.cameraOff')}
                    className={`p-2.5 rounded-full transition-colors cursor-pointer ${
                      cameraOff
                        ? 'bg-[#DC2626]/20 text-[#F87171]'
                        : 'bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0]'
                    }`}
                  >
                    {cameraOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                  </button>
                )}
                {canScreenShare && (
                  <button
                    type="button"
                    onClick={toggleScreenShare}
                    aria-label={isScreenSharing ? t('call.stopShare') : t('call.shareScreen')}
                    title={isScreenSharing ? t('call.stopShare') : t('call.shareScreen')}
                    className={`p-2.5 rounded-full transition-colors cursor-pointer ${
                      isScreenSharing
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0]'
                    }`}
                  >
                    {isScreenSharing ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleEnd}
                  aria-label={t('call.hangUp')}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-medium cursor-pointer"
                >
                  <PhoneOff className="w-4 h-4" />
                  {t('call.hangUp')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        variant === 'window'
          ? 'min-h-dvh h-dvh w-full bg-[#111110] flex flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-[#0C0C0B]/92 backdrop-blur-md p-3 sm:p-4'
      }
      role="dialog"
      aria-modal="true"
    >
      <audio ref={remoteAudioRef} autoPlay playsInline className="sr-only" />

      <div
        className={
          variant === 'window'
            ? 'relative w-full h-full flex flex-col bg-[#181816] text-[#F5F4F0] overflow-hidden'
            : 'relative w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-3xl border border-[#282825] bg-[#181816] text-[#F5F4F0] overflow-hidden shadow-2xl'
        }
      >
        {variant === 'modal' && (
          <div className="absolute top-3.5 right-3.5 z-20 flex items-center gap-1.5">
            {isIncomingRinging && onHandOffToWindow && (
              <button
                type="button"
                onClick={() => {
                  if (onHandOffToWindow(false)) {
                    closedRef.current = true;
                    cleanupMedia();
                  }
                }}
                title={t('call.popOutWindow')}
                aria-label={t('call.popOutWindow')}
                className="p-2 rounded-full bg-[#0C0C0B]/70 hover:bg-[#232320] text-[#F5F4F0] border border-[#282825] transition-colors cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setFloating(true)}
              title={t('call.minimizeWindow')}
              aria-label={t('call.minimizeWindow')}
              className="p-2 rounded-full bg-[#0C0C0B]/70 hover:bg-[#232320] text-[#F5F4F0] border border-[#282825] transition-colors cursor-pointer"
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          </div>
        )}

        {showVideoStage ? (
          <div
            className={`relative bg-[#0C0C0B] flex items-center justify-center ${
              variant === 'window' ? 'flex-1 min-h-0' : 'aspect-[3/4] sm:aspect-video max-h-[68dvh]'
            }`}
          >
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full ${activeCallType === 'voice' ? 'object-contain' : 'object-cover'}`}
            />
            {(!connected || !hasRemoteVideo) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0C0C0B]/78">
                <Avatar src={partnerAvatar} name={partnerName} size="xl" />
                <p className="mt-4 font-display text-xl font-semibold">{partnerName}</p>
                <p className="text-sm text-[#9A9A92] mt-1 font-mono tabular-nums">{statusSubtitle}</p>
              </div>
            )}
            {connected && hasRemoteVideo && (
              <span className="absolute top-4 left-4 px-3 py-1 rounded-full bg-[#0C0C0B]/75 border border-[#282825] text-xs font-mono font-medium text-[#F5F4F0] tabular-nums">
                {formattedTimer}
              </span>
            )}
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="absolute top-3 right-3 sm:top-auto sm:bottom-4 sm:right-4 w-24 sm:w-40 aspect-[3/4] sm:aspect-video rounded-xl object-cover border border-[#2C2C28] bg-[#181816] shadow-lg"
            />
          </div>
        ) : (
          <div
            className={`px-5 sm:px-6 flex flex-col items-center justify-center text-center ${
              variant === 'window' ? 'flex-1 min-h-0 py-8' : 'py-12 sm:py-14'
            }`}
          >
            <Avatar src={partnerAvatar} name={partnerName} size="xl" />
            <h2 className="mt-5 font-display text-xl sm:text-2xl font-semibold tracking-tight break-words max-w-full">{partnerName}</h2>
            <p className="mt-1.5 text-sm text-[#9A9A92] font-mono tabular-nums">{statusSubtitle}</p>
          </div>
        )}

        <div className="px-4 sm:px-6 pt-4 sm:py-5 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[#111110] border-t border-[#282825] flex flex-wrap items-center justify-center gap-2.5 sm:gap-3.5 shrink-0">
          {audioBlocked && !isIncomingRinging && (
            <button
              type="button"
              onClick={() => syncMediaElements()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F5A524] hover:bg-[#E09215] text-[#111110] text-xs font-semibold cursor-pointer"
            >
              <Volume2 className="w-4 h-4" />
              {t('call.enableAudio')}
            </button>
          )}

          {isIncomingRinging ? (
            <>
              <button
                type="button"
                disabled={accepting}
                onClick={handleReject}
                className="flex items-center gap-2 px-6 py-3 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
              >
                <PhoneOff className="w-4 h-4" />
                {t('call.decline')}
              </button>
              <button
                type="button"
                disabled={accepting}
                onClick={handleAccept}
                className="flex items-center gap-2 px-6 py-3 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
              >
                <Phone className="w-4 h-4" />
                {accepting ? t('call.connecting') : t('call.accept')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? t('call.unmute') : t('call.mute')}
                className={`p-3.5 rounded-full transition-colors cursor-pointer ${
                  muted ? 'bg-[#DC2626]/20 text-[#F87171]' : 'bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0]'
                }`}
              >
                {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              {activeCallType === 'video' && (
                <>
                  <button
                    type="button"
                    onClick={toggleCamera}
                    aria-label={cameraOff ? t('call.cameraOn') : t('call.cameraOff')}
                    className={`p-3.5 rounded-full transition-colors cursor-pointer ${
                      cameraOff
                        ? 'bg-[#DC2626]/20 text-[#F87171]'
                        : 'bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0]'
                    }`}
                  >
                    {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                  </button>
                  {!isScreenSharing && (
                    <button
                      type="button"
                      onClick={switchCamera}
                      aria-label={t('call.switchCamera')}
                      className="p-3.5 rounded-full bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0] transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-5 h-5" />
                    </button>
                  )}
                </>
              )}

              {canScreenShare && (
                <button
                  type="button"
                  onClick={toggleScreenShare}
                  aria-label={isScreenSharing ? t('call.stopShare') : t('call.shareScreen')}
                  title={isScreenSharing ? t('call.stopShare') : t('call.shareScreen')}
                  className={`p-3.5 rounded-full transition-colors cursor-pointer ${
                    isScreenSharing
                      ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                      : 'bg-[#232320] hover:bg-[#2F2F2B] text-[#F5F4F0]'
                  }`}
                >
                  {isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <MonitorUp className="w-5 h-5" />}
                </button>
              )}

              <button
                type="button"
                onClick={handleEnd}
                aria-label={t('call.hangUp')}
                className="flex items-center gap-2 px-6 py-3.5 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <PhoneOff className="w-5 h-5" />
                {t('call.hangUp')}
              </button>
            </>
          )}
        </div>
      </div>

      <ScreenSharePickerModal
        open={screenPickerOpen}
        sources={screenSources}
        loading={loadingScreenSources}
        onRefresh={loadScreenSources}
        onSelect={handleSelectScreenSource}
        onClose={() => setScreenPickerOpen(false)}
      />
    </div>
  );
}
