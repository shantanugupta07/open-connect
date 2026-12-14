import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { CallPeerInfo, WsIncomingEvent } from '../api/types';
import { openP2pDiskWriter, type P2pDiskWriter } from '../rtc/desktopBridge';
import { p2pFileManager } from '../rtc/p2pFileManager';
import { generateUuid } from '../utils/crypto';
import { notifyIncomingP2p } from '../utils/notifications';

export type P2pTransferStatus =
  | 'waiting'
  | 'incoming'
  | 'connecting'
  | 'transferring'
  | 'completed'
  | 'declined'
  | 'cancelled'
  | 'failed';

export interface P2pTransferItem {
  id: string;
  channelId: string;
  direction: 'send' | 'receive';
  peer: CallPeerInfo;
  fileName: string;
  fileSize: number;
  mimeType: string;
  status: P2pTransferStatus;
  bytesTransferred: number;
  speedBps: number;
  downloadUrl: string | null;
  savedPath: string | null;
  diskStreaming: boolean;
  error: string | null;
}

type WsSender = (payload: Record<string, unknown>) => boolean;

let sendWsFrame: WsSender = () => false;

export function registerP2pWsSender(sender: WsSender) {
  sendWsFrame = sender;
}

const outgoingFiles = new Map<string, File>();
const pendingDiskWriters = new Map<string, P2pDiskWriter>();

function triggerSaveDownload(url: string, fileName: string) {
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    // user can still click Save manually in the overlay
  }
}

interface P2pState {
  transfers: P2pTransferItem[];

  sendFileP2p: (channelId: string, peer: CallPeerInfo, file: File) => void;
  acceptTransfer: (transferId: string) => Promise<void>;
  rejectTransfer: (transferId: string) => void;
  cancelTransfer: (transferId: string) => void;
  dismissTransfer: (transferId: string) => void;
  handleP2pEvent: (event: WsIncomingEvent) => void;
  resetOnLogout: () => void;
}

const globalForP2p = globalThis as unknown as {
  __openConnectP2pStore?: UseBoundStore<StoreApi<P2pState>>;
};

function createP2pStore(): UseBoundStore<StoreApi<P2pState>> {
  return create<P2pState>((set, get) => {
    const patchTransfer = (id: string, patch: Partial<P2pTransferItem>) => {
      set((state) => ({
        transfers: state.transfers.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }));
    };

    const removeTransfer = (id: string) => {
      const existing = get().transfers.find((t) => t.id === id);
      if (existing?.downloadUrl) {
        URL.revokeObjectURL(existing.downloadUrl);
      }
      const pendingWriter = pendingDiskWriters.get(id);
      if (pendingWriter) {
        pendingDiskWriters.delete(id);
        void pendingWriter.abort();
      }
      outgoingFiles.delete(id);
      p2pFileManager.cleanup(id);
      set((state) => ({
        transfers: state.transfers.filter((t) => t.id !== id),
      }));
    };

    return {
      transfers: [],

      sendFileP2p: (channelId, peer, file) => {
        if (file.size <= 0) return;
        const transferId = generateUuid();
        outgoingFiles.set(transferId, file);

        const item: P2pTransferItem = {
          id: transferId,
          channelId,
          direction: 'send',
          peer,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'application/octet-stream',
          status: 'waiting',
          bytesTransferred: 0,
          speedBps: 0,
          downloadUrl: null,
          savedPath: null,
          diskStreaming: false,
          error: null,
        };

        set((state) => ({
          transfers: [item, ...state.transfers.filter((t) => t.id !== transferId)],
        }));

        const sent = sendWsFrame({
          type: 'p2p.offer',
          transferId,
          channelId,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'application/octet-stream',
        });

        if (!sent) {
          outgoingFiles.delete(transferId);
          patchTransfer(transferId, { status: 'failed', error: 'Not connected to server' });
        }
      },

      acceptTransfer: async (transferId) => {
        const item = get().transfers.find((t) => t.id === transferId);
        if (!item || item.status !== 'incoming') return;

        // Open direct-to-disk writer inside user click gesture (Electron, Tauri, or Chrome/Edge)
        let writer: P2pDiskWriter | null = null;
        try {
          const opened = await openP2pDiskWriter(transferId, item.fileName);
          if (opened === 'cancelled') {
            return; // User cancelled Save dialog; keep incoming card open so they can retry or decline
          }
          writer = opened;
        } catch (err) {
          patchTransfer(transferId, {
            status: 'failed',
            error: err instanceof Error ? err.message : 'Unable to open file for saving',
          });
          sendWsFrame({ type: 'p2p.reject', transferId });
          return;
        }

        if (writer) {
          pendingDiskWriters.set(transferId, writer);
        }
        patchTransfer(transferId, {
          status: 'connecting',
          diskStreaming: writer !== null,
          savedPath: writer?.savedPath ?? null,
          error: null,
        });
        sendWsFrame({ type: 'p2p.accept', transferId });
      },

      rejectTransfer: (transferId) => {
        sendWsFrame({ type: 'p2p.reject', transferId });
        removeTransfer(transferId);
      },

      cancelTransfer: (transferId) => {
        const pendingWriter = pendingDiskWriters.get(transferId);
        if (pendingWriter) {
          pendingDiskWriters.delete(transferId);
          void pendingWriter.abort();
        }
        p2pFileManager.cleanup(transferId);
        outgoingFiles.delete(transferId);
        sendWsFrame({ type: 'p2p.cancel', transferId });
        patchTransfer(transferId, { status: 'cancelled', speedBps: 0, error: 'Cancelled' });
      },

      dismissTransfer: (transferId) => {
        removeTransfer(transferId);
      },

      resetOnLogout: () => {
        for (const t of get().transfers) {
          if (t.downloadUrl) URL.revokeObjectURL(t.downloadUrl);
        }
        for (const w of pendingDiskWriters.values()) {
          void w.abort();
        }
        pendingDiskWriters.clear();
        outgoingFiles.clear();
        p2pFileManager.cleanupAll();
        set({ transfers: [] });
      },

      handleP2pEvent: (event) => {
        switch (event.type) {
          case 'p2p.pending': {
            patchTransfer(event.transferId, { status: 'waiting', peer: event.receiver });
            break;
          }

          case 'p2p.incoming': {
            const existing = get().transfers.some((t) => t.id === event.transferId);
            if (existing) return;
            const item: P2pTransferItem = {
              id: event.transferId,
              channelId: event.channelId,
              direction: 'receive',
              peer: event.sender,
              fileName: event.fileName,
              fileSize: event.fileSize,
              mimeType: event.mimeType,
              status: 'incoming',
              bytesTransferred: 0,
              speedBps: 0,
              downloadUrl: null,
              savedPath: null,
              diskStreaming: false,
              error: null,
            };
            set((state) => ({ transfers: [item, ...state.transfers] }));
            notifyIncomingP2p({
              senderName: event.sender.displayName || event.sender.username,
              fileName: event.fileName,
              fileSize: event.fileSize,
              channelId: event.channelId,
            });
            break;
          }

          case 'p2p.handled': {
            removeTransfer(event.transferId);
            break;
          }

          case 'p2p.accepted': {
            const file = outgoingFiles.get(event.transferId);
            if (!file) {
              sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
              patchTransfer(event.transferId, { status: 'failed', error: 'File handle no longer available' });
              return;
            }
            patchTransfer(event.transferId, { status: 'connecting', error: null });
            void p2pFileManager
              .startSender(event.transferId, file, {
                onIceCandidate: (candidate) => {
                  sendWsFrame({ type: 'p2p.ice', transferId: event.transferId, candidate });
                },
                onProgress: (bytesTransferred, speedBps) => {
                  patchTransfer(event.transferId, { status: 'transferring', bytesTransferred, speedBps });
                },
                onComplete: () => {
                  outgoingFiles.delete(event.transferId);
                  patchTransfer(event.transferId, {
                    status: 'completed',
                    bytesTransferred: file.size,
                    speedBps: 0,
                  });
                  sendWsFrame({ type: 'p2p.complete', transferId: event.transferId });
                },
                onError: (message) => {
                  outgoingFiles.delete(event.transferId);
                  patchTransfer(event.transferId, { status: 'failed', speedBps: 0, error: message });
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
                  error: err instanceof Error ? err.message : 'Failed to start P2P connection',
                });
                sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
              });
            break;
          }

          case 'p2p.sdp.offer': {
            const item = get().transfers.find((t) => t.id === event.transferId);
            if (!item || item.direction !== 'receive') return;
            const diskWriter = pendingDiskWriters.get(event.transferId) ?? null;
            pendingDiskWriters.delete(event.transferId);
            patchTransfer(event.transferId, { status: 'connecting', error: null });
            void p2pFileManager
              .handleReceiverOffer(event.transferId, event.sdp, item.fileSize, item.mimeType, diskWriter, {
                onIceCandidate: (candidate) => {
                  sendWsFrame({ type: 'p2p.ice', transferId: event.transferId, candidate });
                },
                onProgress: (bytesTransferred, speedBps) => {
                  patchTransfer(event.transferId, { status: 'transferring', bytesTransferred, speedBps });
                },
                onComplete: (res) => {
                  patchTransfer(event.transferId, {
                    status: 'completed',
                    bytesTransferred: item.fileSize,
                    speedBps: 0,
                    downloadUrl: res?.blobUrl ?? null,
                    savedPath: res?.savedPath ?? item.savedPath,
                  });
                  if (res?.blobUrl) {
                    triggerSaveDownload(res.blobUrl, item.fileName);
                  }
                },
                onError: (message) => {
                  patchTransfer(event.transferId, { status: 'failed', speedBps: 0, error: message });
                  sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
                },
              })
              .then((sdp) => {
                sendWsFrame({ type: 'p2p.sdp.answer', transferId: event.transferId, sdp });
              })
              .catch((err) => {
                patchTransfer(event.transferId, {
                  status: 'failed',
                  error: err instanceof Error ? err.message : 'Failed to answer P2P connection',
                });
                sendWsFrame({ type: 'p2p.cancel', transferId: event.transferId });
              });
            break;
          }

          case 'p2p.sdp.answer': {
            void p2pFileManager.handleSenderAnswer(event.transferId, event.sdp);
            break;
          }

          case 'p2p.ice': {
            void p2pFileManager.addIceCandidate(event.transferId, event.candidate);
            break;
          }

          case 'p2p.ended': {
            if (event.reason === 'COMPLETED') {
              return;
            }
            const item = get().transfers.find((t) => t.id === event.transferId);
            if (!item || item.status === 'completed') return;
            p2pFileManager.cleanup(event.transferId);
            outgoingFiles.delete(event.transferId);

            const reasonMap: Record<string, { status: P2pTransferStatus; error: string }> = {
              REJECTED: { status: 'declined', error: 'Declined by recipient' },
              OFFLINE: { status: 'failed', error: 'Recipient is offline' },
              EXPIRED: { status: 'failed', error: 'Transfer offer expired' },
              PEER_DISCONNECTED: { status: 'failed', error: 'Peer disconnected' },
              CANCELLED: { status: 'cancelled', error: 'Transfer cancelled' },
            };
            const mapped = reasonMap[event.reason] ?? { status: 'cancelled', error: 'Transfer ended' };
            patchTransfer(event.transferId, { status: mapped.status, speedBps: 0, error: mapped.error });
            break;
          }

          default:
            break;
        }
      },
    };
  });
}

export const useP2pStore: UseBoundStore<StoreApi<P2pState>> =
  globalForP2p.__openConnectP2pStore ?? (globalForP2p.__openConnectP2pStore = createP2pStore());
