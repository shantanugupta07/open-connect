import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Phone,
  PhoneOff,
  Pin,
  PinOff,
  Search,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { RoomParticipantInfo, UserSummary } from '../api/types';
import { useCallStore } from '../store/useCallStore';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { getAvatarGradient, getInitials } from '../utils/avatar';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function VideoTile({
  participant,
  stream,
  isMe,
  isSpeaking,
  isPinned,
  compact = false,
  onTogglePin,
}: {
  participant: RoomParticipantInfo;
  stream: MediaStream | null;
  isMe: boolean;
  isSpeaking: boolean;
  isPinned: boolean;
  compact?: boolean;
  onTogglePin: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasVisual =
    stream !== null &&
    stream.getVideoTracks().some((t) => t.readyState === 'live') &&
    (participant.videoEnabled || participant.screenSharing);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = hasVisual ? stream : null;
    }
  }, [stream, hasVisual]);

  return (
    <div
      className={`group relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl bg-[#181A22] transition ${
        isSpeaking
          ? 'ring-2 ring-emerald-400 shadow-lg shadow-emerald-500/15'
          : 'ring-1 ring-white/[0.08]'
      }`}
    >
      {hasVisual ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full ${
            participant.screenSharing ? 'object-contain bg-black' : 'object-cover'
          } ${isMe && !participant.screenSharing ? '-scale-x-100' : ''}`}
        />
      ) : (
        <div className="flex flex-col items-center gap-2">
          <div
            className={`flex items-center justify-center rounded-full bg-gradient-to-br ${getAvatarGradient(
              participant.userId
            )} font-bold text-white shadow-lg ${compact ? 'h-11 w-11 text-sm' : 'h-16 w-16 text-lg'}`}
          >
            {getInitials(participant.displayName || participant.username)}
          </div>
          {!compact && (
            <span className="text-xs font-medium text-zinc-400">
              {participant.muted ? 'Muted' : 'Camera off'}
            </span>
          )}
        </div>
      )}

      {/* Pin / Unpin button on hover */}
      <button
        type="button"
        onClick={onTogglePin}
        title={isPinned ? 'Unpin' : 'Spotlight participant'}
        className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-zinc-200 opacity-0 backdrop-blur-xs transition hover:bg-black/80 group-hover:opacity-100"
      >
        {isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
      </button>

      {/* Bottom name + status pill */}
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
        {participant.muted ? (
          <MicOff className="h-3 w-3 shrink-0 text-red-400" />
        ) : isSpeaking ? (
          <Mic className="h-3 w-3 shrink-0 text-emerald-400" />
        ) : (
          <Mic className="h-3 w-3 shrink-0 text-zinc-400" />
        )}
        <span className="truncate">
          {participant.displayName || participant.username}
          {isMe ? ' (You)' : ''}
        </span>
        {participant.screenSharing && (
          <span className="shrink-0 rounded bg-indigo-500/30 px-1 py-0.25 text-[10px] text-indigo-200">
            Presenting
          </span>
        )}
      </div>
    </div>
  );
}

export function GroupCallOverlay() {
  const user = useChatStore((s) => s.user);
  const selectChannel = useChatStore((s) => s.selectChannel);
  const loadChannels = useChatStore((s) => s.loadChannels);
  const dmCallStatus = useCallStore((s) => s.status);
  const endDmCall = useCallStore((s) => s.endCall);

  const status = useGroupCallStore((s) => s.status);
  const channelName = useGroupCallStore((s) => s.channelName);
  const participants = useGroupCallStore((s) => s.participants);
  const remoteStreams = useGroupCallStore((s) => s.remoteStreams);
  const localVideoStream = useGroupCallStore((s) => s.localVideoStream);
  const muted = useGroupCallStore((s) => s.muted);
  const videoEnabled = useGroupCallStore((s) => s.videoEnabled);
  const screenSharing = useGroupCallStore((s) => s.screenSharing);
  const systemAudioActive = useGroupCallStore((s) => s.systemAudioActive);
  const systemAudioMuted = useGroupCallStore((s) => s.systemAudioMuted);
  const speakingUserIds = useGroupCallStore((s) => s.speakingUserIds);
  const pinnedUserId = useGroupCallStore((s) => s.pinnedUserId);
  const joinedAt = useGroupCallStore((s) => s.joinedAt);
  const notice = useGroupCallStore((s) => s.notice);
  const incomingInvite = useGroupCallStore((s) => s.incomingInvite);

  const joinRoom = useGroupCallStore((s) => s.joinRoom);
  const leaveRoom = useGroupCallStore((s) => s.leaveRoom);
  const toggleMute = useGroupCallStore((s) => s.toggleMute);
  const toggleCamera = useGroupCallStore((s) => s.toggleCamera);
  const toggleScreenShare = useGroupCallStore((s) => s.toggleScreenShare);
  const toggleSystemAudio = useGroupCallStore((s) => s.toggleSystemAudio);
  const inviteUser = useGroupCallStore((s) => s.inviteUser);
  const setPinnedUser = useGroupCallStore((s) => s.setPinnedUser);
  const dismissInvite = useGroupCallStore((s) => s.dismissInvite);
  const clearNotice = useGroupCallStore((s) => s.clearNotice);

  const [minimized, setMinimized] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteQuery, setInviteQuery] = useState('');
  const [inviteResults, setInviteResults] = useState<UserSummary[]>([]);

  const speakingSet = useMemo(() => new Set(speakingUserIds), [speakingUserIds]);

  useEffect(() => {
    if (status !== 'connected' || !joinedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - joinedAt) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [status, joinedAt]);

  useEffect(() => {
    if (status === 'idle') {
      setMinimized(false);
      setInviteOpen(false);
      setInviteQuery('');
      setInviteResults([]);
    }
  }, [status]);

  useEffect(() => {
    if (!inviteOpen) return;
    const trimmed = inviteQuery.trim();
    if (!trimmed) {
      setInviteResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .searchUsers(trimmed)
        .then((users) => {
          const existing = new Set(participants.map((p) => p.userId));
          setInviteResults(users.filter((u) => !existing.has(u.id)));
        })
        .catch(() => setInviteResults([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [inviteOpen, inviteQuery, participants]);

  // Auto-spotlight whoever is currently screen sharing (unless user explicitly pinned someone else)
  const spotlightParticipant = useMemo(() => {
    if (pinnedUserId) {
      const pinned = participants.find((p) => p.userId === pinnedUserId);
      if (pinned) return pinned;
    }
    return participants.find((p) => p.screenSharing) ?? null;
  }, [participants, pinnedUserId]);

  const handleAcceptInvite = async (media: 'AUDIO' | 'VIDEO') => {
    if (!incomingInvite) return;
    const inv = incomingInvite;
    dismissInvite();
    if (dmCallStatus !== 'idle') {
      endDmCall();
    }
    await loadChannels();
    await selectChannel(inv.channelId);
    await joinRoom(inv.channelId, inv.channelName, media);
  };

  // Grid columns class based on participant count (1..8)
  const gridColsClass =
    participants.length <= 1
      ? 'grid-cols-1 max-w-2xl mx-auto'
      : participants.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : participants.length <= 4
          ? 'grid-cols-2'
          : participants.length <= 6
            ? 'grid-cols-2 lg:grid-cols-3'
            : 'grid-cols-2 lg:grid-cols-4';

  return (
    <>
      {/* Toast Notice */}
      {notice && (
        <div className="fixed bottom-5 right-5 z-[65] flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 shadow-xl dark:border-white/[0.1] dark:bg-[#1E2028] dark:text-zinc-100">
          <span>{notice}</span>
          <button type="button" onClick={clearNotice} className="text-zinc-400 hover:text-zinc-600">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Floating Incoming Group Call Invite Banner */}
      {incomingInvite && status === 'idle' && (
        <div className="fixed top-4 right-4 z-[64] w-80 overflow-hidden rounded-2xl border border-emerald-500/30 bg-[#181A22] p-4 text-white shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                <Users className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{incomingInvite.channelName}</div>
                <div className="truncate text-xs text-zinc-400">
                  {incomingInvite.inviter.displayName || incomingInvite.inviter.username} invited you to a{' '}
                  {incomingInvite.mediaType === 'VIDEO' ? 'video' : 'voice'} call
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissInvite}
              className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3.5 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAcceptInvite('AUDIO')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              <Phone className="h-3.5 w-3.5" />
              Join Audio
            </button>
            <button
              type="button"
              onClick={() => void handleAcceptInvite('VIDEO')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
            >
              <Video className="h-3.5 w-3.5" />
              Join Video
            </button>
          </div>
        </div>
      )}

      {/* Minimized Teams-Style Slim Floating Bar */}
      {status !== 'idle' && minimized && (
        <div className="fixed top-3 left-1/2 z-[62] flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/[0.12] bg-[#14161D]/95 px-4 py-2 text-white shadow-2xl backdrop-blur-md">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          <div className="flex items-center gap-2 text-xs">
            <span className="max-w-[160px] truncate font-semibold">{channelName ?? 'Group Call'}</span>
            <span className="text-zinc-400">· {participants.length} in call</span>
            <span className="font-mono text-zinc-400">{formatDuration(elapsedSec)}</span>
          </div>
          <div className="flex items-center gap-1.5 pl-1">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute' : 'Mute'}
              className={`rounded-xl p-2 transition ${
                muted ? 'bg-red-500/20 text-red-400' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => void toggleCamera()}
              title={videoEnabled ? 'Turn off camera' : 'Turn on camera'}
              className={`rounded-xl p-2 transition ${
                videoEnabled ? 'bg-indigo-500/25 text-indigo-300' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {videoEnabled ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setMinimized(false)}
              title="Expand call stage"
              className="rounded-xl bg-white/10 p-2 text-white transition hover:bg-white/20"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={leaveRoom}
              title="Leave call"
              className="rounded-xl bg-red-600 p-2 text-white transition hover:bg-red-500"
            >
              <PhoneOff className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Full-Screen Adaptive Group Call Stage */}
      {status !== 'idle' && !minimized && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-[#0F1117] text-white">
          {/* Top Header */}
          <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <Users className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">{channelName ?? 'Group Call'}</span>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                    {participants.length} / 8
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  {status === 'joining' ? 'Connecting...' : formatDuration(elapsedSec)}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setMinimized(true)}
              className="flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.12]"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>Chat while in call</span>
            </button>
          </div>

          {/* Video Grid or Spotlight + Filmstrip */}
          <div className="flex-1 overflow-hidden p-4">
            {spotlightParticipant ? (
              <div className="flex h-full flex-col gap-3 lg:flex-row">
                {/* Spotlight Main Stage */}
                <div className="min-h-0 flex-1">
                  <VideoTile
                    participant={spotlightParticipant}
                    stream={
                      spotlightParticipant.userId === user?.id
                        ? localVideoStream
                        : (remoteStreams[spotlightParticipant.userId] ?? null)
                    }
                    isMe={spotlightParticipant.userId === user?.id}
                    isSpeaking={speakingSet.has(spotlightParticipant.userId)}
                    isPinned={pinnedUserId === spotlightParticipant.userId}
                    onTogglePin={() =>
                      setPinnedUser(
                        pinnedUserId === spotlightParticipant.userId ? null : spotlightParticipant.userId
                      )
                    }
                  />
                </div>
                {/* Filmstrip Sidebar */}
                <div className="flex h-32 shrink-0 gap-2 overflow-x-auto lg:h-full lg:w-56 lg:flex-col lg:overflow-y-auto">
                  {participants
                    .filter((p) => p.userId !== spotlightParticipant.userId)
                    .map((p) => (
                      <div key={p.userId} className="h-full w-44 shrink-0 lg:h-36 lg:w-full">
                        <VideoTile
                          participant={p}
                          stream={p.userId === user?.id ? localVideoStream : (remoteStreams[p.userId] ?? null)}
                          isMe={p.userId === user?.id}
                          isSpeaking={speakingSet.has(p.userId)}
                          isPinned={pinnedUserId === p.userId}
                          compact
                          onTogglePin={() => setPinnedUser(p.userId)}
                        />
                      </div>
                    ))}
                </div>
              </div>
            ) : (
              <div className={`grid h-full w-full gap-3 ${gridColsClass}`}>
                {participants.map((p) => (
                  <VideoTile
                    key={p.userId}
                    participant={p}
                    stream={p.userId === user?.id ? localVideoStream : (remoteStreams[p.userId] ?? null)}
                    isMe={p.userId === user?.id}
                    isSpeaking={speakingSet.has(p.userId)}
                    isPinned={pinnedUserId === p.userId}
                    onTogglePin={() => setPinnedUser(p.userId)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Bottom Control Bar */}
          <div className="relative flex items-center justify-center gap-2.5 border-t border-white/[0.08] bg-[#14161D] px-4 py-3.5">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute' : 'Mute'}
              className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                muted ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleCamera()}
              title={videoEnabled ? 'Turn off camera' : 'Turn on camera'}
              className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                videoEnabled
                  ? 'bg-indigo-600 text-white hover:bg-indigo-500'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {videoEnabled ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleScreenShare()}
              title={screenSharing ? 'Stop sharing screen' : 'Share screen'}
              className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                screenSharing
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {screenSharing ? <MonitorOff className="h-5 w-5" /> : <Monitor className="h-5 w-5" />}
            </button>

            {screenSharing && systemAudioActive && (
              <button
                type="button"
                onClick={toggleSystemAudio}
                title={systemAudioMuted ? 'Unmute shared system audio' : 'Mute shared system audio'}
                className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                  systemAudioMuted
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                }`}
              >
                {systemAudioMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
            )}

            {/* Add Participant Popover Trigger */}
            {participants.length < 8 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setInviteOpen((v) => !v)}
                  title="Add participant to call"
                  className={`flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                    inviteOpen ? 'bg-indigo-600 text-white' : 'bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  <UserPlus className="h-5 w-5" />
                </button>

                {inviteOpen && (
                  <div className="absolute bottom-14 left-1/2 z-30 w-72 -translate-x-1/2 rounded-2xl border border-white/[0.12] bg-[#1B1E28] p-3 text-left shadow-2xl">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">Add participant</span>
                      <button
                        type="button"
                        onClick={() => setInviteOpen(false)}
                        className="text-zinc-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#11131A] px-2.5 py-1.5">
                      <Search className="h-3.5 w-3.5 text-zinc-500" />
                      <input
                        type="text"
                        value={inviteQuery}
                        onChange={(e) => setInviteQuery(e.target.value)}
                        placeholder="Search by username..."
                        autoFocus
                        className="w-full bg-transparent text-xs text-white outline-none placeholder:text-zinc-500"
                      />
                    </div>
                    <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
                      {inviteResults.length === 0 ? (
                        <p className="py-3 text-center text-[11px] text-zinc-500">
                          {inviteQuery.trim() ? 'No matching users found' : 'Type a name to invite'}
                        </p>
                      ) : (
                        inviteResults.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              inviteUser(u.id);
                              setInviteOpen(false);
                              setInviteQuery('');
                            }}
                            className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition hover:bg-white/[0.08]"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-white">{u.displayName}</div>
                              <div className="truncate text-[10px] text-zinc-400">@{u.username}</div>
                            </div>
                            <span className="shrink-0 rounded-lg bg-indigo-600/25 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                              Invite
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={leaveRoom}
              title="Leave call"
              className="ml-2 flex h-11 items-center gap-2 rounded-2xl bg-red-600 px-5 text-xs font-semibold text-white transition hover:bg-red-500"
            >
              <PhoneOff className="h-4 w-4" />
              <span>Leave</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
