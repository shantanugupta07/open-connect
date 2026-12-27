import type { MediaStream } from 'react-native-webrtc';
import { create } from 'zustand';
import type {
  CallMediaType,
  CallPeerInfo,
  IceCandidatePayload,
  SdpPayload,
  WsIncomingEvent,
} from '../api/types';
import { mobileCallManager } from '../rtc/mobileCallManager';
import { showLocalNotification } from '../utils/notifications';

export type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected';

type WsSender = (payload: Record<string, unknown>) => boolean;

let sendWsFrame: WsSender = () => false;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

export function registerCallWsSender(sender: WsSender) {
  sendWsFrame = sender;
}

interface CallState {
  status: CallStatus;
  mediaType: CallMediaType;
  callId: string | null;
  channelId: string | null;
  peer: CallPeerInfo | null;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  remoteVideoEnabled: boolean;
  remoteScreenSharing: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  connectedAt: number | null;
  notice: string | null;

  startCall: (channelId: string, peer: CallPeerInfo, mediaType?: CallMediaType) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  endCall: () => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  switchCamera: () => void;
  handleCallEvent: (event: WsIncomingEvent) => void;
  resetOnLogout: () => void;
}

function formatEndReason(reason: string): string {
  switch (reason) {
    case 'BUSY':
      return 'User is busy on another call';
    case 'OFFLINE':
      return 'User is offline';
    case 'REJECTED':
      return 'Call declined';
    case 'MISSED':
      return 'No answer';
    case 'PEER_DISCONNECTED':
      return 'Peer disconnected';
    case 'CANCELLED':
      return 'Call cancelled';
    default:
      return 'Call ended';
  }
}

export const useCallStore = create<CallState>((set, get) => {
  const showNotice = (msg: string) => {
    if (noticeTimer) clearTimeout(noticeTimer);
    set({ notice: msg });
    noticeTimer = setTimeout(() => {
      set({ notice: null });
      noticeTimer = null;
    }, 4000);
  };

  const syncMediaState = () => {
    const { callId, videoEnabled, screenSharing } = get();
    if (callId) {
      sendWsFrame({ type: 'call.media', callId, videoEnabled, screenSharing });
    }
  };

  const resetCall = (notice?: string) => {
    mobileCallManager.cleanup();
    set({
      status: 'idle',
      mediaType: 'AUDIO',
      callId: null,
      channelId: null,
      peer: null,
      muted: false,
      videoEnabled: false,
      screenSharing: false,
      remoteVideoEnabled: false,
      remoteScreenSharing: false,
      localStream: null,
      remoteStream: null,
      connectedAt: null,
    });
    if (notice) showNotice(notice);
  };

  const makeCallbacks = (callId: string) => ({
    onIceCandidate: (candidate: IceCandidatePayload) => {
      sendWsFrame({ type: 'call.ice', callId, candidate });
    },
    onOffer: (sdp: SdpPayload) => {
      sendWsFrame({ type: 'call.offer', callId, sdp });
    },
    onConnected: () => {
      set({ status: 'connected', connectedAt: Date.now() });
      syncMediaState();
    },
    onDisconnected: () => {
      const current = get();
      if (current.callId === callId && current.status !== 'idle') {
        sendWsFrame({ type: 'call.end', callId });
        resetCall('Call disconnected');
      }
    },
    onRemoteStream: (stream: MediaStream | null) => {
      set({ remoteStream: stream });
    },
    onLocalStream: (stream: MediaStream | null) => {
      set({ localStream: stream });
    },
    onScreenShareEnded: () => {
      set({ screenSharing: false });
      syncMediaState();
    },
  });

  return {
    status: 'idle',
    mediaType: 'AUDIO',
    callId: null,
    channelId: null,
    peer: null,
    muted: false,
    videoEnabled: false,
    screenSharing: false,
    remoteVideoEnabled: false,
    remoteScreenSharing: false,
    localStream: null,
    remoteStream: null,
    connectedAt: null,
    notice: null,

    startCall: async (channelId, peer, mediaType = 'AUDIO') => {
      if (get().status !== 'idle') return;
      const wantVideo = mediaType === 'VIDEO';
      try {
        const stream = await mobileCallManager.acquireMedia(wantVideo);
        const hasVideo = stream.getVideoTracks().length > 0;
        set({
          status: 'outgoing',
          mediaType,
          channelId,
          peer,
          muted: false,
          videoEnabled: hasVideo,
          localStream: stream,
        });
        const sent = sendWsFrame({ type: 'call.invite', channelId, mediaType });
        if (!sent) {
          resetCall('Not connected to server');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera/microphone permission denied';
        resetCall(msg);
      }
    },

    acceptCall: async () => {
      const { status, callId, mediaType } = get();
      if (status !== 'incoming' || !callId) return;
      const wantVideo = mediaType === 'VIDEO';
      try {
        const stream = await mobileCallManager.acquireMedia(wantVideo);
        const hasVideo = stream.getVideoTracks().length > 0;
        mobileCallManager.initPeerConnection(makeCallbacks(callId));
        set({
          status: 'connecting',
          muted: false,
          videoEnabled: hasVideo,
          localStream: stream,
        });
        sendWsFrame({ type: 'call.accept', callId });
      } catch (err) {
        sendWsFrame({ type: 'call.reject', callId });
        const msg = err instanceof Error ? err.message : 'Microphone access denied';
        resetCall(msg);
      }
    },

    rejectCall: () => {
      const { callId } = get();
      if (callId) {
        sendWsFrame({ type: 'call.reject', callId });
      }
      resetCall();
    },

    endCall: () => {
      const { callId, status } = get();
      if (callId) {
        sendWsFrame({ type: status === 'outgoing' ? 'call.cancel' : 'call.end', callId });
      }
      resetCall();
    },

    toggleMute: () => {
      const next = !get().muted;
      mobileCallManager.setMuted(next);
      set({ muted: next });
    },

    toggleCamera: async () => {
      const next = !get().videoEnabled;
      try {
        const active = await mobileCallManager.setVideoEnabled(next);
        set({ videoEnabled: active });
        syncMediaState();
      } catch {
        showNotice('Unable to toggle camera');
      }
    },

    toggleScreenShare: async () => {
      if (get().screenSharing) {
        await mobileCallManager.stopScreenShare();
        set({ screenSharing: false });
        syncMediaState();
        return;
      }
      try {
        const started = await mobileCallManager.startScreenShare();
        if (started) {
          set({ screenSharing: true });
          syncMediaState();
        }
      } catch {
        showNotice('Screen share unavailable or cancelled');
      }
    },

    switchCamera: () => {
      mobileCallManager.switchCamera();
    },

    handleCallEvent: (event) => {
      const state = get();
      switch (event.type) {
        case 'call.ringing': {
          if (state.status === 'outgoing') {
            set({ callId: event.callId, peer: event.callee });
          }
          break;
        }
        case 'call.incoming': {
          if (state.status !== 'idle') {
            sendWsFrame({ type: 'call.reject', callId: event.callId });
            return;
          }
          set({
            status: 'incoming',
            callId: event.callId,
            channelId: event.channelId,
            peer: event.caller,
            mediaType: event.mediaType ?? 'AUDIO',
          });
          void showLocalNotification({
            title: `Incoming ${event.mediaType === 'VIDEO' ? 'Video' : 'Voice'} Call`,
            subtitle: 'Open-Connect Call',
            body: `${event.caller.displayName || event.caller.username} is calling…`,
            channelId: event.channelId,
            channelTitle: event.caller.displayName || event.caller.username,
          });
          break;
        }
        case 'call.accepted': {
          if (state.callId !== event.callId) return;
          set({ status: 'connecting' });
          mobileCallManager.initPeerConnection(makeCallbacks(event.callId));
          void mobileCallManager
            .createOffer()
            .then((sdp) => {
              sendWsFrame({ type: 'call.offer', callId: event.callId, sdp });
            })
            .catch(() => {
              sendWsFrame({ type: 'call.end', callId: event.callId });
              resetCall('Failed to establish call');
            });
          break;
        }
        case 'call.offer': {
          if (state.callId !== event.callId) return;
          void mobileCallManager
            .handleRemoteOffer(event.sdp)
            .then((sdp) => {
              sendWsFrame({ type: 'call.answer', callId: event.callId, sdp });
            })
            .catch(() => {
              sendWsFrame({ type: 'call.end', callId: event.callId });
              resetCall('Failed to answer call');
            });
          break;
        }
        case 'call.answer': {
          if (state.callId !== event.callId) return;
          void mobileCallManager.handleRemoteAnswer(event.sdp);
          break;
        }
        case 'call.ice': {
          if (state.callId !== event.callId) return;
          void mobileCallManager.addRemoteIceCandidate(event.candidate);
          break;
        }
        case 'call.media': {
          if (state.callId !== event.callId) return;
          set({
            remoteVideoEnabled: event.videoEnabled,
            remoteScreenSharing: event.screenSharing,
          });
          break;
        }
        case 'call.handled': {
          if (state.callId === event.callId) {
            resetCall('Answered on another device');
          }
          break;
        }
        case 'call.ended': {
          if (state.callId === event.callId || state.status === 'outgoing') {
            resetCall(formatEndReason(event.reason));
          }
          break;
        }
        default:
          break;
      }
    },

    resetOnLogout: () => {
      const { callId } = get();
      if (callId) sendWsFrame({ type: 'call.end', callId });
      resetCall();
    },
  };
});
