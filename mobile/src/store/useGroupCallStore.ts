import type { MediaStream } from 'react-native-webrtc';
import { create } from 'zustand';
import { api } from '../api/client';
import type {
  ActiveRoomSummary,
  CallMediaType,
  CallPeerInfo,
  RoomParticipantInfo,
  WsIncomingEvent,
} from '../api/types';
import { mobileGroupCallManager } from '../rtc/mobileGroupCallManager';

export type GroupCallStatus = 'idle' | 'joining' | 'connected';

export interface IncomingRoomInvite {
  roomId: string;
  channelId: string;
  channelName: string;
  inviter: CallPeerInfo;
  mediaType: CallMediaType;
}

type WsSender = (payload: Record<string, unknown>) => boolean;
type CurrentUserProvider = () => { id: string; username: string; displayName: string } | null;

let sendWsFrame: WsSender = () => false;
let getCurrentUser: CurrentUserProvider = () => null;

export function registerGroupCallWsSender(sender: WsSender) {
  sendWsFrame = sender;
}

export function registerGroupCallUserProvider(provider: CurrentUserProvider) {
  getCurrentUser = provider;
}

interface GroupCallState {
  status: GroupCallStatus;
  roomId: string | null;
  channelId: string | null;
  channelName: string | null;
  mediaType: CallMediaType;
  participants: RoomParticipantInfo[];
  remoteStreams: Record<string, MediaStream>;
  localStream: MediaStream | null;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  incomingInvite: IncomingRoomInvite | null;
  activeRoomsByChannel: Record<string, ActiveRoomSummary>;

  loadActiveCalls: () => Promise<void>;
  joinRoom: (channelId: string, channelName: string, mediaType?: CallMediaType) => Promise<void>;
  leaveRoom: () => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  switchCamera: () => void;
  dismissInvite: () => void;
  handleGroupCallEvent: (event: WsIncomingEvent) => void;
  resetOnLogout: () => void;
}

export const useGroupCallStore = create<GroupCallState>((set, get) => {
  const syncMyMedia = () => {
    const { channelId, muted, videoEnabled, screenSharing } = get();
    if (!channelId) return;
    sendWsFrame({
      type: 'room.media',
      channelId,
      muted,
      videoEnabled,
      screenSharing,
    });
  };

  const resetRoom = () => {
    mobileGroupCallManager.cleanup();
    set({
      status: 'idle',
      roomId: null,
      channelId: null,
      channelName: null,
      mediaType: 'AUDIO',
      participants: [],
      remoteStreams: {},
      localStream: null,
      muted: false,
      videoEnabled: false,
      screenSharing: false,
    });
  };

  return {
    status: 'idle',
    roomId: null,
    channelId: null,
    channelName: null,
    mediaType: 'AUDIO',
    participants: [],
    remoteStreams: {},
    localStream: null,
    muted: false,
    videoEnabled: false,
    screenSharing: false,
    incomingInvite: null,
    activeRoomsByChannel: {},

    loadActiveCalls: async () => {
      try {
        const list = await api.listActiveCalls();
        const map: Record<string, ActiveRoomSummary> = {};
        for (const item of list) {
          if (item.participantCount > 0) {
            map[item.channelId] = item;
          }
        }
        set({ activeRoomsByChannel: map });
      } catch {
        // ignore
      }
    },

    joinRoom: async (channelId, channelName, mediaType = 'AUDIO') => {
      const me = getCurrentUser();
      if (!me) return;

      const current = get();
      if (current.status !== 'idle' && current.channelId && current.channelId !== channelId) {
        sendWsFrame({ type: 'room.leave', channelId: current.channelId });
        resetRoom();
      } else if (current.status !== 'idle' && current.channelId === channelId) {
        return;
      }

      set({
        status: 'joining',
        channelId,
        channelName,
        mediaType,
        muted: false,
        videoEnabled: false,
        incomingInvite:
          get().incomingInvite?.channelId === channelId ? null : get().incomingInvite,
      });

      try {
        const stream = await mobileGroupCallManager.start(me.id, mediaType === 'VIDEO', {
          onOffer: (targetUserId, sdp) => {
            const cid = get().channelId;
            if (cid) sendWsFrame({ type: 'room.offer', channelId: cid, targetUserId, sdp });
          },
          onAnswer: (targetUserId, sdp) => {
            const cid = get().channelId;
            if (cid) sendWsFrame({ type: 'room.answer', channelId: cid, targetUserId, sdp });
          },
          onIceCandidate: (targetUserId, candidate) => {
            const cid = get().channelId;
            if (cid) sendWsFrame({ type: 'room.ice', channelId: cid, targetUserId, candidate });
          },
          onRemoteStream: (peerUserId, remote) => {
            set((state) => {
              const next = { ...state.remoteStreams };
              if (remote) next[peerUserId] = remote;
              else delete next[peerUserId];
              return { remoteStreams: next };
            });
          },
          onLocalStream: (local) => set({ localStream: local }),
          onScreenShareEnded: () => {
            set({ screenSharing: false });
            syncMyMedia();
          },
        });

        const hasVideo = stream.getVideoTracks().length > 0;
        set({ videoEnabled: hasVideo, localStream: stream });

        const sent = sendWsFrame({
          type: 'room.join',
          channelId,
          mediaType: hasVideo ? 'VIDEO' : mediaType,
          muted: false,
          videoEnabled: hasVideo,
        });
        if (!sent) {
          resetRoom();
        }
      } catch {
        resetRoom();
      }
    },

    leaveRoom: () => {
      const { channelId } = get();
      if (channelId) {
        sendWsFrame({ type: 'room.leave', channelId });
      }
      resetRoom();
    },

    toggleMute: () => {
      const next = !get().muted;
      mobileGroupCallManager.setMuted(next);
      set({ muted: next });
      syncMyMedia();
    },

    toggleCamera: async () => {
      const next = !get().videoEnabled;
      try {
        const active = await mobileGroupCallManager.setVideoEnabled(next);
        set({ videoEnabled: active });
        syncMyMedia();
      } catch {
        // ignore
      }
    },

    toggleScreenShare: async () => {
      if (get().screenSharing) {
        await mobileGroupCallManager.stopScreenShare();
        set({ screenSharing: false });
        syncMyMedia();
        return;
      }
      try {
        const started = await mobileGroupCallManager.startScreenShare();
        if (started) {
          set({ screenSharing: true });
          syncMyMedia();
        }
      } catch {
        // ignore cancellation
      }
    },

    switchCamera: () => {
      mobileGroupCallManager.switchCamera();
    },

    dismissInvite: () => set({ incomingInvite: null }),

    handleGroupCallEvent: (event) => {
      const me = getCurrentUser();
      const state = get();
      switch (event.type) {
        case 'room.active': {
          set((prev) => {
            const next = { ...prev.activeRoomsByChannel };
            if (event.participantCount > 0) {
              next[event.channelId] = {
                channelId: event.channelId,
                roomId: event.roomId,
                participantCount: event.participantCount,
                mediaType: event.mediaType,
              };
            } else {
              delete next[event.channelId];
            }
            return { activeRoomsByChannel: next };
          });
          break;
        }
        case 'room.invite': {
          if (state.channelId === event.channelId) return;
          set({
            incomingInvite: {
              roomId: event.roomId,
              channelId: event.channelId,
              channelName: event.channelName,
              inviter: event.inviter,
              mediaType: event.mediaType,
            },
          });
          break;
        }
        case 'room.state': {
          if (state.channelId !== event.channelId) return;
          set({
            status: 'connected',
            roomId: event.roomId,
            channelName: event.channelName,
            participants: event.participants,
          });
          // Initiate offers to all already-present peers in the room
          for (const p of event.participants) {
            if (me && p.userId !== me.id) {
              mobileGroupCallManager.ensurePeer(p.userId, true);
            }
          }
          break;
        }
        case 'room.participant.joined': {
          if (state.channelId !== event.channelId) return;
          set((prev) => ({
            participants: [
              ...prev.participants.filter((p) => p.userId !== event.participant.userId),
              event.participant,
            ],
          }));
          // Newly joined peer will send us an offer; prepare peer entry passively
          if (me && event.participant.userId !== me.id) {
            mobileGroupCallManager.ensurePeer(event.participant.userId, false);
          }
          break;
        }
        case 'room.participant.left': {
          if (state.channelId !== event.channelId) return;
          mobileGroupCallManager.removePeer(event.userId);
          set((prev) => ({
            participants: prev.participants.filter((p) => p.userId !== event.userId),
          }));
          break;
        }
        case 'room.media': {
          if (state.channelId !== event.channelId) return;
          set((prev) => ({
            participants: prev.participants.map((p) =>
              p.userId === event.userId
                ? {
                    ...p,
                    muted: event.muted,
                    videoEnabled: event.videoEnabled,
                    screenSharing: event.screenSharing,
                  }
                : p
            ),
          }));
          break;
        }
        case 'room.offer': {
          if (state.channelId !== event.channelId) return;
          void mobileGroupCallManager.handleOffer(event.fromUserId, event.sdp);
          break;
        }
        case 'room.answer': {
          if (state.channelId !== event.channelId) return;
          void mobileGroupCallManager.handleAnswer(event.fromUserId, event.sdp);
          break;
        }
        case 'room.ice': {
          if (state.channelId !== event.channelId) return;
          void mobileGroupCallManager.handleIce(event.fromUserId, event.candidate);
          break;
        }
        default:
          break;
      }
    },

    resetOnLogout: () => {
      const { channelId } = get();
      if (channelId) sendWsFrame({ type: 'room.leave', channelId });
      resetRoom();
      set({ incomingInvite: null, activeRoomsByChannel: {} });
    },
  };
});
