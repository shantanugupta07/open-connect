import { keepLocalCopy, pick, types } from '@react-native-documents/picker';
import { Share } from 'react-native';
import { create } from 'zustand';
import type { CallPeerInfo, WsIncomingEvent } from '../api/types';
import { mobileP2pManager, type LocalFileDescriptor } from '../rtc/mobileP2pManager';
import { showLocalNotification } from '../utils/notifications';

export type P2pDirection = 'send' | 'receive';
export type P2pTransferStatus =
  | 'pending'
  | 'incoming'
  | 'connecting'
  | 'transferring'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface P2pTransferItem {
  id: string;
  direction: P2pDirection;
  channelId: string;
  peer: CallPeerInfo;
  fileName: string;
  fileSize: number;
  mimeType: string;
  status: P2pTransferStatus;
  bytesTransferred: number;
  speedBps: number;
  savedPath?: string;
  error?: string;
}

type WsSender = (payload: Record<string, unknown>) => boolean;

let sendWsFrame: WsSender = () => false;
const outgoingFiles = new Map<string, LocalFileDescriptor>();

export function registerP2pWsSender(sender: WsSender) {
  sendWsFrame = sender;
}

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface P2pState {
  transfers: P2pTransferItem[];
  pickAndSendFile: (channelId: string, peer: CallPeerInfo) => Promise<void>;
  acceptTransfer: (transferId: string) => void;
  rejectTransfer: (transferId: string) => void;
  cancelTransfer: (transferId: string) => void;
  dismissTransfer: (transferId: string) => void;
  shareSavedFile: (transferId: string) => Promise<void>;
  handleP2pEvent: (event: WsIncomingEvent) => void;
  resetOnLogout: () => void;
}

export const useP2pStore = create<P2pState>((set, get) => {
  const patchTransfer = (id: string, patch: Partial<P2pTransferItem>) => {
    set((state) => ({
      transfers: state.transfers.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  };

  return {
    transfers: [],

    pickAndSendFile: async (channelId, peer) => {
      try {
        const [picked] = await pick({ type: [types.allFiles] });
        if (!picked) return;

        const fileName = picked.name || 'file.bin';
        const [localCopy] = await keepLocalCopy({
          files: [{ uri: picked.uri, fileName }],
          destination: 'cachesDirectory',
        });
        if (!localCopy || localCopy.status !== 'success') return;

        const transferId = generateId();
        const fileDesc: LocalFileDescriptor = {
          uri: localCopy.localUri,
          name: fileName,
          size: picked.size ?? 0,
          mimeType: picked.type || 'application/octet-stream',
        };
        outgoingFiles.set(transferId, fileDesc);

        const item: P2pTransferItem = {
          id: transferId,
          direction: 'send',
          channelId,
          peer,
          fileName: fileDesc.name,
          fileSize: fileDesc.size,
          mimeType: fileDesc.mimeType,
          status: 'pending',
          bytesTransferred: 0,
          speedBps: 0,
        };

        set((state) => ({
          transfers: [item, ...state.transfers.filter((t) => t.id !== transferId)],
        }));

        const sent = sendWsFrame({
          type: 'p2p.offer',
          transferId,
          channelId,
          fileName: fileDesc.name,
          fileSize: fileDesc.size,
          mimeType: fileDesc.mimeType,
        });
        if (!sent) {
          outgoingFiles.delete(transferId);
          patchTransfer(transferId, { status: 'failed', error: 'Not connected to server' });
        }
      } catch {
        // user cancelled picker
      }
    },

    acceptTransfer: (transferId) => {
      patchTransfer(transferId, { status: 'connecting' });
      sendWsFrame({ type: 'p2p.accept', transferId });
    },

    rejectTransfer: (transferId) => {
      sendWsFrame({ type: 'p2p.reject', transferId });
      set((state) => ({ transfers: state.transfers.filter((t) => t.id !== transferId) }));
    },

    cancelTransfer: (transferId) => {
      outgoingFiles.delete(transferId);
      mobileP2pManager.cleanup(transferId);
      sendWsFrame({ type: 'p2p.cancel', transferId });
      patchTransfer(transferId, { status: 'cancelled' });
    },

    dismissTransfer: (transferId) => {
      outgoingFiles.delete(transferId);
      set((state) => ({ transfers: state.transfers.filter((t) => t.id !== transferId) }));
    },

    shareSavedFile: async (transferId) => {
      const item = get().transfers.find((t) => t.id === transferId);
      if (!item?.savedPath) return;
      try {
        await Share.share({
          url: `file://${item.savedPath}`,
          title: item.fileName,
        });
      } catch {
        // ignore share dismiss
      }
    },

    handleP2pEvent: (event) => {
      switch (event.type) {
        case 'p2p.incoming': {
          const item: P2pTransferItem = {
            id: event.transferId,
            direction: 'receive',
            channelId: event.channelId,
            peer: event.sender,
            fileName: event.fileName,
            fileSize: event.fileSize,
            mimeType: event.mimeType,
            status: 'incoming',
            bytesTransferred: 0,
            speedBps: 0,
          };
          set((state) => ({
            transfers: [item, ...state.transfers.filter((t) => t.id !== event.transferId)],
          }));
          void showLocalNotification({
            title: 'Incoming P2P File',
            subtitle: event.sender.displayName || event.sender.username,
            body: `Wants to send ${event.fileName}`,
            channelId: event.channelId,
            channelTitle: event.sender.displayName || event.sender.username,
          });
          break;
        }
        case 'p2p.accepted': {
          const file = outgoingFiles.get(event.transferId);
          if (!file) {
            sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
            return;
          }
          patchTransfer(event.transferId, { status: 'connecting' });
          void mobileP2pManager
            .startSender(event.transferId, file, {
              onIceCandidate: (candidate) => {
                sendWsFrame({ type: 'p2p.ice', transferId: event.transferId, candidate });
              },
              onProgress: (bytesTransferred, speedBps) => {
                patchTransfer(event.transferId, {
                  status: 'transferring',
                  bytesTransferred,
                  speedBps,
                });
              },
              onComplete: () => {
                outgoingFiles.delete(event.transferId);
                patchTransfer(event.transferId, {
                  status: 'completed',
                  bytesTransferred: file.size,
                });
                sendWsFrame({ type: 'p2p.complete', transferId: event.transferId });
              },
              onError: (message) => {
                outgoingFiles.delete(event.transferId);
                patchTransfer(event.transferId, { status: 'failed', error: message });
                sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
              },
            })
            .then((sdp) => {
              sendWsFrame({ type: 'p2p.sdp.offer', transferId: event.transferId, sdp });
            })
            .catch((err) => {
              outgoingFiles.delete(event.transferId);
              patchTransfer(event.transferId, {
                status: 'failed',
                error: err instanceof Error ? err.message : 'Offer failed',
              });
              sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
            });
          break;
        }
        case 'p2p.sdp.offer': {
          const item = get().transfers.find((t) => t.id === event.transferId);
          if (!item) return;
          void mobileP2pManager
            .handleReceiverOffer(event.transferId, event.sdp, item.fileName, item.fileSize, {
              onIceCandidate: (candidate) => {
                sendWsFrame({ type: 'p2p.ice', transferId: event.transferId, candidate });
              },
              onProgress: (bytesTransferred, speedBps) => {
                patchTransfer(event.transferId, {
                  status: 'transferring',
                  bytesTransferred,
                  speedBps,
                });
              },
              onComplete: (savedPath) => {
                patchTransfer(event.transferId, {
                  status: 'completed',
                  bytesTransferred: item.fileSize,
                  savedPath,
                });
              },
              onError: (message) => {
                patchTransfer(event.transferId, { status: 'failed', error: message });
                sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
              },
            })
            .then((sdp) => {
              sendWsFrame({ type: 'p2p.sdp.answer', transferId: event.transferId, sdp });
            })
            .catch(() => {
              patchTransfer(event.transferId, { status: 'failed', error: 'Answer failed' });
              sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
            });
          break;
        }
        case 'p2p.sdp.answer': {
          void mobileP2pManager.handleSenderAnswer(event.transferId, event.sdp);
          break;
        }
        case 'p2p.ice': {
          void mobileP2pManager.addRemoteIceCandidate(event.transferId, event.candidate);
          break;
        }
        case 'p2p.handled': {
          set((state) => ({
            transfers: state.transfers.filter((t) => t.id !== event.transferId),
          }));
          break;
        }
        case 'p2p.ended': {
          outgoingFiles.delete(event.transferId);
          mobileP2pManager.cleanup(event.transferId);
          const item = get().transfers.find((t) => t.id === event.transferId);
          if (item && item.status !== 'completed') {
            patchTransfer(event.transferId, {
              status: event.reason === 'CANCELLED' ? 'cancelled' : 'failed',
              error: event.reason,
            });
          }
          break;
        }
        default:
          break;
      }
    },

    resetOnLogout: () => {
      outgoingFiles.clear();
      mobileP2pManager.cleanupAll();
      set({ transfers: [] });
    },
  };
});
