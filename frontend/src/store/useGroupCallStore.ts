import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { api } from '../api/client';
import type {
  ActiveRoomSummary,
  CallMediaType,
  CallPeerInfo,
  RoomParticipantInfo,
  WsIncomingEvent,
} from '../api/types';
import { groupCallManager } from '../rtc/groupCallManager';
import { notifyGroupCallInvite } from '../utils/notifications';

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
  localVideoStream: MediaStream | null;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  systemAudioActive: boolean;
  systemAudioMuted: boolean;
  speakingUserIds: string[];
  pinnedUserId: string | null;
  joinedAt: number | null;
  notice: string | null;
  incomingInvite: IncomingRoomInvite | null;
  activeRoomsByChannel: Record<string, ActiveRoomSummary>;

  loadActiveCalls: () => Promise<void>;
  joinRoom: (
    channelId: string,
    channelName: string,
    mediaType?: CallMediaType,
    opts?: { initialMuted?: boolean }
  ) => Promise<void>;
  leaveRoom: () => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  toggleSystemAudio: () => void;
  inviteUser: (targetUserId: string) => void;
  setPinnedUser: (userId: string | null) => void;
  dismissInvite: () => void;
  clearNotice: () => void;
  handleGroupCallEvent: (event: WsIncomingEvent) => void;
  resetOnLogout: () => void;
}

const globalForGroupCall = globalThis as unknown as {
  __openConnectGroupCallStore?: UseBoundStore<StoreApi<GroupCallState>>;
};

function createGroupCallStore(): UseBoundStore<StoreApi<GroupCallState>> {
  let noticeTimer: number | null = null;

  return create<GroupCallState>((set, get) => {
    const showNotice = (msg: string) => {
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      set({ notice: msg });
      noticeTimer = window.setTimeout(() => {
        set({ notice: null });
        noticeTimer = null;
      }, 4500);
    };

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
      const me = getCurrentUser();
      if (me) {
        set((state) => ({
          participants: state.participants.map((p) =>
            p.userId === me.id ? { ...p, muted, videoEnabled, screenSharing } : p
          ),
        }));
      }
    };

    const resetRoomState = (notice?: string) => {
      groupCallManager.cleanup();
      set({
        status: 'idle',
        roomId: null,
        channelId: null,
        channelName: null,
        mediaType: 'AUDIO',
        participants: [],
        remoteStreams: {},
        localVideoStream: null,
        muted: false,
        videoEnabled: false,
        screenSharing: false,
        systemAudioActive: false,
        systemAudioMuted: false,
        speakingUserIds: [],
        pinnedUserId: null,
        joinedAt: null,
      });
      if (notice) showNotice(notice);
    };

    return {
      status: 'idle',
      roomId: null,
      channelId: null,
      channelName: null,
      mediaType: 'AUDIO',
      participants: [],
      remoteStreams: {},
      localVideoStream: null,
      muted: false,
      videoEnabled: false,
      screenSharing: false,
      systemAudioActive: false,
      systemAudioMuted: false,
      speakingUserIds: [],
      pinnedUserId: null,
      joinedAt: null,
      notice: null,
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
          // ignore if offline
        }
      },

      joinRoom: async (channelId, channelName, mediaType = 'AUDIO', opts) => {
        const me = getCurrentUser();
        if (!me) return;

        // If already in another room, leave it cleanly first
        const current = get();
        if (current.status !== 'idle' && current.channelId && current.channelId !== channelId) {
          sendWsFrame({ type: 'room.leave', channelId: current.channelId });
          resetRoomState();
        } else if (current.status !== 'idle' && current.channelId === channelId) {
          return;
        }

        const initialMuted = opts?.initialMuted ?? false;
        const wantVideo = mediaType === 'VIDEO';

        set({
          status: 'joining',
          channelId,
          channelName,
          mediaType,
          muted: initialMuted,
          videoEnabled: false,
          screenSharing: false,
          incomingInvite:
            get().incomingInvite?.channelId === channelId ? null : get().incomingInvite,
        });

        try {
          groupCallManager.init({
            myUserId: me.id,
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
            onRemoteStream: (peerUserId, stream) => {
              set((state) => {
                const next = { ...state.remoteStreams };
                if (stream) next[peerUserId] = stream;
                else delete next[peerUserId];
                return { remoteStreams: next };
              });
            },
            onSpeakingChange: (speakingSet) => {
              set({ speakingUserIds: Array.from(speakingSet) });
            },
            onScreenShareEnded: () => {
              set({
                screenSharing: false,
                systemAudioActive: false,
                systemAudioMuted: false,
                localVideoStream: groupCallManager.getLocalPreviewStream(),
              });
              syncMyMedia();
            },
          });

          await groupCallManager.acquireLocalAudio(initialMuted);

          let cameraActive = false;
          if (wantVideo) {
            try {
              const preview = await groupCallManager.enableCamera();
              cameraActive = preview !== null;
              set({ videoEnabled: cameraActive, localVideoStream: preview });
            } catch {
              showNotice('Camera unavailable — joined with audio only');
            }
          }

          const sent = sendWsFrame({
            type: 'room.join',
            channelId,
            mediaType: cameraActive ? 'VIDEO' : mediaType,
            muted: initialMuted,
            videoEnabled: cameraActive,
          });
          if (!sent) {
            resetRoomState('Not connected to server');
          }
        } catch (err) {
          const detail = err instanceof Error ? err.message : 'Unable to access microphone';
          resetRoomState(detail);
        }
      },

      leaveRoom: () => {
        const { channelId } = get();
        if (channelId) {
          sendWsFrame({ type: 'room.leave', channelId });
        }
        resetRoomState();
      },

      toggleMute: () => {
        const nextMuted = !get().muted;
        groupCallManager.setMuted(nextMuted);
        set({ muted: nextMuted });
        syncMyMedia();
      },

      toggleCamera: async () => {
        const { videoEnabled } = get();
        try {
          if (videoEnabled) {
            const preview = await groupCallManager.disableCamera();
            set({ videoEnabled: false, localVideoStream: preview });
          } else {
            const preview = await groupCallManager.enableCamera();
            set({ videoEnabled: true, localVideoStream: preview });
          }
          syncMyMedia();
        } catch (err) {
          showNotice(err instanceof Error ? err.message : 'Unable to toggle camera');
        }
      },

      toggleScreenShare: async () => {
        const { screenSharing } = get();
        try {
          if (screenSharing) {
            const preview = await groupCallManager.stopScreenShare();
            set({
              screenSharing: false,
              systemAudioActive: false,
              systemAudioMuted: false,
              localVideoStream: preview,
            });
          } else {
            const preview = await groupCallManager.startScreenShare();
            set({
              screenSharing: true,
              systemAudioActive: groupCallManager.hasSystemAudio(),
              systemAudioMuted: false,
              localVideoStream: preview,
            });
          }
          syncMyMedia();
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (!msg.toLowerCase().includes('cancel') && !msg.toLowerCase().includes('denied')) {
            showNotice(msg || 'Unable to start screen share');
          }
        }
      },

      toggleSystemAudio: () => {
        const next = !get().systemAudioMuted;
        groupCallManager.setSystemAudioMuted(next);
        set({ systemAudioMuted: next });
      },

      inviteUser: (targetUserId) => {
        const { channelId } = get();
        if (!channelId) return;
        sendWsFrame({ type: 'room.invite', channelId, targetUserId });
        showNotice('Invitation sent');
      },

      setPinnedUser: (userId) => set({ pinnedUserId: userId }),

      dismissInvite: () => set({ incomingInvite: null }),

      clearNotice: () => set({ notice: null }),

      handleGroupCallEvent: (event) => {
        const me = getCurrentUser();
        switch (event.type) {
          case 'room.active': {
            set((state) => {
              const next = { ...state.activeRoomsByChannel };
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

          case 'room.state': {
            if (get().channelId !== event.channelId) return;
            set({
              status: 'connected',
              roomId: event.roomId,
              channelName: event.channelName,
              mediaType: event.mediaType,
              participants: event.participants,
              joinedAt: get().joinedAt ?? Date.now(),
            });
            // New joiner initiates offers to all existing participants
            for (const p of event.participants) {
              if (me && p.userId !== me.id) {
                void groupCallManager.connectPeer(p.userId, true);
              }
            }
            break;
          }

          case 'room.participant.joined': {
            if (get().channelId !== event.channelId) return;
            set((state) => {
              const exists = state.participants.some((p) => p.userId === event.participant.userId);
              const participants = exists
                ? state.participants.map((p) =>
                    p.userId === event.participant.userId ? event.participant : p
                  )
                : [...state.participants, event.participant];
              return { participants };
            });
            // Existing participants wait for the new joiner's offer (collision-free)
            if (me && event.participant.userId !== me.id) {
              void groupCallManager.connectPeer(event.participant.userId, false);
            }
            break;
          }

          case 'room.participant.left': {
            if (get().channelId !== event.channelId) return;
            groupCallManager.removePeer(event.userId);
            set((state) => ({
              participants: state.participants.filter((p) => p.userId !== event.userId),
              pinnedUserId: state.pinnedUserId === event.userId ? null : state.pinnedUserId,
            }));
            break;
          }

          case 'room.media': {
            if (get().channelId !== event.channelId) return;
            set((state) => ({
              participants: state.participants.map((p) =>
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

          case 'room.invite': {
            if (get().channelId === event.channelId && get().status !== 'idle') {
              return; // Already in this call
            }
            set({
              incomingInvite: {
                roomId: event.roomId,
                channelId: event.channelId,
                channelName: event.channelName,
                inviter: event.inviter,
                mediaType: event.mediaType,
              },
            });
            notifyGroupCallInvite({
              inviterName: event.inviter.displayName || event.inviter.username,
              channelName: event.channelName,
              mediaType: event.mediaType,
              channelId: event.channelId,
            });
            break;
          }

          case 'room.offer': {
            if (get().channelId !== event.channelId) return;
            void groupCallManager.handleOffer(event.fromUserId, event.sdp);
            break;
          }

          case 'room.answer': {
            if (get().channelId !== event.channelId) return;
            void groupCallManager.handleAnswer(event.fromUserId, event.sdp);
            break;
          }

          case 'room.ice': {
            if (get().channelId !== event.channelId) return;
            void groupCallManager.handleIceCandidate(event.fromUserId, event.candidate);
            break;
          }

          default:
            break;
        }
      },

      resetOnLogout: () => {
        resetRoomState();
        set({ incomingInvite: null, activeRoomsByChannel: {}, notice: null });
      },
    };
  });
}

export const useGroupCallStore: UseBoundStore<StoreApi<GroupCallState>> =
  globalForGroupCall.__openConnectGroupCallStore ??
  (globalForGroupCall.__openConnectGroupCallStore = createGroupCallStore());
