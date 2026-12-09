import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { CallPeerInfo, WsIncomingEvent } from '../api/types';
import { voiceCallManager } from '../rtc/voiceCallManager';

export type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected';

type WsSender = (payload: Record<string, unknown>) => boolean;

let sendWsFrame: WsSender = () => false;

export function registerCallWsSender(sender: WsSender) {
  sendWsFrame = sender;
}

interface CallState {
  status: CallStatus;
  callId: string | null;
  channelId: string | null;
  peer: CallPeerInfo | null;
  muted: boolean;
  connectedAt: number | null;
  notice: string | null;

  startCall: (channelId: string, peer: CallPeerInfo) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  endCall: () => void;
  toggleMute: () => void;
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

    const resetCall = (notice?: string) => {
      voiceCallManager.cleanup();
      set({
        status: 'idle',
        callId: null,
        channelId: null,
        peer: null,
        muted: false,
        connectedAt: null,
      });
      if (notice) showNotice(notice);
    };

    const makeRtcCallbacks = (callId: string) => ({
      onIceCandidate: (candidate: RTCIceCandidateInit) => {
        sendWsFrame({ type: 'call.ice', callId, candidate });
      },
      onConnected: () => {
        voiceCallManager.stopRingtone();
        set({ status: 'connected', connectedAt: Date.now() });
      },
      onDisconnected: () => {
        const current = get();
        if (current.callId === callId && current.status !== 'idle') {
          sendWsFrame({ type: 'call.end', callId });
          resetCall('Call disconnected');
        }
      },
    });

    return {
      status: 'idle',
      callId: null,
      channelId: null,
      peer: null,
      muted: false,
      connectedAt: null,
      notice: null,

      startCall: async (channelId, peer) => {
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

        set({
          status: 'outgoing',
          callId: null,
          channelId,
          peer,
          muted: !hasMic,
          connectedAt: null,
        });
        if (!hasMic) showNotice('No microphone detected — connected in listen-only mode');
        voiceCallManager.startRingtone('outgoing');
        sendWsFrame({ type: 'call.invite', channelId });
      },

      acceptCall: async () => {
        const { callId, status } = get();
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

        if (!hasMic) showNotice('No microphone detected — connected in listen-only mode');
        set({ status: 'connecting', muted: !hasMic });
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
              set({ callId: event.callId, channelId: event.channelId, peer: event.callee });
            }
            break;
          }

          case 'call.incoming': {
            if (get().status !== 'idle') {
              sendWsFrame({ type: 'call.reject', callId: event.callId });
              return;
            }
            set({
              status: 'incoming',
              callId: event.callId,
              channelId: event.channelId,
              peer: event.caller,
              muted: false,
              connectedAt: null,
            });
            voiceCallManager.startRingtone('incoming');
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
              .catch(() => {
                sendWsFrame({ type: 'call.end', callId: event.callId });
                resetCall('Failed to start audio connection');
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
              .catch(() => {
                sendWsFrame({ type: 'call.end', callId: event.callId });
                resetCall('Failed to connect audio');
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

          case 'call.ended': {
            const current = get();
            if (current.status === 'idle' && !current.callId) {
              // e.g. BUSY / OFFLINE arrived right after invite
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
