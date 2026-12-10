import { useEffect, useRef, useState } from 'react';
import {
  Hand,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  MousePointerClick,
  Phone,
  PhoneIncoming,
  PhoneOff,
  ShieldAlert,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { isDesktopApp } from '../rtc/desktopBridge';
import { voiceCallManager } from '../rtc/voiceCallManager';
import { useCallStore } from '../store/useCallStore';
import { getAvatarGradient, getInitials } from '../utils/avatar';

function computeNormalizedVideoCoords(
  video: HTMLVideoElement,
  clientX: number,
  clientY: number
): { x: number; y: number } | null {
  const rect = video.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  const vw = video.videoWidth || rect.width;
  const vh = video.videoHeight || rect.height;
  const videoRatio = vw / vh;
  const boxRatio = rect.width / rect.height;

  let renderW = rect.width;
  let renderH = rect.height;
  let offsetX = 0;
  let offsetY = 0;

  // Account for object-contain letterbox bars
  if (videoRatio > boxRatio) {
    renderH = rect.width / videoRatio;
    offsetY = (rect.height - renderH) / 2;
  } else {
    renderW = rect.height * videoRatio;
    offsetX = (rect.width - renderW) / 2;
  }

  const x = (clientX - rect.left - offsetX) / renderW;
  const y = (clientY - rect.top - offsetY) / renderH;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

function mapMouseButton(button: number): 'left' | 'middle' | 'right' {
  if (button === 1) return 'middle';
  if (button === 2) return 'right';
  return 'left';
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CallOverlay() {
  const status = useCallStore((s) => s.status);
  const mediaType = useCallStore((s) => s.mediaType);
  const peer = useCallStore((s) => s.peer);
  const muted = useCallStore((s) => s.muted);
  const videoEnabled = useCallStore((s) => s.videoEnabled);
  const screenSharing = useCallStore((s) => s.screenSharing);
  const remoteVideoEnabled = useCallStore((s) => s.remoteVideoEnabled);
  const remoteScreenSharing = useCallStore((s) => s.remoteScreenSharing);
  const controlState = useCallStore((s) => s.controlState);
  const localVideoStream = useCallStore((s) => s.localVideoStream);
  const remoteStream = useCallStore((s) => s.remoteStream);
  const connectedAt = useCallStore((s) => s.connectedAt);
  const notice = useCallStore((s) => s.notice);

  const acceptCall = useCallStore((s) => s.acceptCall);
  const rejectCall = useCallStore((s) => s.rejectCall);
  const endCall = useCallStore((s) => s.endCall);
  const toggleMute = useCallStore((s) => s.toggleMute);
  const toggleCamera = useCallStore((s) => s.toggleCamera);
  const toggleScreenShare = useCallStore((s) => s.toggleScreenShare);
  const requestControl = useCallStore((s) => s.requestControl);
  const respondControl = useCallStore((s) => s.respondControl);
  const revokeControl = useCallStore((s) => s.revokeControl);
  const sendControlInput = useCallStore((s) => s.sendControlInput);
  const clearNotice = useCallStore((s) => s.clearNotice);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [ringSilenced, setRingSilenced] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const lastMoveSentRef = useRef<number>(0);

  const peerName = peer?.displayName ?? peer?.username ?? 'Teammate';
  const peerSeed = peer?.id ?? peerName;
  const hasRemoteVisual = remoteVideoEnabled || remoteScreenSharing;
  const hasLocalVisual = videoEnabled || screenSharing;
  const showVideoStage =
    (status === 'outgoing' || status === 'connecting' || status === 'connected') &&
    (mediaType === 'VIDEO' || hasLocalVisual || hasRemoteVisual);

  // Auto-expand when remote peer starts screen sharing so code/docs are readable
  useEffect(() => {
    if (remoteScreenSharing) {
      setExpanded(true);
    }
  }, [remoteScreenSharing]);

  useEffect(() => {
    if (status === 'idle') {
      setExpanded(false);
    }
  }, [status]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, showVideoStage, expanded, hasRemoteVisual]);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localVideoStream;
    }
  }, [localVideoStream, showVideoStage, expanded, hasLocalVisual]);

  useEffect(() => {
    if (status !== 'incoming') {
      setRingSilenced(false);
      document.title = 'Open-Connect';
      return;
    }
    let toggle = false;
    const id = window.setInterval(() => {
      toggle = !toggle;
      document.title = toggle
        ? `📞 ${peerName} (${mediaType === 'VIDEO' ? 'Video' : 'Voice'} call)...`
        : 'Open-Connect';
    }, 900);
    return () => {
      clearInterval(id);
      document.title = 'Open-Connect';
    };
  }, [status, peerName, mediaType]);

  useEffect(() => {
    if (status !== 'connected' || !connectedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - connectedAt) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [status, connectedAt]);

  useEffect(() => {
    const onUnload = () => {
      if (useCallStore.getState().status !== 'idle') {
        useCallStore.getState().endCall();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  const statusLabel =
    status === 'outgoing'
      ? 'Calling...'
      : status === 'connecting'
        ? 'Connecting...'
        : formatDuration(elapsedSec);

  return (
    <>
      {/* Transient Status Toast */}
      {notice && (
        <div className="fixed top-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-800 shadow-xl dark:border-white/[0.1] dark:bg-[#1E2029] dark:text-zinc-100">
          <PhoneOff className="h-3.5 w-3.5 text-zinc-400" />
          <span>{notice}</span>
          <button
            type="button"
            onClick={clearNotice}
            className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Incoming Call Card */}
      {status === 'incoming' && (
        <div className="fixed top-5 right-5 z-50 w-80 overflow-hidden rounded-2xl border border-emerald-500/30 bg-white p-4 shadow-2xl dark:bg-[#1A1C23]">
          <div className="flex items-center gap-3">
            <div className="relative shrink-0">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br text-sm font-semibold text-white ${getAvatarGradient(
                  peerSeed
                )}`}
              >
                {getInitials(peerName)}
              </div>
              <span className="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-white dark:ring-[#1A1C23]">
                {mediaType === 'VIDEO' ? (
                  <Video className="h-2.5 w-2.5 animate-pulse" />
                ) : (
                  <PhoneIncoming className="h-2.5 w-2.5 animate-pulse" />
                )}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{peerName}</div>
              <div className="text-xs text-emerald-600 dark:text-emerald-400">
                {mediaType === 'VIDEO' ? 'Incoming video call...' : 'Incoming voice call...'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (ringSilenced) {
                  voiceCallManager.startRingtone('incoming');
                  setRingSilenced(false);
                } else {
                  voiceCallManager.stopRingtone();
                  setRingSilenced(true);
                }
              }}
              title={ringSilenced ? 'Unmute ringtone' : 'Silence ringtone'}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
            >
              {ringSilenced ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={rejectCall}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-red-500/12 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-500/20 dark:text-red-400"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              <span>Decline</span>
            </button>
            <button
              type="button"
              onClick={() => void acceptCall()}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white shadow-sm shadow-emerald-500/25 transition hover:bg-emerald-500"
            >
              {mediaType === 'VIDEO' ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
              <span>Accept</span>
            </button>
          </div>
        </div>
      )}

      {/* Video & Screen Share Stage (Compact PiP or Expanded Theater) */}
      {showVideoStage && (
        <div
          className={`fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0D0E12] text-white shadow-2xl transition-all ${
            expanded ? 'inset-5' : 'right-5 bottom-20 h-[300px] w-[420px]'
          }`}
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between bg-black/40 px-4 py-2.5 backdrop-blur-sm">
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`h-2 w-2 rounded-full ${
                  status === 'connected' ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'
                }`}
              />
              <span className="font-semibold">{peerName}</span>
              <span className="text-zinc-400">· {statusLabel}</span>
              {remoteScreenSharing && (
                <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                  Sharing screen
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {/* Viewer Request / Release Control button */}
              {remoteScreenSharing && controlState === 'none' && (
                <button
                  type="button"
                  onClick={requestControl}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-indigo-500"
                >
                  <Hand className="h-3.5 w-3.5" />
                  <span>Request Control</span>
                </button>
              )}
              {controlState === 'requested_by_me' && (
                <span className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                  Waiting for approval...
                </span>
              )}
              {controlState === 'controlling' && (
                <button
                  type="button"
                  onClick={() => revokeControl('RELEASED')}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-500"
                >
                  <MousePointerClick className="h-3.5 w-3.5" />
                  <span>Controlling · Release</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                title={expanded ? 'Minimize to corner' : 'Expand video'}
                className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
              >
                {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Host Incoming Control Request Banner */}
          {controlState === 'requested_by_peer' && (
            <div className="flex items-center justify-between gap-3 bg-indigo-600/95 px-4 py-2 text-xs text-white">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  <strong>{peerName}</strong> is requesting control of your mouse &amp; keyboard
                  {!isDesktopApp() && ' (requires Desktop App)'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void respondControl(false)}
                  className="rounded-lg bg-black/25 px-2.5 py-1 text-[11px] font-medium hover:bg-black/40"
                >
                  Deny
                </button>
                <button
                  type="button"
                  onClick={() => void respondControl(true)}
                  className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                >
                  Allow
                </button>
              </div>
            </div>
          )}

          {/* Host Active Remote Control Panic Banner */}
          {controlState === 'controlled' && (
            <div className="flex items-center justify-between gap-3 bg-red-600 px-4 py-2 text-xs text-white">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 animate-pulse" />
                <span>
                  <strong>{peerName}</strong> is controlling your PC · Press <strong>Ctrl+Shift+Esc</strong> to stop
                </span>
              </div>
              <button
                type="button"
                onClick={() => revokeControl('REVOKED')}
                className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
              >
                Stop Control
              </button>
            </div>
          )}

          {/* Video Canvas */}
          <div
            tabIndex={controlState === 'controlling' ? 0 : -1}
            onKeyDown={(e) => {
              if (controlState !== 'controlling') return;
              e.preventDefault();
              sendControlInput({ t: 'key', action: 'down', code: e.code, key: e.key });
            }}
            onKeyUp={(e) => {
              if (controlState !== 'controlling') return;
              e.preventDefault();
              sendControlInput({ t: 'key', action: 'up', code: e.code, key: e.key });
            }}
            className={`relative flex flex-1 items-center justify-center overflow-hidden bg-[#111216] outline-none ${
              controlState === 'controlling' ? 'cursor-crosshair ring-2 ring-inset ring-emerald-500/50' : ''
            }`}
          >
            {hasRemoteVisual && remoteStream ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                onMouseMove={(e) => {
                  if (controlState !== 'controlling' || !remoteVideoRef.current) return;
                  const now = performance.now();
                  if (now - lastMoveSentRef.current < 16) return; // ~60 Hz throttle
                  lastMoveSentRef.current = now;
                  const pos = computeNormalizedVideoCoords(remoteVideoRef.current, e.clientX, e.clientY);
                  if (pos) sendControlInput({ t: 'move', x: pos.x, y: pos.y });
                }}
                onMouseDown={(e) => {
                  if (controlState !== 'controlling' || !remoteVideoRef.current) return;
                  e.currentTarget.parentElement?.focus();
                  const pos = computeNormalizedVideoCoords(remoteVideoRef.current, e.clientX, e.clientY);
                  if (pos) sendControlInput({ t: 'down', btn: mapMouseButton(e.button), x: pos.x, y: pos.y });
                }}
                onMouseUp={(e) => {
                  if (controlState !== 'controlling' || !remoteVideoRef.current) return;
                  const pos = computeNormalizedVideoCoords(remoteVideoRef.current, e.clientX, e.clientY);
                  if (pos) sendControlInput({ t: 'up', btn: mapMouseButton(e.button), x: pos.x, y: pos.y });
                }}
                onContextMenu={(e) => {
                  if (controlState === 'controlling') e.preventDefault();
                }}
                onWheel={(e) => {
                  if (controlState !== 'controlling') return;
                  sendControlInput({ t: 'wheel', dx: Math.round(e.deltaX), dy: Math.round(e.deltaY) });
                }}
                className={`h-full w-full ${remoteScreenSharing ? 'object-contain bg-black' : 'object-cover'}`}
              />
            ) : (
              <div className="flex flex-col items-center gap-2">
                <div
                  className={`flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br text-lg font-semibold text-white shadow-lg ${getAvatarGradient(
                    peerSeed
                  )}`}
                >
                  {getInitials(peerName)}
                </div>
                <span className="text-xs text-zinc-400">
                  {status === 'connected' ? 'Camera off' : statusLabel}
                </span>
              </div>
            )}

            {/* Self-View Corner Preview */}
            {hasLocalVisual && localVideoStream && (
              <div
                className={`absolute right-3 bottom-3 overflow-hidden rounded-xl border border-white/15 bg-black shadow-xl ${
                  expanded ? 'h-36 w-56' : 'h-20 w-32'
                }`}
              >
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full ${
                    screenSharing ? 'object-contain' : 'object-cover -scale-x-100'
                  }`}
                />
                {screenSharing && (
                  <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-medium text-indigo-300">
                    Your screen
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Control Dock */}
          <div className="flex items-center justify-center gap-2.5 bg-black/50 px-4 py-3 backdrop-blur-sm">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute mic' : 'Mute mic'}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                muted ? 'bg-amber-500/25 text-amber-300' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleCamera()}
              title={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                videoEnabled ? 'bg-indigo-600 text-white hover:bg-indigo-500' : 'bg-white/10 text-zinc-300 hover:bg-white/20'
              }`}
            >
              {videoEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleScreenShare()}
              title={screenSharing ? 'Stop sharing screen' : 'Share screen'}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                screenSharing ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'bg-white/10 text-zinc-300 hover:bg-white/20'
              }`}
            >
              {screenSharing ? <MonitorOff className="h-4 w-4" /> : <MonitorUp className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={endCall}
              title="Hang up"
              className="flex h-10 w-12 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm shadow-red-500/30 transition hover:bg-red-500"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Compact Audio-Only Floating Bar */}
      {!showVideoStage && (status === 'outgoing' || status === 'connecting' || status === 'connected') && (
        <div className="fixed right-5 bottom-20 z-50 flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white/95 px-4 py-2.5 shadow-2xl backdrop-blur-md dark:border-white/[0.1] dark:bg-[#1A1C23]/95">
          <div className="relative shrink-0">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(
                peerSeed
              )}`}
            >
              {getInitials(peerName)}
            </div>
            {status === 'connected' && (
              <span className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#1A1C23]" />
            )}
          </div>

          <div className="min-w-[105px]">
            <div className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">{peerName}</div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{statusLabel}</div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                muted
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-200 dark:hover:bg-white/[0.12]'
              }`}
            >
              {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleCamera()}
              title="Turn camera on"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 transition hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-200 dark:hover:bg-white/[0.12]"
            >
              <Video className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => void toggleScreenShare()}
              title="Share screen"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 transition hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-200 dark:hover:bg-white/[0.12]"
            >
              <MonitorUp className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={endCall}
              title="Hang up"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm shadow-red-500/25 transition hover:bg-red-500"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
