import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { apiOrigin } from '../services/api';
import { workspaceService } from '../services/workspaceService';

type CallMode = 'audio' | 'video';
type CallIconName = 'avatar' | 'bluetooth' | 'camera' | 'cameraOff' | 'hangup' | 'hold' | 'leave' | 'mic' | 'micOff' | 'play' | 'speaker' | 'speakerOff';
type JoinResult = { success: boolean; hasPeer?: boolean; callMode?: CallMode; message?: string };
type SessionSignal =
  | { event: 'session:offer' | 'session:answer'; payload: { description: RTCSessionDescriptionInit } }
  | { event: 'session:ice-candidate'; payload: RTCIceCandidateInit };

const callIconPaths: Record<CallIconName, string[]> = {
  avatar: ['M20 21a8 8 0 0 0-16 0', 'M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'],
  bluetooth: ['M7 7l10 10-5 5V2l5 5L7 17'],
  camera: ['M15 10l5-3v10l-5-3', 'M4 6h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z'],
  cameraOff: ['M15 10l5-3v10l-5-3', 'M4 6h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'm3 3 18 18'],
  hangup: ['M2.5 14.5a14 14 0 0 1 19 0l-2.7 3.1-3.4-1.8v-2a11 11 0 0 0-6.8 0v2l-3.4 1.8-2.7-3.1Z'],
  hold: ['M8 5v14', 'M16 5v14'],
  leave: ['M10 17l5-5-5-5', 'M15 12H3', 'M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7'],
  mic: ['M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z', 'M19 10v1a7 7 0 0 1-14 0v-1', 'M12 18v4', 'M8 22h8'],
  micOff: ['M9 9v2a3 3 0 0 0 5.1 2.1', 'M15 9V5a3 3 0 0 0-5.9-.8', 'M19 10v1a7 7 0 0 1-11.8 5', 'M12 18v4', 'M8 22h8', 'm3 3 18 18'],
  play: ['m8 5 12 7-12 7V5Z'],
  speaker: ['M11 5 6 9H3v6h3l5 4V5Z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M18.5 5.5a9 9 0 0 1 0 13'],
  speakerOff: ['M11 5 6 9H3v6h3l5 4V5Z', 'm16 9 5 6', 'm21 9-5 6'],
};

function CallIcon({ name }: { name: CallIconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {callIconPaths[name].map((path) => <path key={path} d={path} />)}
    </svg>
  );
}

function useAudioLevels() {
  const [levels, setLevels] = useState({ local: 0, remote: 0 });
  const [available, setAvailable] = useState(true);
  const streamsRef = useRef<{ local: MediaStream | null; remote: MediaStream | null }>({ local: null, remote: null });
  const audioContextRef = useRef<AudioContext | null>(null);
  const analysersRef = useRef(new Map<MediaStream, AnalyserNode>());
  const intervalRef = useRef<number | null>(null);

  const monitorStreams = useCallback((local: MediaStream | null, remote: MediaStream | null) => {
    streamsRef.current = { local, remote };
    if (typeof AudioContext === 'undefined') {
      setAvailable(false);
      return;
    }

    try {
      const context = audioContextRef.current || new AudioContext();
      audioContextRef.current = context;
      if (context.state === 'suspended') void context.resume().catch(() => setAvailable(false));

      for (const stream of [local, remote]) {
        if (!stream?.getAudioTracks().length || analysersRef.current.has(stream)) continue;
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(stream).connect(analyser);
        analysersRef.current.set(stream, analyser);
      }

      if (intervalRef.current !== null) return;
      intervalRef.current = window.setInterval(() => {
        const readLevel = (stream: MediaStream | null) => {
          const analyser = stream ? analysersRef.current.get(stream) : undefined;
          if (!analyser) return 0;
          const samples = new Uint8Array(analyser.fftSize);
          analyser.getByteTimeDomainData(samples);
          const meanSquare = samples.reduce((sum, sample) => {
            const centered = (sample - 128) / 128;
            return sum + centered * centered;
          }, 0) / samples.length;
          return Math.min(1, Math.sqrt(meanSquare) * 4);
        };
        setLevels({
          local: readLevel(streamsRef.current.local),
          remote: readLevel(streamsRef.current.remote),
        });
      }, 100);
    } catch {
      setAvailable(false);
    }
  }, []);

  useEffect(() => () => {
    if (intervalRef.current !== null) window.clearInterval(intervalRef.current);
    analysersRef.current.forEach((analyser) => analyser.disconnect());
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      void audioContextRef.current.close();
    }
  }, []);

  return { levels, meterAvailable: available, monitorStreams };
}

function VoiceWaveform({ label, level }: { label: string; level: number }) {
  const active = level > 0.035;
  return (
    <div
      className={`voice-waveform${active ? ' is-active' : ''}`}
      role="img"
      aria-label={`${label} audio level ${Math.round(level * 100)} percent`}
    >
      {Array.from({ length: 19 }, (_, index) => {
        const shape = 0.18 + Math.abs(Math.sin((index + 2) * 1.17)) * 0.82;
        const height = active ? 8 + Math.round(level * 68 * shape) : 6 + Math.round(shape * 8);
        return <span key={index} style={{ height: `${height}px` }} />;
      })}
    </div>
  );
}

function CallControlButton({
  icon,
  label,
  onClick,
  active = false,
  danger = false,
  disabled = false,
}: {
  icon: CallIconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`call-icon-button${active ? ' is-active' : ''}${danger ? ' is-danger' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
    >
      <CallIcon name={icon} />
    </button>
  );
}

export default function CallSession({
  appointmentId,
  callMode,
  onClose,
}: {
  appointmentId: number;
  callMode: CallMode;
  onClose: () => void;
}) {
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const remoteAudio = useRef<HTMLAudioElement>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const sessionIdRef = useRef<number | null>(null);
  const queuedCandidates = useRef<RTCIceCandidateInit[]>([]);
  const queuedSignals = useRef<SessionSignal[]>([]);
  const peerJoinedBeforeReady = useRef(false);
  const speakerEnabledRef = useRef(true);
  const onHoldRef = useRef(false);
  const mutedRef = useRef(false);
  const audioOutputDeviceIdRef = useRef('');
  const { levels, meterAvailable, monitorStreams } = useAudioLevels();
  const [status, setStatus] = useState('Preparing your private session…');
  const [error, setError] = useState('');
  const [sessionMode, setSessionMode] = useState<CallMode>(callMode);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [remoteVideoAvailable, setRemoteVideoAvailable] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [audioOutputName, setAudioOutputName] = useState('');
  const [closing, setClosing] = useState(false);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (localVideo.current && streamRef.current) localVideo.current.srcObject = streamRef.current;
    if (remoteVideo.current) {
      if (remoteStreamRef.current) remoteVideo.current.srcObject = remoteStreamRef.current;
      remoteVideo.current.muted = !speakerEnabledRef.current || onHoldRef.current;
      if (remoteStreamRef.current) {
        void remoteVideo.current.play().catch(() => {
          setError('Tap the speaker control to start audio playback.');
        });
      }
    }
    const outputElement = sessionMode === 'video' ? remoteVideo.current : remoteAudio.current;
    if (outputElement && audioOutputDeviceIdRef.current) {
      const element = outputElement as HTMLMediaElement & { setSinkId?: (deviceId: string) => Promise<void> };
      if (element.setSinkId) {
        void element.setSinkId(audioOutputDeviceIdRef.current).catch(() => {
          setError('Could not restore the selected audio output.');
        });
      }
    }
  }, [sessionMode]);

  useEffect(() => {
    if (connectedAt === null) return undefined;
    const updateDuration = () => setElapsedSeconds(Math.floor((Date.now() - connectedAt) / 1000));
    updateDuration();
    const timer = window.setInterval(updateDuration, 1000);
    return () => window.clearInterval(timer);
  }, [connectedAt]);

  const markConnected = useCallback(() => {
    setStatus('Connected');
    setConnectedAt((current) => current ?? Date.now());
  }, []);

  useEffect(() => {
    let disposed = false;

    const makeOffer = async () => {
      const peer = peerRef.current;
      if (!peer || peer.signalingState !== 'stable') return;
      try {
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        socketRef.current?.emit('session:offer', { description: offer });
      } catch {
        setError('Could not start the media connection.');
      }
    };

    const handleSignal = async (signal: SessionSignal) => {
      const peer = peerRef.current;
      if (!peer) {
        queuedSignals.current.push(signal);
        return;
      }
      try {
        if (signal.event === 'session:offer') {
          await peer.setRemoteDescription(signal.payload.description);
          for (const candidate of queuedCandidates.current) await peer.addIceCandidate(candidate);
          queuedCandidates.current = [];
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          socketRef.current?.emit('session:answer', { description: answer });
        } else if (signal.event === 'session:answer') {
          await peer.setRemoteDescription(signal.payload.description);
          for (const candidate of queuedCandidates.current) await peer.addIceCandidate(candidate);
          queuedCandidates.current = [];
        } else if (signal.event === 'session:ice-candidate') {
          if (peer.remoteDescription) await peer.addIceCandidate(signal.payload);
          else queuedCandidates.current.push(signal.payload);
        }
      } catch {
        setError(signal.event === 'session:ice-candidate'
          ? 'A network route could not be added.'
          : 'Could not negotiate the media connection.');
      }
    };

    const start = async () => {
      try {
        const session = await workspaceService.createSession(appointmentId);
        if (disposed) return;
        sessionIdRef.current = session.sessionId;

        const socket = io(apiOrigin, { withCredentials: true, transports: ['websocket', 'polling'] });
        socketRef.current = socket;
        socket.on('connect_error', (connectError) => setError(connectError.message || 'Could not connect to session signaling.'));
        socket.on('session:peer-joined', () => {
          if (!peerRef.current) {
            peerJoinedBeforeReady.current = true;
            return;
          }
          void makeOffer();
        });
        socket.on('session:peer-left', () => setStatus('The other participant left the session.'));
        socket.on('session:ended', () => setStatus('The session has ended.'));
        socket.on('session:mode', (payload: { callMode: CallMode }) => {
          if (payload.callMode === 'video') {
            setSessionMode('video');
            setCameraOff(!streamRef.current?.getVideoTracks().length);
          }
        });
        socket.on('session:offer', (payload: { description: RTCSessionDescriptionInit }) => {
          void handleSignal({ event: 'session:offer', payload });
        });
        socket.on('session:answer', (payload: { description: RTCSessionDescriptionInit }) => {
          void handleSignal({ event: 'session:answer', payload });
        });
        socket.on('session:ice-candidate', (payload: RTCIceCandidateInit) => {
          void handleSignal({ event: 'session:ice-candidate', payload });
        });

        const joined = await new Promise<JoinResult>((resolve, reject) => {
          let settled = false;
          const onConnectError = (connectError: Error) => {
            if (settled) return;
            settled = true;
            reject(connectError);
          };
          const joinRoom = () => {
            socket.emit('session:join', { appointmentId, callMode }, (result: JoinResult) => {
              if (settled) return;
              settled = true;
              if (!result.success) reject(new Error(result.message || 'You cannot join this session.'));
              else resolve(result);
            });
          };
          socket.once('connect_error', onConnectError);
          if (socket.connected) joinRoom();
          else socket.once('connect', joinRoom);
        });
        if (disposed) return;

        const agreedMode = joined.callMode || callMode;
        setSessionMode(agreedMode);
        if (agreedMode !== callMode) {
          setStatus(`The other participant started a ${agreedMode === 'audio' ? 'voice' : 'video'} session. Joining it…`);
        } else {
          setStatus(joined.hasPeer ? 'Connecting to the other participant…' : 'Waiting for the other participant…');
        }

        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('This browser does not support microphone and camera access.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            autoGainControl: { ideal: true },
            echoCancellation: { ideal: true },
            noiseSuppression: { ideal: true },
            sampleRate: { ideal: 48000 },
          },
          video: agreedMode === 'video',
        });
        if (disposed) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        stream.getAudioTracks().forEach((track) => {
          track.enabled = !mutedRef.current && !onHoldRef.current;
        });
        monitorStreams(stream, remoteStreamRef.current);
        if (localVideo.current) localVideo.current.srcObject = stream;

        const peer = new RTCPeerConnection({ iceServers: session.iceServers });
        peerRef.current = peer;
        stream.getTracks().forEach((track) => peer.addTrack(track, stream));
        peer.ontrack = (event) => {
          if (!event.streams[0]) return;
          remoteStreamRef.current = event.streams[0];
          monitorStreams(streamRef.current, event.streams[0]);
          if (event.track.kind === 'video') {
            setRemoteVideoAvailable(true);
            event.track.addEventListener('ended', () => setRemoteVideoAvailable(false), { once: true });
            setSessionMode('video');
            if (remoteVideo.current) {
              remoteVideo.current.srcObject = event.streams[0];
              remoteVideo.current.muted = !speakerEnabledRef.current || onHoldRef.current;
              void remoteVideo.current.play().catch(() => {
                setError('Tap the speaker control to start audio playback.');
              });
            }
          } else if (remoteVideo.current) {
            remoteVideo.current.srcObject = event.streams[0];
            remoteVideo.current.muted = !speakerEnabledRef.current || onHoldRef.current;
            void remoteVideo.current.play().catch(() => {
              setError('Tap the speaker control to start audio playback.');
            });
          } else if (remoteAudio.current) {
            remoteAudio.current.srcObject = event.streams[0];
            remoteAudio.current.muted = !speakerEnabledRef.current || onHoldRef.current;
            void remoteAudio.current.play().catch(() => {
              setError('Tap the speaker control to start audio playback.');
            });
          }
          markConnected();
        };
        peer.onicecandidate = (event) => {
          if (event.candidate) socket.emit('session:ice-candidate', event.candidate.toJSON());
        };
        peer.onconnectionstatechange = () => {
          if (peer.connectionState === 'connected') markConnected();
          if (peer.connectionState === 'failed') setError('Could not establish a media connection. Check your network or TURN configuration.');
          if (peer.connectionState === 'disconnected') setStatus('Connection interrupted');
        };

        const signals = queuedSignals.current;
        queuedSignals.current = [];
        for (const signal of signals) await handleSignal(signal);
        if (peerJoinedBeforeReady.current) {
          peerJoinedBeforeReady.current = false;
          await makeOffer();
        }
      } catch (startError) {
        socketRef.current?.emit('session:leave');
        socketRef.current?.disconnect();
        peerRef.current?.close();
        peerRef.current = null;
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        const apiMessage = (startError as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
        setError(typeof apiMessage === 'string'
          ? apiMessage
          : (startError as Error).message || 'Could not prepare your session. Check camera and microphone permissions.');
        setStatus('Unable to join');
      }
    };

    void start();
    return () => {
      disposed = true;
      socketRef.current?.emit('session:leave');
      socketRef.current?.disconnect();
      peerRef.current?.close();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [appointmentId, callMode, markConnected, monitorStreams]);

  const toggleMicrophone = () => {
    const next = !muted;
    mutedRef.current = next;
    streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next && !onHold; });
    setMuted(next);
  };

  const toggleHold = () => {
    const next = !onHold;
    onHoldRef.current = next;
    streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next && !muted; });
    const remoteAudioMuted = next || !speakerEnabledRef.current;
    if (remoteAudio.current) remoteAudio.current.muted = remoteAudioMuted;
    if (remoteVideo.current) remoteVideo.current.muted = remoteAudioMuted;
    setOnHold(next);
    setStatus(next ? 'On hold' : peerRef.current?.connectionState === 'connected' ? 'Connected' : 'Connecting…');
  };

  const toggleSpeaker = () => {
    const next = !speakerEnabled;
    speakerEnabledRef.current = next;
    if (remoteAudio.current) remoteAudio.current.muted = !next || onHold;
    if (remoteVideo.current) remoteVideo.current.muted = !next || onHold;
    const outputElement = sessionMode === 'video' ? remoteVideo.current : remoteAudio.current;
    if (next && outputElement) {
      void outputElement.play().catch(() => {
        setError('Audio playback is blocked. Check your browser audio permissions.');
      });
    }
    setSpeakerEnabled(next);
  };

  const chooseBluetoothOutput = async () => {
    const mediaDevices = navigator.mediaDevices as MediaDevices & {
      selectAudioOutput?: () => Promise<MediaDeviceInfo>;
    };
    if (!mediaDevices.selectAudioOutput) {
      setError('Bluetooth audio selection is not supported in this browser. Choose an output in your device settings.');
      return;
    }

    try {
      const device = await mediaDevices.selectAudioOutput();
      const mediaElements = [remoteAudio.current, remoteVideo.current];
      for (const element of mediaElements) {
        if (!element) continue;
        const outputElement = element as HTMLMediaElement & { setSinkId?: (deviceId: string) => Promise<void> };
        if (!outputElement.setSinkId) {
          throw new Error('This browser cannot switch the call audio output.');
        }
        await outputElement.setSinkId(device.deviceId);
      }
      audioOutputDeviceIdRef.current = device.deviceId;
      setAudioOutputName(device.label || 'Selected audio device');
      setError('');
    } catch (outputError) {
      setError((outputError as Error).message || 'Could not change the call audio output.');
    }
  };

  const switchToVideo = async () => {
    try {
      const peer = peerRef.current;
      const stream = streamRef.current;
      if (!peer || !stream) throw new Error('Wait until the call is ready before switching to video.');
      const cameraStream = await navigator.mediaDevices.getUserMedia({ video: true });
      const videoTracks = cameraStream.getVideoTracks();
      if (!videoTracks.length) {
        cameraStream.getTracks().forEach((track) => track.stop());
        throw new Error('No camera is available for this call.');
      }
      for (const track of videoTracks) {
        stream.addTrack(track);
        peer.addTrack(track, stream);
      }
      if (localVideo.current) localVideo.current.srcObject = stream;
      setCameraOff(false);
      setSessionMode('video');
      socketRef.current?.emit('session:mode', { callMode: 'video' });
      await makeCallOffer(peer);
    } catch (videoError) {
      setError((videoError as Error).message || 'Could not enable video. Check camera permissions.');
    }
  };

  const toggleCamera = async () => {
    const next = !cameraOff;
    const stream = streamRef.current;
    const peer = peerRef.current;
    const tracks = stream?.getVideoTracks() || [];
    if (next || tracks.length) {
      tracks.forEach((track) => { track.enabled = !next; });
      setCameraOff(next);
      return;
    }
    if (!stream || !peer) return;
    try {
      const cameraStream = await navigator.mediaDevices.getUserMedia({ video: true });
      const videoTracks = cameraStream.getVideoTracks();
      if (!videoTracks.length) {
        cameraStream.getTracks().forEach((track) => track.stop());
        throw new Error('No camera is available for this call.');
      }
      for (const track of videoTracks) {
        stream.addTrack(track);
        peer.addTrack(track, stream);
      }
      if (localVideo.current) localVideo.current.srcObject = stream;
      setCameraOff(false);
      await makeCallOffer(peer);
    } catch (cameraError) {
      setError((cameraError as Error).message || 'Could not enable your camera.');
    }
  };

  const makeCallOffer = async (peer: RTCPeerConnection) => {
    if (peer.signalingState !== 'stable') {
      const retryWhenStable = () => {
        if (peer.signalingState === 'stable') {
          peer.removeEventListener('signalingstatechange', retryWhenStable);
          void makeCallOffer(peer);
        }
      };
      peer.addEventListener('signalingstatechange', retryWhenStable);
      return;
    }
    try {
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      socketRef.current?.emit('session:offer', { description: offer });
    } catch {
      setError('Could not update the media connection.');
    }
  };

  const leave = async (endSession: boolean) => {
    if (closing) return;
    setClosing(true);
    if (endSession && sessionIdRef.current) {
      try { await workspaceService.endSession(sessionIdRef.current); } catch { setError('The call ended, but the session record could not be updated.'); }
      socketRef.current?.emit('session:ended');
    }
    socketRef.current?.emit('session:leave');
    socketRef.current?.disconnect();
    peerRef.current?.close();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    onClose();
  };

  const durationLabel = `${Math.floor(elapsedSeconds / 60).toString().padStart(2, '0')}:${(elapsedSeconds % 60).toString().padStart(2, '0')}`;

  return (
    <div className="call-overlay" role="dialog" aria-modal="true" aria-label={`${sessionMode === 'audio' ? 'Voice' : 'Video'} counselling session`}>
      <section className={`call-window ${sessionMode === 'audio' ? 'voice-call-window' : 'video-call-window'}`}>
        <header className="call-header">
          <div className="call-header-copy">
            <p className="workspace-eyebrow">PRIVATE {sessionMode === 'audio' ? 'VOICE' : 'VIDEO'} SESSION</p>
            <h2>Tele-counselling</h2>
            <p className="call-status" role="status">
              <span className={`call-status-dot${status === 'Connected' ? ' is-connected' : ''}`} />
              {status}
            </p>
          </div>
          <div className="call-header-actions">
            <span className="call-duration" aria-label={`Call duration ${durationLabel}`}>{connectedAt === null ? '--:--' : durationLabel}</span>
            <CallControlButton icon="leave" label="Leave call without ending the session" onClick={() => void leave(false)} disabled={closing} />
          </div>
        </header>
        {error && <p className="workspace-alert error call-error" role="alert">{error}</p>}
        {sessionMode === 'video' ? (
          <div className="call-videos">
            <div className="video-frame remote-frame">
              <video ref={remoteVideo} autoPlay playsInline aria-label="Counselling participant" />
              {!remoteVideoAvailable && <div className="video-placeholder"><CallIcon name="avatar" /><span>Waiting for participant video</span></div>}
              <span>Other participant</span>
            </div>
            <div className="video-frame local-frame">
              <video ref={localVideo} autoPlay playsInline muted aria-label="Your camera preview" />
              {cameraOff && <div className="video-placeholder"><CallIcon name="avatar" /><span>Camera off</span></div>}
              <span>You</span>
            </div>
          </div>
        ) : (
          <div className="voice-call-panel">
            <div className={`call-avatar${levels.remote > 0.035 ? ' is-speaking' : ''}`} aria-hidden="true">
              <CallIcon name="avatar" />
            </div>
            <h3>Tele-counselling</h3>
            <p className="call-participant-label">Private voice call</p>
            <div className="call-voice-activity">
              <div className="call-wave-row">
                <span>Your microphone</span>
                <VoiceWaveform label="Your microphone" level={levels.local} />
              </div>
              <div className="call-wave-row">
                <span>Other participant</span>
                <VoiceWaveform label="Other participant" level={levels.remote} />
              </div>
            </div>
            {!meterAvailable && <p className="call-meter-note">Voice activity display is unavailable in this browser.</p>}
            <audio ref={remoteAudio} className="call-audio-source" autoPlay playsInline aria-label="Other participant audio" />
          </div>
        )}
        <footer className="call-controls">
          <CallControlButton
            icon={muted || onHold ? 'micOff' : 'mic'}
            label={muted ? 'Unmute microphone' : 'Mute microphone'}
            onClick={toggleMicrophone}
            active={muted || onHold}
            disabled={closing}
          />
          <CallControlButton
            icon={onHold ? 'play' : 'hold'}
            label={onHold ? 'Resume call' : 'Hold call'}
            onClick={toggleHold}
            active={onHold}
            disabled={closing}
          />
          <CallControlButton
            icon="bluetooth"
            label={audioOutputName ? `Audio output: ${audioOutputName}` : 'Choose Bluetooth audio output'}
            onClick={() => void chooseBluetoothOutput()}
            active={Boolean(audioOutputName)}
            disabled={closing}
          />
          <CallControlButton
            icon={speakerEnabled ? 'speaker' : 'speakerOff'}
            label={speakerEnabled ? 'Speaker on' : 'Speaker off'}
            onClick={toggleSpeaker}
            active={!speakerEnabled}
            disabled={closing}
          />
          {sessionMode === 'audio' && (
            <CallControlButton
              icon="camera"
              label="Switch to video"
              onClick={() => void switchToVideo()}
              disabled={status !== 'Connected' || closing}
            />
          )}
          {sessionMode === 'video' && (
            <CallControlButton
              icon={cameraOff ? 'cameraOff' : 'camera'}
              label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
              onClick={() => void toggleCamera()}
              active={cameraOff}
              disabled={closing}
            />
          )}
          <CallControlButton icon="hangup" label="End session" onClick={() => void leave(true)} danger disabled={closing} />
        </footer>
        {audioOutputName && <p className="call-audio-output">Audio output: {audioOutputName}</p>}
        <p className="call-privacy">Peer-to-peer audio and video are not recorded.</p>
      </section>
    </div>
  );
}