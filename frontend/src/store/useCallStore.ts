import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { CallMediaType, CallPeerInfo, WsIncomingEvent } from '../api/types';
import {
  injectNativeRemoteInput,
  isDesktopApp,
  onNativePanicStop,
  setNativeControlArmed,
  type RemoteInputEvent,
} from '../rtc/desktopBridge';
import { voiceCallManager } from '../rtc/voiceCallManager';
import { notifyIncomingCall } from '../utils/notifications';

export type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected';
export type RemoteControlState =
  | 'none'
  | 'requested_by_me'
  | 'requested_by_peer'
  | 'controlling'
  | 'controlled';

type WsSender = (payload: Record<string, unknown>) => boolean;

let sendWsFrame: WsSender = () => false;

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
  systemAudioActive: boolean;
  systemAudioMuted: boolean;
  remoteVideoEnabled: boolean;
  remoteScreenSharing: boolean;
  controlState: RemoteControlState;
  localVideoStream: MediaStream | null;
  remoteStream: MediaStream | null;
  connectedAt: number | null;
  notice: string | null;

  startCall: (channelId: string, peer: CallPeerInfo, mediaType?: CallMediaType) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  endCall: () => void;
  toggleMute: () => void;
  toggleSystemAudio: () => void;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  requestControl: () => void;
  respondControl: (granted: boolean) => Promise<void>;
  revokeControl: (reason?: string) => void;
  sendControlInput: (event: RemoteInputEvent) => void;
  escalateCall: (inviteUserId: string) => void;
  resetSilently: () => void;
  clearNotice: () => void;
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
      return 'Call ended (peer disconnected)';
    case 'CANCELLED':
      return 'Call cancelled';
    case 'EXPIRED':
      return 'Call is no longer active';
    default:
      return 'Call ended';
  }
}

const globalForCall = globalThis as unknown as {
  __openConnectCallStore?: UseBoundStore<StoreApi<CallState>>;
};

function createCallStore(): UseBoundStore<StoreApi<CallState>> {
  let noticeTimer: number | null = null;

  return create<CallState>((set, get) => {
    const showNotice = (msg: string) => {
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      set({ notice: msg });
      noticeTimer = window.setTimeout(() => {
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
      void setNativeControlArmed(false);
      voiceCallManager.cleanup();
      set({
        status: 'idle',
        mediaType: 'AUDIO',
        callId: null,
        channelId: null,
        peer: null,
        muted: false,
        videoEnabled: false,
        screenSharing: false,
        systemAudioActive: false,
        systemAudioMuted: false,
        remoteVideoEnabled: false,
        remoteScreenSharing: false,
        controlState: 'none',
        localVideoStream: null,
        remoteStream: null,
        connectedAt: null,
      });
      if (notice) showNotice(notice);
    };

    onNativePanicStop(() => {
      if (get().controlState === 'controlled') {
        get().revokeControl('PANIC_STOP');
      }
    });

    const makeRtcCallbacks = (callId: string) => ({
      onIceCandidate: (candidate: RTCIceCandidateInit) => {
        sendWsFrame({ type: 'call.ice', callId, candidate });
      },
      onConnected: () => {
        voiceCallManager.stopRingtone();
        voiceCallManager.playCue('connected');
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
      onControlInput: (event: RemoteInputEvent) => {
        const current = get();
        if (current.controlState === 'controlled' && current.screenSharing) {
          injectNativeRemoteInput(event);
        }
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
      systemAudioActive: false,
      systemAudioMuted: false,
      remoteVideoEnabled: false,
      remoteScreenSharing: false,
      controlState: 'none',
      localVideoStream: null,
      remoteStream: null,
      connectedAt: null,
      notice: null,

      startCall: async (channelId, peer, mediaType = 'AUDIO') => {
        if (get().status !== 'idle') return;
        let hasMic = true;
        try {
          const stream = await voiceCallManager.acquireMicrophone();
          hasMic = stream !== null;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Microphone access denied';
          showNotice(msg);
          return;
        }

        let videoEnabled = false;
        let localVideoStream: MediaStream | null = null;
        if (mediaType === 'VIDEO') {
          try {
            const res = await voiceCallManager.setCameraEnabled(true);
            videoEnabled = res.active;
            localVideoStream = res.previewStream;
            if (!videoEnabled) {
              showNotice('No webcam detected — you can still watch & share screen');
            }
          } catch {
            showNotice('Camera permission denied — continuing with audio');
          }
        }

        set({
          status: 'outgoing',
          mediaType,
          callId: null,
          channelId,
          peer,
          muted: !hasMic,
          videoEnabled,
          screenSharing: false,
          remoteVideoEnabled: mediaType === 'VIDEO',
          remoteScreenSharing: false,
          localVideoStream,
          remoteStream: null,
          connectedAt: null,
        });
        if (!hasMic) showNotice('No microphone detected — connected in listen-only mode');
        voiceCallManager.startRingtone('outgoing');
        sendWsFrame({ type: 'call.invite', channelId, mediaType });
      },

      acceptCall: async () => {
        const { callId, status, mediaType } = get();
        if (status !== 'incoming' || !callId) return;
        voiceCallManager.stopRingtone();

        let hasMic = true;
        try {
          const stream = await voiceCallManager.acquireMicrophone();
          hasMic = stream !== null;
        } catch (err) {
          sendWsFrame({ type: 'call.reject', callId });
          const msg = err instanceof Error ? err.message : 'Microphone access denied';
          resetCall(msg);
          return;
        }

        let videoEnabled = false;
        let localVideoStream: MediaStream | null = null;
        if (mediaType === 'VIDEO') {
          try {
            const res = await voiceCallManager.setCameraEnabled(true);
            videoEnabled = res.active;
            localVideoStream = res.previewStream;
            if (!videoEnabled) {
              showNotice('No webcam detected — connected in receive-only video');
            }
          } catch {
            showNotice('Camera permission denied — continuing with audio');
          }
        }

        if (!hasMic) showNotice('No microphone detected — connected in listen-only mode');
        set({ status: 'connecting', muted: !hasMic, videoEnabled, localVideoStream });
        sendWsFrame({ type: 'call.accept', callId });
      },

      rejectCall: () => {
        const { callId, status } = get();
        if (status !== 'incoming' || !callId) return;
        sendWsFrame({ type: 'call.reject', callId });
        resetCall();
      },

      endCall: () => {
        const { callId, status } = get();
        if (status === 'idle') return;
        if (callId) {
          sendWsFrame({ type: status === 'outgoing' ? 'call.cancel' : 'call.end', callId });
        }
        resetCall();
      },

      toggleMute: () => {
        const next = !get().muted;
        voiceCallManager.setMuted(next);
        set({ muted: next });
      },

      toggleSystemAudio: () => {
        if (!get().systemAudioActive) return;
        const next = !get().systemAudioMuted;
        voiceCallManager.setSystemAudioMuted(next);
        set({ systemAudioMuted: next });
      },

      toggleCamera: async () => {
        const next = !get().videoEnabled;
        try {
          const res = await voiceCallManager.setCameraEnabled(next);
          if (next && !res.active) {
            showNotice('No webcam found on this device');
            return;
          }
          set({ videoEnabled: res.active, localVideoStream: res.previewStream });
          syncMediaState();
        } catch (err) {
          showNotice(err instanceof Error ? err.message : 'Unable to toggle camera');
        }
      },

      toggleScreenShare: async () => {
        if (get().screenSharing) {
          if (get().controlState === 'controlled' || get().controlState === 'requested_by_peer') {
            get().revokeControl('SCREEN_SHARE_STOPPED');
          }
          const preview = await voiceCallManager.stopScreenShare();
          set({
            screenSharing: false,
            systemAudioActive: false,
            systemAudioMuted: false,
            localVideoStream: preview,
          });
          syncMediaState();
          return;
        }
        try {
          const { previewStream, hasSystemAudio } = await voiceCallManager.startScreenShare(() => {
            if (get().controlState === 'controlled' || get().controlState === 'requested_by_peer') {
              get().revokeControl('SCREEN_SHARE_STOPPED');
            }
            void voiceCallManager.stopScreenShare().then((nextPreview) => {
              set({
                screenSharing: false,
                systemAudioActive: false,
                systemAudioMuted: false,
                localVideoStream: nextPreview,
              });
              syncMediaState();
            });
          });
          if (previewStream) {
            set({
              screenSharing: true,
              systemAudioActive: hasSystemAudio,
              systemAudioMuted: false,
              localVideoStream: previewStream,
            });
            syncMediaState();
            showNotice(
              hasSystemAudio
                ? 'Sharing screen with system audio'
                : 'Sharing screen (no system audio source detected)'
            );
          }
        } catch (err) {
          if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
            return;
          }
          showNotice(err instanceof Error ? err.message : 'Unable to share screen');
        }
      },

      requestControl: () => {
        const { callId, remoteScreenSharing, controlState } = get();
        if (!callId || !remoteScreenSharing || controlState !== 'none') return;
        set({ controlState: 'requested_by_me' });
        sendWsFrame({ type: 'call.control.request', callId });
      },

      respondControl: async (granted) => {
        const { callId, controlState } = get();
        if (!callId || controlState !== 'requested_by_peer') return;
        if (granted && !isDesktopApp()) {
          showNotice('Open-Connect Desktop App is required on your PC to allow remote control');
          sendWsFrame({ type: 'call.control.grant', callId, granted: false });
          set({ controlState: 'none' });
          return;
        }
        await setNativeControlArmed(granted);
        sendWsFrame({ type: 'call.control.grant', callId, granted });
        set({ controlState: granted ? 'controlled' : 'none' });
      },

      revokeControl: (reason = 'REVOKED') => {
        const { callId, controlState } = get();
        void setNativeControlArmed(false);
        if (callId && controlState !== 'none') {
          sendWsFrame({ type: 'call.control.revoke', callId, reason });
        }
        set({ controlState: 'none' });
        if (reason === 'PANIC_STOP') {
          showNotice('Remote control stopped (emergency shortcut)');
        }
      },

      sendControlInput: (event) => {
        if (get().controlState === 'controlling') {
          voiceCallManager.sendControlInput(event);
        }
      },

      escalateCall: (inviteUserId) => {
        const { callId, mediaType, videoEnabled, screenSharing } = get();
        if (!callId) return;
        const effectiveMedia = videoEnabled || screenSharing || mediaType === 'VIDEO' ? 'VIDEO' : 'AUDIO';
        sendWsFrame({
          type: 'call.escalate',
          callId,
          inviteUserId,
          mediaType: effectiveMedia,
        });
      },

      resetSilently: () => {
        resetCall();
      },

      clearNotice: () => set({ notice: null }),

      resetOnLogout: () => {
        const { callId } = get();
        if (callId) sendWsFrame({ type: 'call.end', callId });
        resetCall();
      },

      handleCallEvent: (event) => {
        switch (event.type) {
          case 'call.ringing': {
            if (get().status === 'outgoing') {
              set({
                callId: event.callId,
                channelId: event.channelId,
                peer: event.callee,
                mediaType: event.mediaType ?? get().mediaType,
              });
            }
            break;
          }

          case 'call.incoming': {
            if (get().status !== 'idle') {
              sendWsFrame({ type: 'call.reject', callId: event.callId });
              return;
            }
            const incomingType = event.mediaType ?? 'AUDIO';
            set({
              status: 'incoming',
              mediaType: incomingType,
              callId: event.callId,
              channelId: event.channelId,
              peer: event.caller,
              muted: false,
              videoEnabled: false,
              screenSharing: false,
              remoteVideoEnabled: incomingType === 'VIDEO',
              remoteScreenSharing: false,
              localVideoStream: null,
              remoteStream: null,
              connectedAt: null,
            });
            voiceCallManager.startRingtone('incoming');
            notifyIncomingCall({
              callerName: event.caller.displayName || event.caller.username,
              mediaType: incomingType,
              channelId: event.channelId,
            });
            break;
          }

          case 'call.accepted': {
            const current = get();
            if (current.callId !== event.callId) return;
            voiceCallManager.stopRingtone();
            set({ status: 'connecting' });
            void voiceCallManager
              .createOffer(makeRtcCallbacks(event.callId))
              .then((sdp) => {
                sendWsFrame({ type: 'call.offer', callId: event.callId, sdp });
              })
              .catch((err) => {
                console.error('[RTC] createOffer failed:', err);
                sendWsFrame({ type: 'call.end', callId: event.callId });
                const detail = err instanceof Error ? err.message : String(err);
                resetCall(`Failed to start media: ${detail}`);
              });
            break;
          }

          case 'call.handled': {
            if (get().callId === event.callId) {
              resetCall('Answered on another device');
            }
            break;
          }

          case 'call.offer': {
            const current = get();
            if (current.callId !== event.callId) return;
            void voiceCallManager
              .handleOffer(event.sdp, makeRtcCallbacks(event.callId))
              .then((sdp) => {
                sendWsFrame({ type: 'call.answer', callId: event.callId, sdp });
              })
              .catch((err) => {
                console.error('[RTC] handleOffer failed:', err);
                sendWsFrame({ type: 'call.end', callId: event.callId });
                const detail = err instanceof Error ? err.message : String(err);
                resetCall(`Failed to connect media: ${detail}`);
              });
            break;
          }

          case 'call.answer': {
            if (get().callId !== event.callId) return;
            void voiceCallManager.handleAnswer(event.sdp);
            break;
          }

          case 'call.ice': {
            if (get().callId !== event.callId) return;
            void voiceCallManager.addIceCandidate(event.candidate);
            break;
          }

          case 'call.media': {
            if (get().callId !== event.callId) return;
            const prevControl = get().controlState;
            const nextControl = !event.screenSharing && (prevControl === 'controlling' || prevControl === 'requested_by_me')
              ? 'none'
              : prevControl;
            set({
              remoteVideoEnabled: event.videoEnabled,
              remoteScreenSharing: event.screenSharing,
              controlState: nextControl,
            });
            break;
          }

          case 'call.control.request': {
            const current = get();
            if (current.callId !== event.callId || !current.screenSharing) {
              sendWsFrame({ type: 'call.control.grant', callId: event.callId, granted: false });
              return;
            }
            set({ controlState: 'requested_by_peer' });
            break;
          }

          case 'call.control.grant': {
            if (get().callId !== event.callId) return;
            if (event.granted) {
              set({ controlState: 'controlling' });
              showNotice('Remote control granted — click the shared screen to control');
            } else {
              set({ controlState: 'none' });
              showNotice('Remote control request was declined');
            }
            break;
          }

          case 'call.control.revoke': {
            if (get().callId !== event.callId) return;
            void setNativeControlArmed(false);
            set({ controlState: 'none' });
            showNotice('Remote control ended');
            break;
          }

          case 'call.ended': {
            const current = get();
            if (current.status === 'idle' && !current.callId) {
              if (event.reason === 'BUSY' || event.reason === 'OFFLINE') {
                showNotice(formatEndReason(event.reason));
              }
              return;
            }
            if (current.callId && current.callId !== event.callId && current.status !== 'outgoing') {
              return;
            }
            resetCall(formatEndReason(event.reason));
            break;
          }

          default:
            break;
        }
      },
    };
  });
}

export const useCallStore: UseBoundStore<StoreApi<CallState>> =
  globalForCall.__openConnectCallStore ?? (globalForCall.__openConnectCallStore = createCallStore());
