import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  EyeOff,
  Hand,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  MousePointerClick,
  PanelTopClose,
  Phone,
  PhoneIncoming,
  PhoneOff,
  Search,
  ShieldAlert,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { UserSummary } from '../api/types';
import { isDesktopApp } from '../rtc/desktopBridge';
import { voiceCallManager } from '../rtc/voiceCallManager';
import { useCallStore } from '../store/useCallStore';
import { useChatStore } from '../store/useChatStore';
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
  const systemAudioActive = useCallStore((s) => s.systemAudioActive);
  const systemAudioMuted = useCallStore((s) => s.systemAudioMuted);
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
  const toggleSystemAudio = useCallStore((s) => s.toggleSystemAudio);
  const toggleCamera = useCallStore((s) => s.toggleCamera);
  const toggleScreenShare = useCallStore((s) => s.toggleScreenShare);
  const requestControl = useCallStore((s) => s.requestControl);
  const respondControl = useCallStore((s) => s.respondControl);
  const revokeControl = useCallStore((s) => s.revokeControl);
  const sendControlInput = useCallStore((s) => s.sendControlInput);
  const escalateCall = useCallStore((s) => s.escalateCall);
  const clearNotice = useCallStore((s) => s.clearNotice);
  const currentUser = useChatStore((s) => s.user);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [ringSilenced, setRingSilenced] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [stageHidden, setStageHidden] = useState(false);
  const [controlsHidden, setControlsHidden] = useState(false);
  const [addParticipantOpen, setAddParticipantOpen] = useState(false);
  const [addParticipantQuery, setAddParticipantQuery] = useState('');
  const [addParticipantResults, setAddParticipantResults] = useState<UserSummary[]>([]);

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
      setStageHidden(false);
      setExpanded(true);
    }
  }, [remoteScreenSharing]);

  // Auto-collapse presenter PiP into the slim Teams-style top bar when YOU start sharing your screen
  useEffect(() => {
    if (screenSharing && !remoteScreenSharing && !expanded) {
      setStageHidden(true);
    }
  }, [screenSharing, remoteScreenSharing, expanded]);

  useEffect(() => {
    if (status === 'idle') {
      setExpanded(false);
      setStageHidden(false);
      setControlsHidden(false);
      setAddParticipantOpen(false);
      setAddParticipantQuery('');
      setAddParticipantResults([]);
    }
  }, [status]);

  useEffect(() => {
    if (!addParticipantOpen) return;
    const trimmed = addParticipantQuery.trim();
    if (!trimmed) {
      setAddParticipantResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .searchUsers(trimmed)
        .then((users) => {
          setAddParticipantResults(
            users.filter((u) => u.id !== currentUser?.id && u.id !== peer?.id)
          );
        })
        .catch(() => setAddParticipantResults([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [addParticipantOpen, addParticipantQuery, currentUser?.id, peer?.id]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, showVideoStage, expanded, stageHidden, hasRemoteVisual]);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localVideoStream;
    }
  }, [localVideoStream, showVideoStage, expanded, stageHidden, hasLocalVisual]);

  useEffect(() => {
    if (status !== 'incoming') {
      setRingSilenced(false);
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

  // Capture keyboard reliably on window whenever controlling the remote PC (immune to button/overlay focus loss)
  useEffect(() => {
    if (controlState !== 'controlling' || stageHidden) return;

    const isLocalTextInput = (el: Element | null) => {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable;
    };

    const isModifierKey = (key: string) =>
      key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta';

    const onKeyDown = (e: KeyboardEvent) => {
      if (isLocalTextInput(document.activeElement)) return;
      if (e.repeat && isModifierKey(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      sendControlInput({ t: 'key', action: 'down', code: e.code, key: e.key });
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isLocalTextInput(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      sendControlInput({ t: 'key', action: 'up', code: e.code, key: e.key });
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [controlState, stageHidden, sendControlInput]);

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

      {/* Teams-style Slim Top Floating Bar when video stage is hidden */}
      {showVideoStage && stageHidden && (
        <div className="fixed top-2.5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/15 bg-[#12141B]/95 px-3 py-1.5 text-xs text-white shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-2 pr-1">
            <span
              className={`h-2 w-2 rounded-full ${
                controlState === 'controlled'
                  ? 'bg-red-500 animate-pulse'
                  : screenSharing
                    ? 'bg-emerald-500 animate-pulse'
                    : 'bg-emerald-500'
              }`}
            />
            <span className="max-w-[140px] truncate font-semibold">
              {screenSharing ? 'Sharing screen' : peerName}
            </span>
            <span className="text-[11px] text-zinc-400">{statusLabel}</span>
          </div>

          {controlState === 'requested_by_peer' && (
            <div className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-2.5 py-1 text-[11px]">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span className="font-medium">{peerName} wants control</span>
              <button
                type="button"
                onClick={() => void respondControl(false)}
                className="rounded-md bg-black/25 px-2 py-0.5 font-medium hover:bg-black/40"
              >
                Deny
              </button>
              <button
                type="button"
                onClick={() => void respondControl(true)}
                className="rounded-md bg-white px-2 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                Allow
              </button>
            </div>
          )}

          {controlState === 'controlled' && (
            <button
              type="button"
              onClick={() => revokeControl('REVOKED')}
              title="Press Ctrl+Shift+Esc anytime to stop"
              className="flex items-center gap-1.5 rounded-xl bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-red-500"
            >
              <ShieldAlert className="h-3.5 w-3.5 animate-pulse" />
              <span>Stop Control</span>
            </button>
          )}

          <div className="flex items-center gap-1 border-l border-white/10 pl-2">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute mic' : 'Mute mic'}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                muted ? 'bg-amber-500/25 text-amber-300' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>

            {screenSharing && systemAudioActive && (
              <button
                type="button"
                onClick={toggleSystemAudio}
                title={systemAudioMuted ? 'Unmute system/video audio' : 'Mute system/video audio'}
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                  systemAudioMuted
                    ? 'bg-amber-500/25 text-amber-300'
                    : 'bg-emerald-600/80 text-white hover:bg-emerald-500'
                }`}
              >
                {systemAudioMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => void toggleScreenShare()}
              title={screenSharing ? 'Stop sharing screen' : 'Share screen'}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                screenSharing ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'bg-white/10 text-zinc-300 hover:bg-white/20'
              }`}
            >
              {screenSharing ? <MonitorOff className="h-3.5 w-3.5" /> : <MonitorUp className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={endCall}
              title="Hang up"
              className="flex h-7 w-8 items-center justify-center rounded-lg bg-red-600 text-white transition hover:bg-red-500"
            >
              <PhoneOff className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setStageHidden(false)}
              title="Show video window"
              className="ml-0.5 flex h-7 items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-medium text-zinc-200 transition hover:bg-white/20"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Show</span>
            </button>
          </div>
        </div>
      )}

      {/* Video & Screen Share Stage (Compact PiP or Expanded Full-Bleed Theater) */}
      {showVideoStage && !stageHidden && (
        <div
          className={`fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0D0E12] text-white shadow-2xl transition-all ${
            expanded ? 'inset-3' : 'right-5 bottom-20 h-[300px] w-[420px]'
          }`}
        >
          {/* Floating Show-Toolbar Tab when controls are hidden in expanded mode */}
          {expanded && controlsHidden && (
            <div className="absolute top-2 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-black/75 px-3 py-1 text-[11px] text-white shadow-lg backdrop-blur-md">
              {controlState === 'controlling' && (
                <button
                  type="button"
                  onClick={() => revokeControl('RELEASED')}
                  className="flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 font-semibold text-white hover:bg-emerald-500"
                >
                  <MousePointerClick className="h-3 w-3" />
                  <span>Release</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setControlsHidden(false)}
                className="flex items-center gap-1 text-zinc-200 hover:text-white"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                <span>Show controls</span>
              </button>
            </div>
          )}

          {/* Top Bar (Floating overlay in expanded mode, docked in compact PiP) */}
          {!(expanded && controlsHidden) && (
            <div
              className={`z-20 flex items-center justify-between px-4 py-2 backdrop-blur-md ${
                expanded
                  ? 'absolute inset-x-0 top-0 bg-gradient-to-b from-black/80 via-black/55 to-transparent pb-4'
                  : 'bg-black/40'
              }`}
            >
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

                {expanded && (
                  <button
                    type="button"
                    onClick={() => setControlsHidden(true)}
                    title="Hide call controls for full screen view"
                    className="flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-white/20 hover:text-white"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Hide controls</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setExpanded(false);
                    setControlsHidden(false);
                    setStageHidden(true);
                  }}
                  title="Collapse to Teams-style top bar"
                  className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
                >
                  <PanelTopClose className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setControlsHidden(false);
                    setExpanded((v) => !v);
                  }}
                  title={expanded ? 'Minimize to corner' : 'Expand video'}
                  className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
                >
                  {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

          {/* Host Incoming Control Request Banner */}
          {controlState === 'requested_by_peer' && (
            <div
              className={`z-20 flex items-center justify-between gap-3 bg-indigo-600/95 px-4 py-2 text-xs text-white ${
                expanded ? 'absolute inset-x-0 top-11' : ''
              }`}
            >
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
            <div
              className={`z-20 flex items-center justify-between gap-3 bg-red-600 px-4 py-2 text-xs text-white ${
                expanded ? 'absolute inset-x-0 top-11' : ''
              }`}
            >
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

          {/* Control Dock (Floating pill in expanded mode, docked in compact PiP) */}
          {!(expanded && controlsHidden) && (
            <div
              className={`z-20 flex items-center justify-center gap-2.5 backdrop-blur-md ${
                expanded
                  ? 'absolute bottom-4 left-1/2 -translate-x-1/2 rounded-2xl border border-white/15 bg-black/75 px-4 py-2.5 shadow-2xl'
                  : 'bg-black/50 px-4 py-3'
              }`}
            >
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

              {screenSharing && systemAudioActive && (
                <button
                  type="button"
                  onClick={toggleSystemAudio}
                  title={systemAudioMuted ? 'Unmute system/video audio' : 'Mute system/video audio'}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                    systemAudioMuted
                      ? 'bg-amber-500/25 text-amber-300'
                      : 'bg-emerald-600/80 text-white hover:bg-emerald-500'
                  }`}
                >
                  {systemAudioMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
              )}

              {status === 'connected' && (
                <button
                  type="button"
                  onClick={() => setAddParticipantOpen((v) => !v)}
                  title="Add person (creates a Group chat & upgrades to Group Call)"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                    addParticipantOpen
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white/10 text-zinc-300 hover:bg-white/20 hover:text-white'
                  }`}
                >
                  <UserPlus className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={endCall}
                title="Hang up"
                className="flex h-10 w-12 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm shadow-red-500/30 transition hover:bg-red-500"
              >
                <PhoneOff className="h-4 w-4" />
              </button>

              {expanded && (
                <button
                  type="button"
                  onClick={() => setControlsHidden(true)}
                  title="Hide toolbar"
                  className="ml-1 flex h-10 w-9 items-center justify-center rounded-xl bg-white/10 text-zinc-300 transition hover:bg-white/20 hover:text-white"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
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

            {status === 'connected' && (
              <button
                type="button"
                onClick={() => setAddParticipantOpen((v) => !v)}
                title="Add person (creates a Group chat & upgrades to Group Call)"
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                  addParticipantOpen
                    ? 'bg-indigo-600 text-white'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-200 dark:hover:bg-white/[0.12]'
                }`}
              >
                <UserPlus className="h-4 w-4" />
              </button>
            )}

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

      {/* Teams-Style Add Participant Modal (Escalates 1-on-1 Call -> New Group Chat + Group Call) */}
      {addParticipantOpen && status === 'connected' && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setAddParticipantOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#1A1C23] p-4 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-indigo-400" />
                <h3 className="text-sm font-semibold">Add person to call</h3>
              </div>
              <button
                type="button"
                onClick={() => setAddParticipantOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-3 text-[11px] text-zinc-400">
              Creates a new Group chat with {peerName} and the selected person, and upgrades this call.
            </p>
            <div className="flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#11131A] px-3 py-2">
              <Search className="h-3.5 w-3.5 text-zinc-500" />
              <input
                type="text"
                value={addParticipantQuery}
                onChange={(e) => setAddParticipantQuery(e.target.value)}
                placeholder="Search by username or name..."
                autoFocus
                className="w-full bg-transparent text-xs text-white outline-none placeholder:text-zinc-500"
              />
            </div>
            <div className="mt-2.5 max-h-48 space-y-1 overflow-y-auto">
              {addParticipantResults.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-500">
                  {addParticipantQuery.trim() ? 'No matching users found' : 'Type a name to search'}
                </p>
              ) : (
                addParticipantResults.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      escalateCall(u.id);
                      setAddParticipantOpen(false);
                      setAddParticipantQuery('');
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-white/[0.08]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-white">{u.displayName}</div>
                      <div className="truncate text-[10px] text-zinc-400">@{u.username}</div>
                    </div>
                    <span className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white">
                      Add &amp; Call
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
