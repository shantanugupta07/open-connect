import { Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
} from 'react-native-webrtc';
import type { IceCandidatePayload, SdpPayload } from '../api/types';

const RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

// 16 KB chunks (multiple of 3 bytes for clean base64 chunk boundaries: 16383 bytes)
const CHUNK_SIZE = 16_383;
const BUFFER_HIGH_WATER = 128 * 1024;
const BUFFER_LOW_WATER = 32 * 1024;
const DISK_FLUSH_BATCH_BYTES = 512 * 1024; // Coalesce into 512 KB disk writes

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(128);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  let pad = 0;
  if (clean.endsWith('==')) pad = 2;
  else if (clean.endsWith('=')) pad = 1;
  const outLen = Math.floor((clean.length * 3) / 4) - pad;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i)];
    const b = B64_LOOKUP[clean.charCodeAt(i + 1)];
    const c = B64_LOOKUP[clean.charCodeAt(i + 2)];
    const d = B64_LOOKUP[clean.charCodeAt(i + 3)];
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < outLen) out[p++] = (triple >> 16) & 255;
    if (p < outLen) out[p++] = (triple >> 8) & 255;
    if (p < outLen) out[p++] = triple & 255;
  }
  return out;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triple >> 18) & 63];
    out += B64_CHARS[(triple >> 12) & 63];
    out += i + 1 < len ? B64_CHARS[(triple >> 6) & 63] : '=';
    out += i + 2 < len ? B64_CHARS[triple & 63] : '=';
  }
  return out;
}

function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'download.bin';
  return base.replace(/[<>:"/\\|?*\0]/g, '_') || 'download.bin';
}

export interface LocalFileDescriptor {
  uri: string;
  name: string;
  size: number;
  mimeType: string;
}

export interface P2pTransferCallbacks {
  onIceCandidate: (candidate: IceCandidatePayload) => void;
  onProgress: (bytesTransferred: number, speedBps: number) => void;
  onComplete: (savedPath?: string) => void;
  onError: (message: string) => void;
}

interface TransferSession {
  pc: RTCPeerConnection;
  pendingIce: IceCandidatePayload[];
  remoteDescSet: boolean;
  cancelled: boolean;
  outputPath?: string;
}

class MobileP2pManager {
  private sessions = new Map<string, TransferSession>();

  async startSender(
    transferId: string,
    file: LocalFileDescriptor,
    callbacks: P2pTransferCallbacks
  ): Promise<SdpPayload> {
    this.cleanup(transferId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const dc = pc.createDataChannel('file-transfer', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = BUFFER_LOW_WATER;

    const session: TransferSession = {
      pc,
      pendingIce: [],
      remoteDescSet: false,
      cancelled: false,
    };
    this.sessions.set(transferId, session);

    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate && !session.cancelled) {
        callbacks.onIceCandidate({
          candidate: ev.candidate.candidate,
          sdpMid: ev.candidate.sdpMid,
          sdpMLineIndex: ev.candidate.sdpMLineIndex,
        });
      }
    });

    pc.addEventListener('connectionstatechange', () => {
      if (session.cancelled) return;
      if (pc.connectionState === 'failed') {
        this.cleanup(transferId);
        callbacks.onError('Direct peer connection failed');
      }
    });

    let finished = false;
    dc.addEventListener('message', (ev) => {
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
    });

    dc.addEventListener('error', () => {
      if (!finished && !session.cancelled) {
        this.cleanup(transferId);
        callbacks.onError('DataChannel transfer error');
      }
    });

    dc.addEventListener('open', () => {
      void this.pumpFileChunks(transferId, session, dc, file, callbacks);
    });

    const offer = await pc.createOffer({});
    await pc.setLocalDescription(offer);
    return { type: offer.type, sdp: offer.sdp };
  }

  private async pumpFileChunks(
    transferId: string,
    session: TransferSession,
    dc: ReturnType<RTCPeerConnection['createDataChannel']>,
    file: LocalFileDescriptor,
    callbacks: P2pTransferCallbacks
  ): Promise<void> {
    const startTime = Date.now();
    let offset = 0;
    let lastReport = 0;

    try {
      const normalizedPath = decodeURIComponent(file.uri.replace(/^file:\/\//, ''));
      const stream = await ReactNativeBlobUtil.fs.readStream(normalizedPath, 'base64', CHUNK_SIZE);

      const queue: Uint8Array[] = [];
      let streamEnded = false;
      let streamError: string | null = null;
      let wake: (() => void) | null = null;

      const notify = () => {
        if (wake) {
          const fn = wake;
          wake = null;
          fn();
        }
      };

      stream.open();
      stream.onData((chunk) => {
        const bytes = base64ToUint8Array(String(chunk));
        queue.push(bytes);
        notify();
      });
      stream.onEnd(() => {
        streamEnded = true;
        notify();
      });
      stream.onError((err) => {
        streamError = String(err);
        notify();
      });

      while (!session.cancelled && dc.readyState === 'open') {
        if (queue.length === 0) {
          if (streamError) throw new Error(streamError);
          if (streamEnded) break;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }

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
          if (session.cancelled || dc.readyState !== 'open') return;
        }

        const bytes = queue.shift()!;
        dc.send(bytes.buffer as ArrayBuffer);
        offset += bytes.byteLength;

        const now = Date.now();
        if (now - lastReport >= 150 || offset >= file.size) {
          lastReport = now;
          const elapsedSec = Math.max((now - startTime) / 1000, 0.05);
          callbacks.onProgress(offset, Math.round(offset / elapsedSec));
        }
      }

      if (!session.cancelled && dc.readyState === 'open') {
        dc.send(JSON.stringify({ type: 'eof', bytes: offset }));
      }
    } catch (err) {
      if (!session.cancelled) {
        this.cleanup(transferId);
        callbacks.onError(err instanceof Error ? err.message : 'Failed reading local file');
      }
    }
  }

  async handleReceiverOffer(
    transferId: string,
    sdp: SdpPayload,
    fileName: string,
    fileSize: number,
    callbacks: P2pTransferCallbacks
  ): Promise<SdpPayload> {
    this.cleanup(transferId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const baseDir =
      Platform.OS === 'android'
        ? ReactNativeBlobUtil.fs.dirs.DownloadDir
        : ReactNativeBlobUtil.fs.dirs.DocumentDir;
    const safeName = `${Date.now()}_${sanitizeFileName(fileName)}`;
    const outputPath = `${baseDir}/${safeName}`;

    const session: TransferSession = {
      pc,
      pendingIce: [],
      remoteDescSet: false,
      cancelled: false,
      outputPath,
    };
    this.sessions.set(transferId, session);

    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate && !session.cancelled) {
        callbacks.onIceCandidate({
          candidate: ev.candidate.candidate,
          sdpMid: ev.candidate.sdpMid,
          sdpMLineIndex: ev.candidate.sdpMLineIndex,
        });
      }
    });

    pc.addEventListener('connectionstatechange', () => {
      if (session.cancelled) return;
      if (pc.connectionState === 'failed') {
        this.cleanup(transferId);
        callbacks.onError('Direct peer connection failed');
      }
    });

    const writeStream = await ReactNativeBlobUtil.fs.writeStream(outputPath, 'base64', false);
    const startTime = Date.now();
    let receivedBytes = 0;
    let lastReport = 0;
    let pendingChunks: Uint8Array[] = [];
    let pendingBytes = 0;
    let writeChain = Promise.resolve();

    const flushToDisk = () => {
      if (pendingBytes === 0) return;
      const batch = pendingChunks;
      const total = pendingBytes;
      pendingChunks = [];
      pendingBytes = 0;
      const merged = new Uint8Array(total);
      let pos = 0;
      for (const c of batch) {
        merged.set(c, pos);
        pos += c.byteLength;
      }
      const b64 = uint8ArrayToBase64(merged);
      writeChain = writeChain.then(async () => {
        await writeStream.write(b64);
      });
    };

    pc.addEventListener('datachannel', (ev) => {
      const dc = ev.channel;
      dc.binaryType = 'arraybuffer';

      dc.addEventListener('message', (msgEv) => {
        if (session.cancelled) return;
        if (typeof msgEv.data === 'string') {
          try {
            const ctrl = JSON.parse(msgEv.data) as { type?: string };
            if (ctrl.type === 'eof') {
              flushToDisk();
              void writeChain
                .then(() => writeStream.close())
                .then(() => {
                  if (dc.readyState === 'open') {
                    dc.send(JSON.stringify({ type: 'ack' }));
                  }
                  this.cleanup(transferId);
                  callbacks.onComplete(outputPath);
                })
                .catch(() => {
                  this.cleanup(transferId);
                  callbacks.onError('Failed to save received file');
                });
            }
          } catch {
            // ignore
          }
          return;
        }

        if (msgEv.data instanceof ArrayBuffer) {
          const chunk = new Uint8Array(msgEv.data);
          pendingChunks.push(chunk);
          pendingBytes += chunk.byteLength;
          receivedBytes += chunk.byteLength;

          if (pendingBytes >= DISK_FLUSH_BATCH_BYTES) {
            flushToDisk();
          }

          const now = Date.now();
          if (now - lastReport >= 150 || receivedBytes >= fileSize) {
            lastReport = now;
            const elapsedSec = Math.max((now - startTime) / 1000, 0.05);
            callbacks.onProgress(receivedBytes, Math.round(receivedBytes / elapsedSec));
          }
        }
      });
    });

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    session.remoteDescSet = true;
    await this.flushIce(session);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return { type: answer.type, sdp: answer.sdp };
  }

  async handleSenderAnswer(transferId: string, sdp: SdpPayload): Promise<void> {
    const session = this.sessions.get(transferId);
    if (!session || session.cancelled) return;
    await session.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    session.remoteDescSet = true;
    await this.flushIce(session);
  }

  async addRemoteIceCandidate(transferId: string, candidate: IceCandidatePayload): Promise<void> {
    const session = this.sessions.get(transferId);
    if (!session || session.cancelled) return;
    if (!session.remoteDescSet) {
      session.pendingIce.push(candidate);
      return;
    }
    try {
      await session.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore
    }
  }

  cleanup(transferId: string): void {
    const session = this.sessions.get(transferId);
    if (!session) return;
    session.cancelled = true;
    this.sessions.delete(transferId);
    try {
      session.pc.close();
    } catch {
      // ignore
    }
  }

  cleanupAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.cleanup(id);
    }
  }

  private async flushIce(session: TransferSession): Promise<void> {
    const queued = [...session.pendingIce];
    session.pendingIce = [];
    for (const c of queued) {
      try {
        await session.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
  }
}

export const mobileP2pManager = new MobileP2pManager();
