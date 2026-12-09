import { useEffect, useState } from 'react';
import { Mic, MicOff, Phone, PhoneIncoming, PhoneOff, X } from 'lucide-react';
import { useCallStore } from '../store/useCallStore';
import { getAvatarGradient, getInitials } from '../utils/avatar';

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CallOverlay() {
  const status = useCallStore((s) => s.status);
  const peer = useCallStore((s) => s.peer);
  const muted = useCallStore((s) => s.muted);
  const connectedAt = useCallStore((s) => s.connectedAt);
  const notice = useCallStore((s) => s.notice);
  const acceptCall = useCallStore((s) => s.acceptCall);
  const rejectCall = useCallStore((s) => s.rejectCall);
  const endCall = useCallStore((s) => s.endCall);
  const toggleMute = useCallStore((s) => s.toggleMute);
  const clearNotice = useCallStore((s) => s.clearNotice);

  const [elapsedSec, setElapsedSec] = useState(0);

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

  const peerName = peer?.displayName ?? peer?.username ?? 'Teammate';
  const peerSeed = peer?.id ?? peerName;

  return (
    <>
      {/* Transient Status Toast */}
      {notice && status === 'idle' && (
        <div className="fixed right-5 bottom-5 z-50 flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-800 shadow-xl dark:border-white/[0.1] dark:bg-[#1E2029] dark:text-zinc-100">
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
                <PhoneIncoming className="h-2.5 w-2.5 animate-pulse" />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{peerName}</div>
              <div className="text-xs text-emerald-600 dark:text-emerald-400">Incoming voice call...</div>
            </div>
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
              <Phone className="h-3.5 w-3.5" />
              <span>Accept</span>
            </button>
          </div>
        </div>
      )}

      {/* Outgoing / Connecting / Active Call Floating Bar */}
      {(status === 'outgoing' || status === 'connecting' || status === 'connected') && (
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

          <div className="min-w-[110px]">
            <div className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">{peerName}</div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {status === 'outgoing'
                ? 'Calling...'
                : status === 'connecting'
                  ? 'Connecting audio...'
                  : formatDuration(elapsedSec)}
            </div>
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
