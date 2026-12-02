import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  ChevronUp,
  Copy,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PenTool,
  PhoneOff,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  UserX,
  Volume2,
  X,
} from 'lucide-react';
import type {
  BoardPointer,
  DecryptedChatMessage,
  EncryptedChatMessage,
  ParticipantInfo,
  PendingGuest,
  SecurityEvent,
  WhiteboardElement,
  WhiteboardTool,
} from '../types/meeting';
import { getHostToken, getSessionToken } from '../lib/api';
import {
  acquireWakeLock,
  createVideoProcessor,
  playJoinChime,
  playSecurityAlertChime,
  type VideoProcessorHandle,
} from '../lib/audio';
import { startCaptureGuard } from '../lib/captureGuard';
import {
  computeSafetyNumber,
  decryptText,
  deriveRoomAesKey,
  encryptText,
  generateIdentityKeyPair,
} from '../lib/crypto';
import { detectMobileDevice } from '../lib/deviceAudit';
import type { PreJoinConfig } from './PreJoinScreen';
import { BrandMark } from './BrandMark';
import { VideoTile } from './VideoTile';
import { SecurityPanel } from './SecurityPanel';
import { ChatPanel } from './ChatPanel';
import { Whiteboard } from './Whiteboard';
import { MediaSettingsModal } from './MediaSettingsModal';

interface CallRoomProps {
  roomId: string;
  config: PreJoinConfig;
  onLeave: (reason?: string) => void;
}

interface ActiveToast {
  id: string;
  severity: 'info' | 'warn' | 'critical';
  title: string;
  detail?: string;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const RECONNECT_DELAYS = [0, 1000, 2000, 4000, 8000];

export function CallRoom({ roomId, config, onLeave }: CallRoomProps) {
  const isMobile = useMemo(() => detectMobileDevice(), []);

  // Connection & room state
  const [connectionState, setConnectionState] = useState<'connecting' | 'waiting' | 'connected' | 'reconnecting'>('connecting');
  const [selfId, setSelfId] = useState<string>('');
  const [role, setRole] = useState<'host' | 'guest'>('guest');
  const [roomLocked, setRoomLocked] = useState(false);
  const [participants, setParticipants] = useState<ParticipantInfo[]>([]);
  const [pendingGuests, setPendingGuests] = useState<PendingGuest[]>([]);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [safetyNumber, setSafetyNumber] = useState<string>('---- · ---- · ---- · ---- · ---- · ----');

  // Media state
  const [micEnabled, setMicEnabled] = useState(config.micEnabled);
  const [camEnabled, setCamEnabled] = useState(config.camEnabled);
  const [blurEnabled, setBlurEnabled] = useState(config.blurEnabled);
  const [shieldActive, setShieldActive] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>(config.facingMode || 'user');
  const [volumeBoost, setVolumeBoost] = useState(() => isMobile && localStorage.getItem('nw-meet-boost') === 'true');
  const [localDisplayStream, setLocalDisplayStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string>(config.audioDeviceId || '');
  const [selectedOutputId, setSelectedOutputId] = useState<string>('');
  const [selectedVideoId, setSelectedVideoId] = useState<string>(config.videoDeviceId || '');
  const [outputVolume, setOutputVolume] = useState<number>(1);
  const [deviceMenu, setDeviceMenu] = useState<'audio' | 'video' | null>(null);
  const [mediaSettingsOpen, setMediaSettingsOpen] = useState(false);

  // Panels & overlays
  const [activeSidePanel, setActiveSidePanel] = useState<'none' | 'chat' | 'security'>('none');
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardHasUpdates, setBoardHasUpdates] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const [unreadSecurityAlerts, setUnreadSecurityAlerts] = useState(0);
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [autoShieldOnAlert, setAutoShieldOnAlert] = useState(true);
  const [privacyCurtain, setPrivacyCurtain] = useState<{ active: boolean; reason?: string }>({ active: false });
  const [copied, setCopied] = useState(false);
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const [criticalAlertBanner, setCriticalAlertBanner] = useState<SecurityEvent | null>(null);
  const [chatMessages, setChatMessages] = useState<DecryptedChatMessage[]>([]);
  const [boardElements, setBoardElements] = useState<WhiteboardElement[]>([]);
  const [remotePointers, setRemotePointers] = useState<Record<string, BoardPointer>>({});

  // Refs for WebSocket, WebRTC peers, streams, and E2EE key
  const wsRef = useRef<WebSocket | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const rawCameraStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<VideoProcessorHandle | null>(null);
  const outgoingStreamRef = useRef<MediaStream | null>(null);
  const aesKeyRef = useRef<CryptoKey | null>(null);
  const intentionalCloseRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const selfIdRef = useRef('');
  const alertSecretRef = useRef('');
  const activeSidePanelRef = useRef(activeSidePanel);
  const boardOpenRef = useRef(boardOpen);
  const autoShieldRef = useRef(autoShieldOnAlert);
  const suppressBlurUntilRef = useRef(0);

  useEffect(() => {
    activeSidePanelRef.current = activeSidePanel;
  }, [activeSidePanel]);
  useEffect(() => {
    boardOpenRef.current = boardOpen;
  }, [boardOpen]);
  useEffect(() => {
    autoShieldRef.current = autoShieldOnAlert;
  }, [autoShieldOnAlert]);

  const pushToast = useCallback((severity: 'info' | 'warn' | 'critical', title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, severity, title, detail }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, severity === 'critical' ? 9000 : 5500);
  }, []);

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  // Replace or add video/audio tracks across all connected RTCPeerConnections (with renegotiation when adding a new track)
  const replaceOutgoingTracks = useCallback(
    (stream: MediaStream | null) => {
      outgoingStreamRef.current = stream;
      setLocalDisplayStream(stream);
      const newVideoTrack = stream?.getVideoTracks()[0] || null;
      const newAudioTrack = stream?.getAudioTracks()[0] || null;

      for (const [peerId, pc] of peersRef.current.entries()) {
        const transceivers = pc.getTransceivers();
        const videoSender =
          pc.getSenders().find((s) => s.track?.kind === 'video') ||
          transceivers.find((t) => t.receiver.track?.kind === 'video')?.sender ||
          null;
        const audioSender =
          pc.getSenders().find((s) => s.track?.kind === 'audio') ||
          transceivers.find((t) => t.receiver.track?.kind === 'audio')?.sender ||
          null;

        let needsRenegotiation = false;

        if (videoSender) {
          videoSender.replaceTrack(newVideoTrack).catch(() => {});
        } else if (newVideoTrack && stream) {
          pc.addTrack(newVideoTrack, stream);
          needsRenegotiation = true;
        }

        if (audioSender && newAudioTrack) {
          audioSender.replaceTrack(newAudioTrack).catch(() => {});
        } else if (!audioSender && newAudioTrack && stream) {
          pc.addTrack(newAudioTrack, stream);
          needsRenegotiation = true;
        }

        if (needsRenegotiation && pc.signalingState === 'stable') {
          pc.createOffer()
            .then((offer) => pc.setLocalDescription(offer).then(() => offer))
            .then((offer) => {
              sendWs({ type: 'rtc:offer', targetId: peerId, payload: offer });
            })
            .catch(() => {});
        }
      }
    },
    [sendWs]
  );

  // Create/manage a WebRTC PeerConnection with a specific remote participant
  const createPeerConnection = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      peersRef.current.set(peerId, pc);

      const stream = outgoingStreamRef.current;
      if (stream) {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({ type: 'rtc:ice', targetId: peerId, payload: e.candidate });
        }
      };

      pc.ontrack = (e) => {
        // Always assemble a fresh MediaStream reference from all live receivers so React & VideoTile immediately pick up renegotiated screen-share tracks
        const tracks: MediaStreamTrack[] = [];
        for (const receiver of pc.getReceivers()) {
          if (receiver.track && receiver.track.readyState === 'live') {
            tracks.push(receiver.track);
          }
        }
        if (e.track && e.track.readyState === 'live' && !tracks.some((t) => t.id === e.track.id)) {
          tracks.push(e.track);
        }
        const assembled = tracks.length > 0 ? new MediaStream(tracks) : e.streams[0] || null;
        if (assembled) {
          setRemoteStreams((prev) => ({ ...prev, [peerId]: assembled }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          pc.restartIce();
        }
      };

      return pc;
    },
    [sendWs]
  );

  const closePeerConnection = useCallback((peerId: string) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerId);
    }
    setRemoteStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  // Apply blur / shield processor to camera stream
  const applyVideoMode = useCallback(
    (nextBlur: boolean, nextShield: boolean, activeScreen: MediaStream | null) => {
      if (activeScreen) {
        const screenVideoTracks = activeScreen.getVideoTracks();
        screenVideoTracks.forEach((t) => {
          t.enabled = true;
        });
        const micAudioTracks = rawCameraStreamRef.current?.getAudioTracks() || [];
        const screenAudioTracks = activeScreen.getAudioTracks();
        const audioTracks = micAudioTracks.length > 0 ? micAudioTracks : screenAudioTracks;
        const combined = new MediaStream([...screenVideoTracks, ...audioTracks]);
        replaceOutgoingTracks(combined);
        return;
      }

      const raw = rawCameraStreamRef.current;
      if (!raw) {
        replaceOutgoingTracks(null);
        return;
      }

      if (nextBlur || nextShield) {
        if (!processorRef.current && raw.getVideoTracks().length > 0) {
          processorRef.current = createVideoProcessor(raw);
        }
        if (processorRef.current) {
          processorRef.current.setMode(nextShield ? 'shield' : 'blur');
          replaceOutgoingTracks(processorRef.current.outputStream);
          return;
        }
      }

      if (processorRef.current) {
        processorRef.current.stop();
        processorRef.current = null;
      }
      replaceOutgoingTracks(raw);
    },
    [replaceOutgoingTracks]
  );

  const refreshMediaDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const outputs = devices.filter((d) => d.kind === 'audiooutput');
      const cams = devices.filter((d) => d.kind === 'videoinput');
      setAudioDevices(inputs);
      setAudioOutputDevices(outputs);
      setVideoDevices(cams);

      const currentAudioTrack = rawCameraStreamRef.current?.getAudioTracks()[0];
      const currentVideoTrack = rawCameraStreamRef.current?.getVideoTracks()[0];
      const activeAudioId = currentAudioTrack?.getSettings()?.deviceId;
      const activeVideoId = currentVideoTrack?.getSettings()?.deviceId;
      if (activeAudioId) setSelectedAudioId(activeAudioId);
      else if (inputs[0]?.deviceId) setSelectedAudioId((prev) => prev || inputs[0].deviceId);
      if (activeVideoId) setSelectedVideoId(activeVideoId);
      else if (cams[0]?.deviceId) setSelectedVideoId((prev) => prev || cams[0].deviceId);
    } catch {
      // ignore enumeration failures
    }
  }, []);

  // Keep device lists synced whenever headsets/microphones/webcams are plugged or unplugged
  useEffect(() => {
    const onDeviceChange = () => {
      refreshMediaDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [refreshMediaDevices]);

  // 1. Initialize local camera/mic (with automatic audio-only fallback when PC has no webcam), Wake Lock, Capture Guard, and WebSocket signaling
  useEffect(() => {
    let mounted = true;
    const releaseWakeLock = acquireWakeLock();

    const init = async () => {
      let initialCamReady = config.camEnabled;
      let initialMicReady = config.micEnabled;

      const openInitialMedia = async (exactFacing: boolean, wantAudio: boolean, wantVideo: boolean) => {
        return navigator.mediaDevices.getUserMedia({
          audio: wantAudio ? (config.audioDeviceId ? { deviceId: { exact: config.audioDeviceId } } : true) : false,
          video: wantVideo
            ? {
                ...(config.videoDeviceId
                  ? { deviceId: { exact: config.videoDeviceId } }
                  : {
                      facingMode: exactFacing
                        ? { exact: config.facingMode || 'user' }
                        : { ideal: config.facingMode || 'user' },
                    }),
                width: { ideal: 1280 },
                height: { ideal: 720 },
              }
            : false,
        });
      };

      try {
        let stream: MediaStream | null = null;
        try {
          stream = await openInitialMedia(!config.videoDeviceId && config.facingMode === 'environment', true, true);
        } catch {
          try {
            stream = await openInitialMedia(false, true, true);
          } catch {
            // Desktop without webcam or busy camera -> immediately fall back to AUDIO-ONLY so host can speak!
            try {
              stream = await openInitialMedia(false, true, false);
              initialCamReady = false;
              if (mounted) {
                setCamEnabled(false);
                pushToast(
                  'info',
                  'Microfone conectado (sem webcam)',
                  'Nenhuma câmera foi encontrada, mas seu áudio está pronto. Use Áudio e Vídeo para testar.'
                );
              }
            } catch {
              // Last fallback: video-only if mic failed
              stream = await openInitialMedia(false, false, true);
              initialMicReady = false;
              if (mounted) {
                setMicEnabled(false);
                pushToast(
                  'warn',
                  'Microfone não detectado',
                  'Abra Áudio e Vídeo na barra inferior para escolher ou ativar seu microfone.'
                );
              }
            }
          }
        }

        if (!mounted) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }

        if (stream) {
          stream.getAudioTracks().forEach((t) => {
            t.enabled = config.micEnabled;
          });
          stream.getVideoTracks().forEach((t) => {
            t.enabled = config.camEnabled;
          });
          rawCameraStreamRef.current = stream;

          const videoTrack = stream.getVideoTracks()[0];
          const settings = videoTrack?.getSettings();
          if (settings?.facingMode === 'environment') {
            setFacingMode('environment');
          }

          if (config.blurEnabled && stream.getVideoTracks().length > 0) {
            const proc = createVideoProcessor(stream);
            proc.setMode('blur');
            processorRef.current = proc;
            outgoingStreamRef.current = proc.outputStream;
            setLocalDisplayStream(proc.outputStream);
          } else {
            outgoingStreamRef.current = stream;
            setLocalDisplayStream(stream);
          }
        }
      } catch {
        // Proceed in listen/view-only mode if both mic and camera are unavailable; user can activate anytime in Audio & Video settings
        rawCameraStreamRef.current = null;
        outgoingStreamRef.current = null;
        initialCamReady = false;
        initialMicReady = false;
        if (mounted) {
          setCamEnabled(false);
          setMicEnabled(false);
          pushToast(
            'warn',
            'Microfone e câmera não ativados',
            'Clique em Áudio e Vídeo na barra inferior para selecionar e testar seus dispositivos.'
          );
        }
      } finally {
        if (mounted) {
          await refreshMediaDevices();
        }
      }

      // Generate ephemeral ECDH P-256 identity keypair
      const cryptoIdentity = await generateIdentityKeyPair();

      const connectWebSocket = () => {
        if (!mounted || intentionalCloseRef.current) return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        wsRef.current = ws;

        ws.onopen = () => {
          reconnectAttemptRef.current = 0;
          ws.send(
            JSON.stringify({
              type: 'join',
              roomId,
              name: config.name,
              hostToken: getHostToken(roomId),
              sessionToken: getSessionToken() || undefined,
              audit: config.audit,
              publicKeyJwk: cryptoIdentity?.publicKeyJwk,
              micEnabled: initialMicReady,
              camEnabled: initialCamReady,
              blurEnabled: config.blurEnabled,
            })
          );
        };

        ws.onmessage = async (event) => {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }
          const type = String(msg.type || '');

          if (type === 'room:waiting') {
            setSelfId(String(msg.selfId || ''));
            selfIdRef.current = String(msg.selfId || '');
            setConnectionState('waiting');
            return;
          }

          if (type === 'room:joined') {
            const myId = String(msg.selfId || '');
            selfIdRef.current = myId;
            alertSecretRef.current = String(msg.alertSecret || '');
            setSelfId(myId);
            setRole(msg.role === 'host' ? 'host' : 'guest');
            setRoomLocked(Boolean(msg.locked));
            const initialParticipants = (msg.participants as ParticipantInfo[]) || [];
            setParticipants(initialParticipants);
            const initialPending = (msg.pendingGuests as PendingGuest[]) || [];
            setPendingGuests(initialPending);
            if (initialPending.length > 0) {
              playJoinChime();
            }
            setEvents((msg.events as SecurityEvent[]) || []);
            setBoardElements((msg.boardElements as WhiteboardElement[]) || []);
            setConnectionState('connected');

            // Derive AES-256-GCM room key
            const salt = String(msg.e2eeRoomSalt || '');
            aesKeyRef.current = await deriveRoomAesKey(roomId, salt, config.passphrase);

            // Initiate WebRTC offers to all peers already in the room
            for (const p of initialParticipants) {
              if (p.id === myId) continue;
              const pc = createPeerConnection(p.id);
              try {
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                sendWs({ type: 'rtc:offer', targetId: p.id, payload: offer });
              } catch {
                // ignore offer error
              }
            }
            return;
          }

          if (type === 'participant:joined') {
            const joined = msg.participant as ParticipantInfo;
            const joinEv = msg.event as SecurityEvent | undefined;
            setParticipants((prev) =>
              prev.some((p) => p.id === joined.id) ? prev : [...prev, joined]
            );
            if (joinEv) {
              setEvents((prev) => [...prev, joinEv]);
            }
            playJoinChime();
            pushToast(
              joined.audit.riskLevel === 'high' ? 'critical' : 'info',
              `${joined.name} entrou na chamada`,
              `${joined.audit.deviceSummary} · ${joined.audit.serverObservedNetworkId}`
            );
            return;
          }

          if (type === 'participant:updated') {
            const updated = msg.participant as ParticipantInfo;
            setParticipants((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
            return;
          }

          if (type === 'participant:left') {
            const leftId = String(msg.participantId || '');
            const leaveEv = msg.event as SecurityEvent | undefined;
            closePeerConnection(leftId);
            setParticipants((prev) => prev.filter((p) => p.id !== leftId));
            if (leaveEv) setEvents((prev) => [...prev, leaveEv]);
            return;
          }

          if (type === 'guest:waiting') {
            const guest = msg.guest as PendingGuest;
            setPendingGuests((prev) => (prev.some((g) => g.id === guest.id) ? prev : [...prev, guest]));
            playJoinChime();
            pushToast('warn', `${guest.name} solicita entrada na sala`, 'Revise o aparelho na Central de Segurança.');
            setUnreadSecurityAlerts((c) => c + 1);
            return;
          }

          if (type === 'guest:resolved') {
            const gid = String(msg.guestId || '');
            setPendingGuests((prev) => prev.filter((g) => g.id !== gid));
            return;
          }

          if (type === 'room:lock-changed') {
            setRoomLocked(Boolean(msg.locked));
            if (msg.event) setEvents((prev) => [...prev, msg.event as SecurityEvent]);
            return;
          }

          if (type === 'role:promoted') {
            setRole('host');
            setPendingGuests((msg.pendingGuests as PendingGuest[]) || []);
            pushToast('info', 'Você agora é o anfitrião da sala');
            return;
          }

          if (type === 'room:kicked' || type === 'room:rejected' || type === 'error') {
            intentionalCloseRef.current = true;
            onLeave(String(msg.reason || msg.error || 'Conexão encerrada.'));
            return;
          }

          // WebRTC Signaling
          if (type === 'rtc:offer') {
            const fromId = String(msg.fromId || '');
            const pc = createPeerConnection(fromId);
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              sendWs({ type: 'rtc:answer', targetId: fromId, payload: answer });
            } catch {
              // ignore negotiation error
            }
            return;
          }

          if (type === 'rtc:answer') {
            const fromId = String(msg.fromId || '');
            const pc = peersRef.current.get(fromId);
            if (pc) {
              try {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
              } catch {
                // ignore
              }
            }
            return;
          }

          if (type === 'rtc:ice') {
            const fromId = String(msg.fromId || '');
            const pc = peersRef.current.get(fromId);
            if (pc && msg.payload) {
              try {
                await pc.addIceCandidate(new RTCIceCandidate(msg.payload as RTCIceCandidateInit));
              } catch {
                // ignore
              }
            }
            return;
          }

          // Real-Time Security Events (Screenshot, Recording, Clone, Virtual Cam, DevTools)
          if (type === 'security:event') {
            const secEvent = msg.event as SecurityEvent;
            const updatedParticipant = msg.participant as ParticipantInfo | undefined;
            setEvents((prev) => [...prev, secEvent]);
            if (updatedParticipant) {
              setParticipants((prev) =>
                prev.map((p) => (p.id === updatedParticipant.id ? updatedParticipant : p))
              );
            }
            if (secEvent.severity === 'critical' || secEvent.severity === 'warn') {
              playSecurityAlertChime();
              pushToast(secEvent.severity, secEvent.message, secEvent.detail);
              if (activeSidePanelRef.current !== 'security') {
                setUnreadSecurityAlerts((c) => c + 1);
              }
              // Show persistent high-visibility banner for critical capture/recording alerts
              if (secEvent.severity === 'critical') {
                setCriticalAlertBanner(secEvent);
                // Immediately wipe any revealed ephemeral chat messages on critical capture alerts
                setChatMessages((prev) => prev.filter((m) => m.sealed && m.senderId !== selfIdRef.current));
              }
              // Auto-activate privacy shield on remote capture alerts if enabled
              if (
                autoShieldRef.current &&
                secEvent.severity === 'critical' &&
                secEvent.participantId !== selfIdRef.current
              ) {
                setShieldActive(true);
                applyVideoMode(false, true, screenStreamRef.current);
                sendWs({ type: 'media:state', shieldActive: true });
              }
            }
            return;
          }

          // E2EE Ephemeral Chat Message (arrives sealed for recipients; destroyed after reading)
          if (type === 'chat:message') {
            const enc = msg.message as EncryptedChatMessage;
            let text = enc.ciphertext;
            let verified = false;
            if (aesKeyRef.current) {
              const dec = await decryptText(aesKeyRef.current, enc.ciphertext, enc.iv);
              text = dec.text;
              verified = dec.verified;
            }
            const isFromSelf = enc.senderId === selfIdRef.current;
            const burnAfterSeconds: 5 | 10 | 30 =
              enc.burnAfterSeconds === 5 ? 5 : enc.burnAfterSeconds === 30 ? 30 : 10;
            const item: DecryptedChatMessage = {
              id: enc.id,
              senderId: enc.senderId,
              senderName: enc.senderName,
              text,
              timestamp: enc.timestamp,
              encrypted: true,
              verified,
              burnAfterSeconds,
              sealed: !isFromSelf,
            };
            setChatMessages((prev) => (prev.some((m) => m.id === item.id) ? prev : [...prev, item]));
            if (activeSidePanelRef.current !== 'chat' && !isFromSelf) {
              setUnreadChat((c) => c + 1);
            }
            return;
          }

          // Synchronized destruction when recipient opens an ephemeral message
          if (type === 'chat:opened') {
            const messageId = String(msg.messageId || '');
            const openedAt = Date.now();
            setChatMessages((prev) =>
              prev.map((m) => {
                if (m.id !== messageId || m.expiresAt) return m;
                return {
                  ...m,
                  openedAt,
                  openedByRemote: true,
                  expiresAt: openedAt + m.burnAfterSeconds * 1000,
                };
              })
            );
            return;
          }

          // Whiteboard Sync
          if (type === 'board:update') {
            const incoming = (msg.elements as WhiteboardElement[]) || [];
            setBoardElements((prev) => {
              const map = new Map(prev.map((el) => [el.id, el]));
              for (const el of incoming) {
                const existing = map.get(el.id);
                if (!existing || el.version > existing.version) {
                  map.set(el.id, el);
                }
              }
              return Array.from(map.values());
            });
            if (!boardOpenRef.current) {
              setBoardHasUpdates(true);
            }
            return;
          }

          if (type === 'board:pointer') {
            const ptr = msg.pointer as BoardPointer;
            setRemotePointers((prev) => ({ ...prev, [ptr.participantId]: ptr }));
          }
        };

        ws.onclose = () => {
          if (!mounted || intentionalCloseRef.current) return;
          for (const id of Array.from(peersRef.current.keys())) {
            closePeerConnection(id);
          }
          const attempt = reconnectAttemptRef.current;
          if (attempt >= RECONNECT_DELAYS.length) {
            onLeave('A conexão caiu e não foi possível voltar para a reunião. Tente entrar de novo.');
            return;
          }
          setConnectionState('reconnecting');
          const delay = RECONNECT_DELAYS[attempt];
          reconnectAttemptRef.current += 1;
          window.setTimeout(() => {
            if (mounted && !intentionalCloseRef.current) {
              connectWebSocket();
            }
          }, delay);
        };
      };

      connectWebSocket();
    };

    init();

    // Start real-time screenshot/recording/mobile-overlay/virtual-cam/DevTools sentinel
    const stopGuard = startCaptureGuard(
      config.name,
      (alert) => {
        const alertId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        // 1. Primary low-latency WebSocket dispatch
        sendWs({
          type: 'security:alert',
          alertId,
          alertType: alert.alertType,
          severity: alert.severity,
          message: alert.message,
          detail: alert.detail,
        });

        // 2. Reliable HTTP keepalive fallback (ensures delivery when mobile OS suspends WebSocket)
        if (selfIdRef.current && alertSecretRef.current) {
          fetch('/api/security-alert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify({
              roomId,
              participantId: selfIdRef.current,
              alertSecret: alertSecretRef.current,
              alertId,
              alertType: alert.alertType,
              severity: alert.severity,
              message: alert.message,
              detail: alert.detail,
            }),
          }).catch(() => {
            // Ignored if network is completely offline
          });
        }
      },
      {
        shouldSuppressFocusAlert: () => Date.now() < suppressBlurUntilRef.current,
        onPrivacyCurtainChange: (active, reason) => {
          setPrivacyCurtain({ active, reason });
          if (active) {
            // Also wipe already-opened ephemeral messages from screen memory immediately
            setChatMessages((prev) => prev.filter((m) => m.sealed));
          }
        },
        getLocalAudioTrack: () => rawCameraStreamRef.current?.getAudioTracks()[0] || null,
      }
    );

    return () => {
      mounted = false;
      intentionalCloseRef.current = true;
      stopGuard();
      releaseWakeLock();
      wsRef.current?.close();
      for (const pc of peersRef.current.values()) pc.close();
      peersRef.current.clear();
      processorRef.current?.stop();
      rawCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [roomId]);

  // Recompute Safety Number (SAS) whenever participant public keys change
  useEffect(() => {
    computeSafetyNumber(
      roomId,
      participants.map((p) => p.publicKeyJwk),
      Boolean(config.passphrase)
    ).then(setSafetyNumber);
  }, [roomId, participants, config.passphrase]);

  // Zero-trace ephemeral chat reaper: permanently wipes expired messages from memory
  useEffect(() => {
    if (!chatMessages.some((m) => Boolean(m.expiresAt))) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setChatMessages((prev) => {
        const next = prev.filter((m) => !m.expiresAt || m.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 400);
    return () => window.clearInterval(timer);
  }, [chatMessages]);

  // ---------- Interactive Call Controls ----------
  const handleSwitchDevice = async (kind: 'audio' | 'video', deviceId: string) => {
    setDeviceMenu(null);
    try {
      const constraint: MediaStreamConstraints =
        kind === 'audio'
          ? { audio: deviceId ? { deviceId: { exact: deviceId } } : true, video: false }
          : {
              video: deviceId
                ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
                : { width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            };
      const stream = await navigator.mediaDevices.getUserMedia(constraint);
      const newTrack = kind === 'audio' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
      if (!newTrack) {
        throw new Error(kind === 'audio' ? 'Microfone não encontrado.' : 'Câmera não encontrada.');
      }

      let raw = rawCameraStreamRef.current;
      if (!raw) {
        raw = new MediaStream();
        rawCameraStreamRef.current = raw;
      }
      const oldTracks = kind === 'audio' ? raw.getAudioTracks() : raw.getVideoTracks();
      oldTracks.forEach((t) => {
        raw!.removeTrack(t);
        t.stop();
      });

      newTrack.enabled = true;
      raw.addTrack(newTrack);

      const resolvedId = newTrack.getSettings()?.deviceId || deviceId;
      if (kind === 'audio') {
        setSelectedAudioId(resolvedId);
        setMicEnabled(true);
        sendWs({ type: 'media:state', micEnabled: true });
      } else {
        setSelectedVideoId(resolvedId);
        setCamEnabled(true);
        sendWs({ type: 'media:state', camEnabled: true });
      }

      applyVideoMode(blurEnabled, shieldActive, screenStreamRef.current);
      await refreshMediaDevices();
    } catch {
      const msg =
        kind === 'audio'
          ? 'Não foi possível ativar o microfone. Verifique a permissão no navegador.'
          : 'Nenhuma webcam disponível ou permissão bloqueada.';
      pushToast('warn', msg);
      throw new Error(msg);
    }
  };

  const handleToggleMic = async () => {
    const hasLiveAudio = Boolean(
      rawCameraStreamRef.current?.getAudioTracks().some((t) => t.readyState === 'live')
    );
    if (!micEnabled && !hasLiveAudio) {
      try {
        await handleSwitchDevice('audio', selectedAudioId);
      } catch {
        setMediaSettingsOpen(true);
      }
      return;
    }
    const next = !micEnabled;
    setMicEnabled(next);
    rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    outgoingStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    sendWs({ type: 'media:state', micEnabled: next });
  };

  const handleToggleCam = async () => {
    const hasLiveVideo = Boolean(
      rawCameraStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')
    );
    if (!camEnabled && !hasLiveVideo) {
      try {
        await handleSwitchDevice('video', selectedVideoId);
      } catch {
        setMediaSettingsOpen(true);
      }
      return;
    }
    const next = !camEnabled;
    setCamEnabled(next);
    rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    outgoingStreamRef.current?.getVideoTracks().forEach((t) => {
      if (!screenSharing) t.enabled = next;
    });
    sendWs({ type: 'media:state', camEnabled: next });
  };

  const handleToggleBlur = () => {
    const next = !blurEnabled;
    setBlurEnabled(next);
    localStorage.setItem('nw-meet-blur', String(next));
    applyVideoMode(next, shieldActive, screenStreamRef.current);
    sendWs({ type: 'media:state', blurEnabled: next });
  };

  const handleToggleShield = () => {
    const next = !shieldActive;
    setShieldActive(next);
    applyVideoMode(blurEnabled, next, screenStreamRef.current);
    sendWs({ type: 'media:state', shieldActive: next });
    if (next) {
      pushToast('info', 'Escudo de Privacidade ativado na sua câmera');
    }
  };

  const handleToggleVolumeBoost = () => {
    const next = !volumeBoost;
    setVolumeBoost(next);
    localStorage.setItem('nw-meet-boost', String(next));
  };

  const handleFlipCamera = async () => {
    const prevFacing = facingMode;
    const nextFacing: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user';
    const raw = rawCameraStreamRef.current;

    // On iOS Safari and Android Chrome, stop the active video track FIRST so the OS releases the camera hardware
    if (raw) {
      raw.getVideoTracks().forEach((t) => {
        raw.removeTrack(t);
        t.stop();
      });
    }

    const requestCamera = async (targetFacing: 'user' | 'environment') => {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: targetFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: targetFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      }
    };

    try {
      const stream = await requestCamera(nextFacing);
      const newTrack = stream.getVideoTracks()[0];
      if (!newTrack) throw new Error('no-track');
      newTrack.enabled = camEnabled;

      if (raw) {
        raw.addTrack(newTrack);
      } else {
        rawCameraStreamRef.current = stream;
      }

      // Reset processor if active so it binds cleanly to the new camera track
      if (processorRef.current) {
        processorRef.current.stop();
        processorRef.current = null;
      }

      const actualFacing = newTrack.getSettings().facingMode === 'environment' ? 'environment' : nextFacing;
      setFacingMode(actualFacing);
      applyVideoMode(blurEnabled, shieldActive, screenStreamRef.current);
    } catch {
      // Attempt to restore previous camera so the user is not left without video
      try {
        const fallback = await requestCamera(prevFacing);
        const restored = fallback.getVideoTracks()[0];
        if (restored && raw) {
          restored.enabled = camEnabled;
          raw.addTrack(restored);
          applyVideoMode(blurEnabled, shieldActive, screenStreamRef.current);
        }
      } catch {
        // ignore secondary recovery failure
      }
      pushToast('warn', 'Não foi possível trocar de câmera.');
    }
  };

  const handleToggleScreenShare = async () => {
    if (screenSharing && screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenSharing(false);
      applyVideoMode(blurEnabled, shieldActive, null);
      sendWs({ type: 'media:state', screenSharing: false });
      return;
    }

    try {
      suppressBlurUntilRef.current = Date.now() + 8000;
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 15 } },
        audio: true,
      });
      suppressBlurUntilRef.current = Date.now() + 1500;
      screenStreamRef.current = displayStream;
      setScreenSharing(true);
      applyVideoMode(blurEnabled, shieldActive, displayStream);
      sendWs({ type: 'media:state', screenSharing: true });

      const videoTrack = displayStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          screenStreamRef.current = null;
          setScreenSharing(false);
          applyVideoMode(blurEnabled, shieldActive, null);
          sendWs({ type: 'media:state', screenSharing: false });
        };
      }
    } catch {
      // User cancelled screen picker
    }
  };

  const handleSendChat = async (plaintext: string, burnAfterSeconds: 5 | 10 | 30) => {
    if (!aesKeyRef.current) return;
    const { ciphertext, iv } = await encryptText(aesKeyRef.current, plaintext);
    sendWs({
      type: 'chat:message',
      id: crypto.randomUUID(),
      ciphertext,
      iv,
      burnAfterSeconds,
    });
  };

  const handleOpenChatMessage = (messageId: string) => {
    const openedAt = Date.now();
    setChatMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.sealed) return m;
        return {
          ...m,
          sealed: false,
          openedAt,
          expiresAt: openedAt + m.burnAfterSeconds * 1000,
        };
      })
    );
    sendWs({ type: 'chat:opened', messageId });
  };

  const handleBurnChatMessage = (messageId: string) => {
    setChatMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  const handleClearAllChat = () => {
    setChatMessages([]);
  };

  const handleCloseChatPanel = () => {
    // Wipe already-opened messages immediately when closing the chat so nothing lingers in memory
    setChatMessages((prev) => prev.filter((m) => m.sealed));
    setActiveSidePanel('none');
  };

  const handleUpdateBoard = (changed: WhiteboardElement[]) => {
    setBoardElements((prev) => {
      const map = new Map(prev.map((el) => [el.id, el]));
      for (const el of changed) map.set(el.id, el);
      return Array.from(map.values());
    });
    sendWs({ type: 'board:update', elements: changed });
  };

  const handleClearBoard = () => {
    setBoardElements((prev) => prev.map((el) => ({ ...el, deleted: true, version: el.version + 1 })));
    sendWs({ type: 'board:clear' });
  };

  const handleBoardPointer = (x: number, y: number, tool: WhiteboardTool, active: boolean) => {
    sendWs({ type: 'board:pointer', x, y, tool, active, color: '#3B82F6' });
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/r/${roomId}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      pushToast('info', 'Copie o link diretamente da barra de endereços.');
    }
  };

  const handleLeaveCall = () => {
    intentionalCloseRef.current = true;
    wsRef.current?.close();
    onLeave();
  };

  const handleSimulateTestAlert = () => {
    sendWs({
      type: 'security:alert',
      alertType: 'screenshot_key',
      severity: 'critical',
      message: `Teste de alerta: captura de tela simulada por ${config.name}`,
      detail: 'Verificação manual do sistema de detecção de print e alerta sonoro.',
    });
  };

  // Layout derivation
  const screenSharer = participants.find((p) => p.screenSharing);
  const viewerWatermarkText = `${config.name} · ${roomId.slice(0, 12)} · #${config.audit.fingerprintHash.slice(0, 6)}`;

  const gridColsClass =
    participants.length <= 1
      ? 'grid-cols-1'
      : participants.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : participants.length <= 4
          ? 'grid-cols-1 sm:grid-cols-2'
          : 'grid-cols-2 lg:grid-cols-3';

  // Waiting approval overlay
  if (connectionState === 'waiting') {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#121826] border border-slate-800 rounded-xl p-8 text-center space-y-5">
          <div className="w-12 h-12 mx-auto rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold">Aguardando aprovação do anfitrião</h1>
            <p className="text-sm text-slate-400">
              Seu relatório de verificação do aparelho foi enviado ao anfitrião da sala. Assim que liberado, você
              entrará automaticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLeaveCall}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium rounded-lg transition-colors cursor-pointer"
          >
            Cancelar e sair
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#0B0F17] text-slate-100 flex flex-col relative select-none">
      {/* Bank-Style Instant Privacy Curtain (blacks out video & chat on blur/overlay/app-switch) */}
      {privacyCurtain.active && (
        <div
          className="fixed inset-0 z-50 bg-[#05070C] flex flex-col items-center justify-center p-6 text-center"
          role="alert"
        >
          <div className="max-w-sm space-y-4">
            <div className="w-14 h-14 mx-auto rounded-full bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-400">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-slate-100">Tela protegida</h2>
            <p className="text-sm text-slate-400">
              {privacyCurtain.reason ||
                'O vídeo e o chat foram ocultados automaticamente por segurança.'}
            </p>
            <button
              type="button"
              onClick={() => setPrivacyCurtain({ active: false })}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              Retomar visualização
            </button>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="h-14 px-3 sm:px-5 border-b border-slate-800/80 bg-[#0B0F17] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark compact />
          <span className="hidden md:inline text-slate-700" aria-hidden="true">
            /
          </span>
          <span className="hidden md:inline text-xs font-mono text-slate-400 truncate">
            {roomId}
          </span>
        </div>

        {/* Center live security summary (unboxed metadata) */}
        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="text-emerald-400 font-medium">E2EE AES-256</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{participants.length}/8 na sala</span>
          {roomLocked && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-400">Aprovação ativa</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyLink}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copiado' : 'Copiar link'}</span>
          </button>
        </div>
      </header>

      {/* Main Call Stage + Side Panel */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        {/* Unified Top Notification Stack: Host Entry Approvals, Critical Capture Alerts & Live Toasts */}
        {((role === 'host' && pendingGuests.length > 0) || criticalAlertBanner || toasts.length > 0) && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-lg space-y-2 pointer-events-none">
            {/* Floating Host Approval Requests (Accept / Reject directly on screen) */}
            {role === 'host' &&
              pendingGuests.map((guest) => (
                <div
                  key={guest.id}
                  role="alertdialog"
                  aria-label={`Solicitação de entrada de ${guest.name}`}
                  className="pointer-events-auto px-4 py-3.5 rounded-xl border border-blue-500/60 bg-[#121826]/95 shadow-2xl backdrop-blur-md space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                        <Lock className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-semibold text-slate-100 truncate">
                          {guest.name} quer entrar na chamada
                        </div>
                        <div className="text-xs text-slate-400 truncate">
                          {guest.audit.deviceSummary} · {guest.audit.serverObservedNetworkId}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            guest.audit.riskLevel === 'high'
                              ? 'text-red-400'
                              : guest.audit.riskLevel === 'attention'
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          Verificação do aparelho:{' '}
                          {guest.audit.riskLevel === 'high'
                            ? 'Alerta de risco'
                            : guest.audit.riskLevel === 'attention'
                              ? 'Atenção'
                              : 'Íntegro'}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => sendWs({ type: 'host:reject-guest', guestId: guest.id })}
                      className="px-3.5 py-2 bg-slate-800 hover:bg-red-950/80 hover:text-red-200 border border-slate-700 hover:border-red-500/50 text-slate-200 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      Recusar
                    </button>
                    <button
                      type="button"
                      onClick={() => sendWs({ type: 'host:approve-guest', guestId: guest.id })}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      Aceitar entrada
                    </button>
                  </div>
                </div>
              ))}

            {/* Persistent Critical Capture / Screen-Recording Alert Banner */}
            {criticalAlertBanner && (
              <div
                role="alert"
                className="pointer-events-auto px-4 py-3.5 rounded-xl border border-red-500/80 bg-red-950/95 text-red-50 shadow-2xl backdrop-blur-md space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-bold uppercase tracking-wide text-red-300">
                        Alerta de segurança em tempo real
                      </div>
                      <div className="text-sm font-semibold text-white leading-snug">
                        {criticalAlertBanner.message}
                      </div>
                      {criticalAlertBanner.detail && (
                        <div className="text-xs text-red-200/90 leading-snug">
                          {criticalAlertBanner.detail}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCriticalAlertBanner(null)}
                    aria-label="Fechar alerta crítico"
                    className="p-1 text-red-200 hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSidePanel('security');
                      setUnreadSecurityAlerts(0);
                      setCriticalAlertBanner(null);
                    }}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    Ver na Central de Segurança
                  </button>
                  <button
                    type="button"
                    onClick={() => setCriticalAlertBanner(null)}
                    className="px-3 py-1.5 bg-red-900/70 hover:bg-red-900 text-red-100 text-xs font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    Dispensar
                  </button>
                </div>
              </div>
            )}

            {/* Live Toast Notifications */}
            {toasts.map((t) => (
              <div
                key={t.id}
                role="alert"
                className={`pointer-events-auto px-4 py-3 rounded-xl border shadow-lg backdrop-blur-md flex items-start justify-between gap-3 ${
                  t.severity === 'critical'
                    ? 'bg-red-950/95 border-red-500/70 text-red-100'
                    : t.severity === 'warn'
                      ? 'bg-amber-950/95 border-amber-500/70 text-amber-100'
                      : 'bg-[#121826]/95 border-blue-500/50 text-slate-100'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {t.severity === 'critical' ? (
                    <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  ) : t.severity === 'warn' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold">{t.title}</div>
                    {t.detail && <div className="text-[11px] opacity-85 leading-snug">{t.detail}</div>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                  aria-label="Fechar aviso"
                  className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Reconnecting Banner */}
        {connectionState === 'reconnecting' && (
          <div className="absolute inset-0 z-50 bg-[#0B0F17]/90 backdrop-blur-sm flex items-center justify-center p-6">
            <div className="bg-[#121826] border border-slate-800 rounded-xl p-6 text-center space-y-4 max-w-sm w-full">
              <RefreshCw className="w-6 h-6 text-blue-400 animate-spin mx-auto" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold">Reconectando…</h2>
                <p className="text-xs text-slate-400">
                  Restabelecendo canal criptografado com a sala.
                </p>
              </div>
              <button
                type="button"
                onClick={handleLeaveCall}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-lg cursor-pointer"
              >
                Sair da reunião
              </button>
            </div>
          </div>
        )}

        {/* Primary Viewport: Whiteboard / Screen Spotlight / Video Grid */}
        <main className="flex-1 min-w-0 min-h-0 p-2 sm:p-4 flex flex-col lg:flex-row gap-3 overflow-hidden">
          {boardOpen ? (
            <>
              <div className="flex-1 min-w-0 min-h-0">
                <Whiteboard
                  selfId={selfId}
                  elements={boardElements}
                  remotePointers={remotePointers}
                  onUpdateElements={handleUpdateBoard}
                  onClearBoard={handleClearBoard}
                  onPointerMove={handleBoardPointer}
                />
              </div>
              <div className="h-32 lg:h-full lg:w-64 shrink-0 flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto">
                {participants.map((p) => (
                  <div key={p.id} className="w-44 lg:w-full h-full lg:h-36 shrink-0">
                    <VideoTile
                      participant={p}
                      stream={p.id === selfId ? localDisplayStream : remoteStreams[p.id] || null}
                      isLocal={p.id === selfId}
                      facingMode={facingMode}
                      volumeBoost={volumeBoost}
                      audioOutputId={selectedOutputId}
                      outputVolume={outputVolume}
                      watermarkEnabled={watermarkEnabled}
                      viewerWatermarkText={viewerWatermarkText}
                    />
                  </div>
                ))}
              </div>
            </>
          ) : screenSharer ? (
            <>
              <div className="flex-1 min-w-0 min-h-0">
                <VideoTile
                  participant={screenSharer}
                  stream={screenSharer.id === selfId ? localDisplayStream : remoteStreams[screenSharer.id] || null}
                  isLocal={screenSharer.id === selfId}
                  facingMode={facingMode}
                  volumeBoost={volumeBoost}
                  audioOutputId={selectedOutputId}
                  outputVolume={outputVolume}
                  watermarkEnabled={watermarkEnabled}
                  viewerWatermarkText={viewerWatermarkText}
                  spotlight
                />
              </div>
              <div className="h-32 lg:h-full lg:w-64 shrink-0 flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto">
                {participants
                  .filter((p) => p.id !== screenSharer.id)
                  .map((p) => (
                    <div key={p.id} className="w-44 lg:w-full h-full lg:h-36 shrink-0">
                      <VideoTile
                        participant={p}
                        stream={p.id === selfId ? localDisplayStream : remoteStreams[p.id] || null}
                        isLocal={p.id === selfId}
                        facingMode={facingMode}
                        volumeBoost={volumeBoost}
                        audioOutputId={selectedOutputId}
                        outputVolume={outputVolume}
                        watermarkEnabled={watermarkEnabled}
                        viewerWatermarkText={viewerWatermarkText}
                      />
                    </div>
                  ))}
              </div>
            </>
          ) : (
            <div className={`flex-1 min-w-0 min-h-0 grid ${gridColsClass} gap-3 place-items-center`}>
              {participants.map((p) => (
                <VideoTile
                  key={p.id}
                  participant={p}
                  stream={p.id === selfId ? localDisplayStream : remoteStreams[p.id] || null}
                  isLocal={p.id === selfId}
                  facingMode={facingMode}
                  canFlipCamera={isMobile || videoDevices.length >= 2}
                  onFlipCamera={handleFlipCamera}
                  volumeBoost={volumeBoost}
                  audioOutputId={selectedOutputId}
                  outputVolume={outputVolume}
                  watermarkEnabled={watermarkEnabled}
                  viewerWatermarkText={viewerWatermarkText}
                />
              ))}
            </div>
          )}
        </main>

        {/* Side Panel (Chat or Security Audit) */}
        {activeSidePanel === 'chat' && (
          <div className="fixed inset-0 z-30 lg:static lg:inset-auto lg:z-auto">
            <ChatPanel
              messages={chatMessages}
              selfId={selfId}
              onSend={handleSendChat}
              onOpenMessage={handleOpenChatMessage}
              onBurnNow={handleBurnChatMessage}
              onClearAll={handleClearAllChat}
              onClose={handleCloseChatPanel}
            />
          </div>
        )}

        {activeSidePanel === 'security' && (
          <div className="fixed inset-0 z-30 lg:static lg:inset-auto lg:z-auto">
            <SecurityPanel
              selfId={selfId}
              isHost={role === 'host'}
              roomLocked={roomLocked}
              safetyNumber={safetyNumber}
              hasCustomPassphrase={Boolean(config.passphrase)}
              watermarkEnabled={watermarkEnabled}
              autoShieldOnAlert={autoShieldOnAlert}
              participants={participants}
              pendingGuests={pendingGuests}
              events={events}
              onToggleLock={() => sendWs({ type: 'host:toggle-lock' })}
              onToggleWatermark={() => setWatermarkEnabled((v) => !v)}
              onToggleAutoShield={() => setAutoShieldOnAlert((v) => !v)}
              onApproveGuest={(guestId) => sendWs({ type: 'host:approve-guest', guestId })}
              onRejectGuest={(guestId) => sendWs({ type: 'host:reject-guest', guestId })}
              onKickParticipant={(targetId) => sendWs({ type: 'host:kick', targetId })}
              onSimulateTestAlert={handleSimulateTestAlert}
              onClose={() => setActiveSidePanel('none')}
            />
          </div>
        )}
      </div>

      {/* Bottom Single-Row Control Bar (Horizontally Scrollable on Mobile) */}
      <footer className="relative border-t border-slate-800/80 bg-[#0B0F17] shrink-0">
        {/* Device Switcher Popover (kept outside scroll container so it never clips) */}
        {deviceMenu && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-40 w-80 max-w-[calc(100vw-2rem)] bg-[#121826] border border-slate-700 rounded-xl p-2 shadow-xl space-y-1">
            <div className="px-2.5 py-1 flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>{deviceMenu === 'audio' ? 'Selecionar microfone' : 'Selecionar câmera'}</span>
              <button
                type="button"
                onClick={() => setDeviceMenu(null)}
                className="text-slate-500 hover:text-slate-200 cursor-pointer"
                aria-label="Fechar menu"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {(deviceMenu === 'audio' ? audioDevices : videoDevices).length === 0 ? (
              <div className="px-2.5 py-2 text-xs text-slate-400">
                {deviceMenu === 'audio'
                  ? 'Nenhum microfone listado ainda.'
                  : 'Nenhuma webcam detectada neste aparelho.'}
              </div>
            ) : (
              (deviceMenu === 'audio' ? audioDevices : videoDevices).map((d, idx) => {
                const isSelected =
                  deviceMenu === 'audio' ? d.deviceId === selectedAudioId : d.deviceId === selectedVideoId;
                return (
                  <button
                    key={d.deviceId || idx}
                    type="button"
                    onClick={() => handleSwitchDevice(deviceMenu, d.deviceId).catch(() => {})}
                    className={`w-full text-left px-2.5 py-2 text-xs rounded-lg truncate cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-blue-600/20 text-blue-300 font-medium'
                        : 'text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">
                      {d.label || `${deviceMenu === 'audio' ? 'Microfone' : 'Câmera'} ${idx + 1}`}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
            <div className="pt-1 mt-1 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setDeviceMenu(null);
                  setMediaSettingsOpen(true);
                }}
                className="w-full text-left px-2.5 py-2 text-xs text-blue-400 hover:bg-slate-800 rounded-lg inline-flex items-center gap-2 font-medium cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Testar áudio, microfone e webcam...
              </button>
            </div>
          </div>
        )}

        <div className="w-full h-16 sm:h-[72px] px-3 sm:px-4 flex items-center justify-start md:justify-center gap-2 overflow-x-auto overflow-y-hidden touch-pan-x no-scrollbar">
          {/* 1. Microphone + always-visible device chevron */}
          <div className="inline-flex items-center rounded-lg overflow-hidden shrink-0">
            <button
              type="button"
              onClick={handleToggleMic}
              aria-label={micEnabled ? 'Desativar microfone' : 'Ativar microfone'}
              className={`h-10 sm:h-11 px-3 sm:px-3.5 inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                micEnabled
                  ? 'bg-[#182032] hover:bg-slate-800 text-slate-100'
                  : 'bg-red-600 hover:bg-red-500 text-white'
              }`}
            >
              {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
              <span className="hidden lg:inline">{micEnabled ? 'Microfone' : 'Mudo'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                refreshMediaDevices();
                setDeviceMenu((m) => (m === 'audio' ? null : 'audio'));
              }}
              aria-label="Escolher ou testar microfone"
              title="Escolher ou testar microfone"
              className="h-10 sm:h-11 px-1.5 bg-[#121826] hover:bg-slate-800 text-slate-300 border-l border-slate-800 cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 2. Camera + always-visible device chevron */}
          <div className="inline-flex items-center rounded-lg overflow-hidden shrink-0">
            <button
              type="button"
              onClick={handleToggleCam}
              aria-label={camEnabled ? 'Desligar câmera' : 'Ligar câmera'}
              className={`h-10 sm:h-11 px-3 sm:px-3.5 inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                camEnabled
                  ? 'bg-[#182032] hover:bg-slate-800 text-slate-100'
                  : 'bg-red-600 hover:bg-red-500 text-white'
              }`}
            >
              {camEnabled ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
              <span className="hidden lg:inline">{camEnabled ? 'Câmera' : 'Sem vídeo'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                refreshMediaDevices();
                setDeviceMenu((m) => (m === 'video' ? null : 'video'));
              }}
              aria-label="Escolher ou testar câmera"
              title="Escolher ou testar câmera"
              className="h-10 sm:h-11 px-1.5 bg-[#121826] hover:bg-slate-800 text-slate-300 border-l border-slate-800 cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 2b. Discord-Style Audio & Video Test / Device Settings */}
          <button
            type="button"
            onClick={() => {
              setDeviceMenu(null);
              refreshMediaDevices();
              setMediaSettingsOpen(true);
            }}
            aria-label="Configurar e testar áudio e vídeo"
            title="Configurar e testar microfone, som e webcam"
            className={`h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              mediaSettingsOpen
                ? 'bg-blue-600 text-white'
                : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden xl:inline">Áudio e Vídeo</span>
          </button>

          {/* 3. Background Blur */}
          <button
            type="button"
            onClick={handleToggleBlur}
            aria-label="Desfocar fundo"
            title="Desfocar fundo"
            className={`h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              blurEnabled
                ? 'bg-blue-600 text-white'
                : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span className="hidden xl:inline">Desfocar</span>
          </button>

          {/* 4. Instant Privacy Shield */}
          <button
            type="button"
            onClick={handleToggleShield}
            aria-label="Escudo de privacidade"
            title="Escudo de privacidade (borra sua câmera imediatamente)"
            className={`h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              shieldActive
                ? 'bg-amber-600 text-white'
                : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
            }`}
          >
            <Shield className="w-4 h-4" />
            <span className="hidden xl:inline">{shieldActive ? 'Escudo ativo' : 'Escudo'}</span>
          </button>

          {/* 5a. Mobile High Volume Boost */}
          {isMobile && (
            <button
              type="button"
              onClick={handleToggleVolumeBoost}
              aria-label="Volume alto"
              title="Volume alto (+10 dB)"
              className={`h-10 sm:h-11 px-3 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                volumeBoost
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Volume2 className="w-4 h-4" />
            </button>
          )}

          {/* 5b. Screen Share (Desktop & supported mobile/tablet browsers) */}
          {typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function' && (
            <button
              type="button"
              onClick={handleToggleScreenShare}
              aria-label={screenSharing ? 'Parar apresentação' : 'Apresentar tela'}
              title={screenSharing ? 'Parar apresentação' : 'Apresentar tela'}
              className={`h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                screenSharing
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
              }`}
            >
              <MonitorUp className="w-4 h-4" />
              <span className="hidden lg:inline">
                {screenSharing ? 'Parar apresentação' : 'Apresentar tela'}
              </span>
            </button>
          )}

          {/* 6. Collaborative Whiteboard */}
          <button
            type="button"
            onClick={() => {
              setBoardOpen((v) => !v);
              setBoardHasUpdates(false);
            }}
            aria-label="Quadro colaborativo"
            className={`relative h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              boardOpen
                ? 'bg-blue-600 text-white'
                : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
            }`}
          >
            <PenTool className="w-4 h-4" />
            <span className="hidden lg:inline">Quadro</span>
            {boardHasUpdates && !boardOpen && (
              <span className="w-2 h-2 rounded-full bg-blue-400" aria-label="Novos desenhos no quadro" />
            )}
          </button>

          {/* 7. Encrypted Chat */}
          <button
            type="button"
            onClick={() => {
              setActiveSidePanel((p) => (p === 'chat' ? 'none' : 'chat'));
              setUnreadChat(0);
            }}
            aria-label="Chat criptografado"
            className={`relative h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeSidePanel === 'chat'
                ? 'bg-blue-600 text-white'
                : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span className="hidden lg:inline">Chat</span>
            {unreadChat > 0 && (
              <span className="font-mono tabular-nums text-[11px] font-semibold text-blue-300">
                {unreadChat}
              </span>
            )}
          </button>

          {/* 8. Security & Device Audit Panel */}
          <button
            type="button"
            onClick={() => {
              setActiveSidePanel((p) => (p === 'security' ? 'none' : 'security'));
              setUnreadSecurityAlerts(0);
            }}
            aria-label="Central de Segurança e Aparelhos"
            className={`relative h-10 sm:h-11 px-3 sm:px-3.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeSidePanel === 'security'
                ? 'bg-blue-600 text-white'
                : unreadSecurityAlerts > 0 || pendingGuests.length > 0
                  ? 'bg-red-950/80 border border-red-500/60 text-red-200'
                  : 'bg-[#182032] hover:bg-slate-800 text-slate-200'
            }`}
          >
            {unreadSecurityAlerts > 0 ? (
              <ShieldAlert className="w-4 h-4 text-red-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            )}
            <span className="hidden lg:inline">Segurança</span>
            {(unreadSecurityAlerts > 0 || pendingGuests.length > 0) && (
              <span className="font-mono tabular-nums text-[11px] font-semibold text-red-300">
                {unreadSecurityAlerts + pendingGuests.length}
              </span>
            )}
          </button>

          {/* 9. Leave Call */}
          <button
            type="button"
            onClick={handleLeaveCall}
            aria-label="Sair da chamada"
            className="h-10 sm:h-11 px-3.5 sm:px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <PhoneOff className="w-4 h-4" />
            <span className="hidden sm:inline">Sair</span>
          </button>
        </div>
      </footer>

      {/* Discord-Style Audio, Microphone & Webcam Settings + Live Test Modal */}
      {mediaSettingsOpen && (
        <MediaSettingsModal
          localStream={rawCameraStreamRef.current}
          audioDevices={audioDevices}
          audioOutputDevices={audioOutputDevices}
          videoDevices={videoDevices}
          selectedAudioId={selectedAudioId}
          selectedOutputId={selectedOutputId}
          selectedVideoId={selectedVideoId}
          micEnabled={micEnabled}
          camEnabled={camEnabled}
          outputVolume={outputVolume}
          onSelectAudioInput={(id) => handleSwitchDevice('audio', id)}
          onSelectAudioOutput={(id) => setSelectedOutputId(id)}
          onSelectVideoInput={(id) => handleSwitchDevice('video', id)}
          onChangeOutputVolume={(vol) => setOutputVolume(vol)}
          onRequestMic={() => handleSwitchDevice('audio', selectedAudioId)}
          onRequestCam={() => handleSwitchDevice('video', selectedVideoId)}
          onRefreshDevices={refreshMediaDevices}
          onClose={() => setMediaSettingsOpen(false)}
        />
      )}
    </div>
  );
}
