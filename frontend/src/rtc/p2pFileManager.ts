import type { P2pDiskWriter } from './desktopBridge';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

const CHUNK_SIZE = 16 * 1024; // 16 KB chunks (safe across all WebRTC SCTP stacks & OS UDP buffers)
const BUFFER_HIGH_WATER = 128 * 1024; // 128 KB (stays safely under Linux's 212 KB default UDP wmem)
const BUFFER_LOW_WATER = 32 * 1024; // 32 KB
const DISK_FLUSH_BATCH_BYTES = 1024 * 1024; // Coalesce incoming 16 KB chunks into 1 MB disk writes (64x fewer IPC calls)

export interface P2pTransferCallbacks {
  onIceCandidate: (candidate: RTCIceCandidateInit) => void;
  onProgress: (bytesTransferred: number, speedBps: number) => void;
  onComplete: (result?: { blobUrl?: string; savedPath?: string | null }) => void;
  onError: (message: string) => void;
}

interface TransferSession {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  cancelled: boolean;
  diskWriter: P2pDiskWriter | null;
}

class P2pFileManager {
  private sessions = new Map<string, TransferSession>();

  async startSender(
    transferId: string,
    file: File,
    callbacks: P2pTransferCallbacks
  ): Promise<RTCSessionDescriptionInit> {
    this.cleanup(transferId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const dc = pc.createDataChannel('file-transfer', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = BUFFER_LOW_WATER;

    const session: TransferSession = {
      pc,
      dc,
      pendingIce: [],
      remoteDescSet: false,
      cancelled: false,
      diskWriter: null,
    };
    this.sessions.set(transferId, session);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !session.cancelled) {
        callbacks.onIceCandidate(ev.candidate.toJSON());
      }
    };

    pc.onconnectionstatechange = () => {
      if (session.cancelled) return;
      if (pc.connectionState === 'failed') {
        this.cleanup(transferId);
        callbacks.onError('Direct peer connection failed');
      }
    };

    let finished = false;
    dc.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as { type?: string };
        if (msg.type === 'ack' && !finished) {
          finished = true;
          this.cleanup(transferId);
          callbacks.onComplete();
        }
      } catch {
        // ignore
      }
    };

    dc.onerror = () => {
      if (!finished && !session.cancelled) {
        this.cleanup(transferId);
        callbacks.onError('DataChannel transfer error');
      }
    };

    dc.onopen = () => {
      void this.pumpFileChunks(transferId, session, dc, file, callbacks);
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    return offer;
  }

  private async pumpFileChunks(
    transferId: string,
    session: TransferSession,
    dc: RTCDataChannel,
    file: File,
    callbacks: P2pTransferCallbacks
  ): Promise<void> {
    const startTime = performance.now();
    let offset = 0;
    let lastReport = 0;

    try {
      while (offset < file.size) {
        if (session.cancelled || dc.readyState !== 'open') {
          return;
        }

        // Backpressure: wait until SCTP send buffer drains below low-water mark
        if (dc.bufferedAmount > BUFFER_HIGH_WATER) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              dc.removeEventListener('bufferedamountlow', onLow);
              dc.removeEventListener('close', onLow);
              resolve();
            };
            dc.addEventListener('bufferedamountlow', onLow);
            dc.addEventListener('close', onLow);
          });
          if (session.cancelled || dc.readyState !== 'open') {
            return;
          }
        }

        const slice = file.slice(offset, offset + CHUNK_SIZE);
        const buf = await slice.arrayBuffer();
        if (session.cancelled || dc.readyState !== 'open') {
          return;
        }
        dc.send(buf);
        offset += buf.byteLength;

        const now = performance.now();
        if (now - lastReport >= 120 || offset >= file.size) {
          lastReport = now;
          const elapsedSec = Math.max((now - startTime) / 1000, 0.05);
          callbacks.onProgress(offset, Math.round(offset / elapsedSec));
        }
      }

      if (!session.cancelled && dc.readyState === 'open') {
        dc.send(JSON.stringify({ type: 'eof', bytes: file.size }));
      }
    } catch (err) {
      if (!session.cancelled) {
        this.cleanup(transferId);
        callbacks.onError(err instanceof Error ? err.message : 'Failed reading file');
      }
    }
  }

  async handleReceiverOffer(
    transferId: string,
    sdp: RTCSessionDescriptionInit,
    expectedSize: number,
    mimeType: string,
    diskWriter: P2pDiskWriter | null,
    callbacks: P2pTransferCallbacks
  ): Promise<RTCSessionDescriptionInit> {
    this.cleanup(transferId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const session: TransferSession = {
      pc,
      dc: null,
      pendingIce: [],
      remoteDescSet: false,
      cancelled: false,
      diskWriter,
    };
    this.sessions.set(transferId, session);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !session.cancelled) {
        callbacks.onIceCandidate(ev.candidate.toJSON());
      }
    };

    pc.onconnectionstatechange = () => {
      if (session.cancelled) return;
      if (pc.connectionState === 'failed') {
        this.cleanup(transferId);
        callbacks.onError('Direct peer connection failed');
      }
    };

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      dc.binaryType = 'arraybuffer';
      session.dc = dc;

      // Fallback RAM chunks only when no direct-to-disk writer is active
      const chunks: ArrayBuffer[] = [];
      // 1 MB staging batch for direct-to-disk writes (avoids thousands of tiny 16 KB IPC calls)
      let batchChunks: Uint8Array[] = [];
      let batchBytes = 0;
      let writeQueue: Promise<void> = Promise.resolve();
      let receivedBytes = 0;
      const startTime = performance.now();
      let lastReport = 0;
      let finished = false;

      const flushDiskBatch = () => {
        if (!session.diskWriter || batchBytes === 0) return;
        const writer = session.diskWriter;
        const merged = new Uint8Array(batchBytes);
        let offset = 0;
        for (const part of batchChunks) {
          merged.set(part, offset);
          offset += part.byteLength;
        }
        batchChunks = [];
        batchBytes = 0;
        const buffer = merged.buffer;
        writeQueue = writeQueue
          .then(() => {
            if (session.cancelled) return;
            return writer.write(buffer);
          })
          .catch((err) => {
            if (!session.cancelled) {
              this.cleanup(transferId);
              callbacks.onError(err instanceof Error ? err.message : 'Disk write error');
            }
          });
      };

      dc.onmessage = (msgEv) => {
        if (session.cancelled || finished) return;

        if (typeof msgEv.data === 'string') {
          try {
            const ctrl = JSON.parse(msgEv.data) as { type?: string; bytes?: number };
            if (ctrl.type === 'eof') {
              finished = true;
              flushDiskBatch();
              writeQueue = writeQueue
                .then(async () => {
                  if (session.cancelled) return;
                  if (expectedSize > 0 && receivedBytes !== expectedSize) {
                    this.cleanup(transferId);
                    callbacks.onError('Incomplete file received');
                    return;
                  }

                  let blobUrl: string | undefined;
                  let savedPath: string | null = null;

                  if (session.diskWriter) {
                    const writer = session.diskWriter;
                    session.diskWriter = null; // Prevent cleanup() from aborting finished file
                    savedPath = await writer.finish();
                  } else {
                    const blob = new Blob(chunks, { type: mimeType || 'application/octet-stream' });
                    blobUrl = URL.createObjectURL(blob);
                  }

                  try {
                    dc.send(JSON.stringify({ type: 'ack', bytes: receivedBytes }));
                  } catch {
                    // ignore
                  }
                  window.setTimeout(() => this.cleanup(transferId), 300);
                  callbacks.onProgress(receivedBytes, 0);
                  callbacks.onComplete({ blobUrl, savedPath });
                })
                .catch((err) => {
                  if (!session.cancelled) {
                    this.cleanup(transferId);
                    callbacks.onError(err instanceof Error ? err.message : 'Failed saving file to disk');
                  }
                });
            }
          } catch {
            // ignore
          }
          return;
        }

        if (msgEv.data instanceof ArrayBuffer) {
          const data = msgEv.data;
          receivedBytes += data.byteLength;

          if (session.diskWriter) {
            batchChunks.push(new Uint8Array(data));
            batchBytes += data.byteLength;
            if (batchBytes >= DISK_FLUSH_BATCH_BYTES) {
              flushDiskBatch();
            }
          } else {
            chunks.push(data);
          }

          const now = performance.now();
          if (now - lastReport >= 120 || receivedBytes >= expectedSize) {
            lastReport = now;
            const elapsedSec = Math.max((now - startTime) / 1000, 0.05);
            callbacks.onProgress(receivedBytes, Math.round(receivedBytes / elapsedSec));
          }
        }
      };

      dc.onerror = () => {
        if (!finished && !session.cancelled) {
          this.cleanup(transferId);
          callbacks.onError('DataChannel receive error');
        }
      };
    };

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    session.remoteDescSet = true;
    await this.flushPendingIce(session);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return answer;
  }

  async handleSenderAnswer(transferId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const session = this.sessions.get(transferId);
    if (!session || session.cancelled) return;
    await session.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    session.remoteDescSet = true;
    await this.flushPendingIce(session);
  }

  async addIceCandidate(transferId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const session = this.sessions.get(transferId);
    if (!session || session.cancelled) return;
    if (!session.remoteDescSet) {
      session.pendingIce.push(candidate);
      return;
    }
    try {
      await session.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale candidates
    }
  }

  cleanup(transferId: string) {
    const session = this.sessions.get(transferId);
    if (!session) return;
    session.cancelled = true;
    this.sessions.delete(transferId);
    if (session.diskWriter) {
      const w = session.diskWriter;
      session.diskWriter = null;
      void w.abort();
    }
    try {
      session.dc?.close();
    } catch {
      // ignore
    }
    try {
      session.pc.close();
    } catch {
      // ignore
    }
  }

  cleanupAll() {
    for (const id of Array.from(this.sessions.keys())) {
      this.cleanup(id);
    }
  }

  private async flushPendingIce(session: TransferSession) {
    for (const c of session.pendingIce) {
      try {
        await session.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
    session.pendingIce = [];
  }
}

export const p2pFileManager = new P2pFileManager();
