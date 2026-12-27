import {
  mediaDevices,
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
} from 'react-native-webrtc';
import type { IceCandidatePayload, SdpPayload } from '../api/types';

export interface GroupCallCallbacks {
  onOffer: (targetUserId: string, sdp: SdpPayload) => void;
  onAnswer: (targetUserId: string, sdp: SdpPayload) => void;
  onIceCandidate: (targetUserId: string, candidate: IceCandidatePayload) => void;
  onRemoteStream: (peerUserId: string, stream: MediaStream | null) => void;
  onLocalStream: (stream: MediaStream | null) => void;
  onScreenShareEnded?: () => void;
}

interface PeerEntry {
  peerUserId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream | null;
  pendingIce: IceCandidatePayload[];
  hasRemoteDesc: boolean;
}

const RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

class MobileGroupCallManager {
  private myUserId: string | null = null;
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private peers = new Map<string, PeerEntry>();
  private callbacks: GroupCallCallbacks | null = null;

  async start(myUserId: string, withVideo: boolean, callbacks: GroupCallCallbacks): Promise<MediaStream> {
    this.cleanup();
    this.myUserId = myUserId;
    this.callbacks = callbacks;

    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: withVideo
        ? {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 24 },
          }
        : false,
    });
    this.localStream = stream;
    this.callbacks.onLocalStream(stream);
    return stream;
  }

  ensurePeer(peerUserId: string, initiateOffer: boolean): void {
    if (!this.myUserId || peerUserId === this.myUserId) return;
    if (this.peers.has(peerUserId)) return;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry: PeerEntry = {
      peerUserId,
      pc,
      remoteStream: null,
      pendingIce: [],
      hasRemoteDesc: false,
    };
    this.peers.set(peerUserId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) {
        this.callbacks?.onIceCandidate(peerUserId, {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        });
      }
    });

    pc.addEventListener('track', (event) => {
      if (event.streams && event.streams[0]) {
        entry.remoteStream = event.streams[0];
        this.callbacks?.onRemoteStream(peerUserId, entry.remoteStream);
      } else if (event.track) {
        if (!entry.remoteStream) {
          entry.remoteStream = new MediaStream();
        }
        entry.remoteStream.addTrack(event.track);
        this.callbacks?.onRemoteStream(peerUserId, entry.remoteStream);
      }
    });

    if (initiateOffer) {
      void this.sendOffer(entry);
    }
  }

  removePeer(peerUserId: string): void {
    const entry = this.peers.get(peerUserId);
    if (!entry) return;
    this.peers.delete(peerUserId);
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
    this.callbacks?.onRemoteStream(peerUserId, null);
  }

  async handleOffer(fromUserId: string, sdp: SdpPayload): Promise<void> {
    if (!this.peers.has(fromUserId)) {
      this.ensurePeer(fromUserId, false);
    }
    const entry = this.peers.get(fromUserId);
    if (!entry) return;

    await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    entry.hasRemoteDesc = true;
    await this.flushIce(entry);

    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);
    this.callbacks?.onAnswer(fromUserId, { type: answer.type, sdp: answer.sdp });
  }

  async handleAnswer(fromUserId: string, sdp: SdpPayload): Promise<void> {
    const entry = this.peers.get(fromUserId);
    if (!entry) return;
    await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    entry.hasRemoteDesc = true;
    await this.flushIce(entry);
  }

  async handleIce(fromUserId: string, candidate: IceCandidatePayload): Promise<void> {
    const entry = this.peers.get(fromUserId);
    if (!entry) return;
    if (!entry.hasRemoteDesc) {
      entry.pendingIce.push(candidate);
      return;
    }
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore
    }
  }

  setMuted(muted: boolean): void {
    if (!this.localStream) return;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  async setVideoEnabled(enabled: boolean): Promise<boolean> {
    if (!this.localStream) return false;
    const existing = this.localStream.getVideoTracks();
    if (existing.length > 0) {
      for (const t of existing) {
        t.enabled = enabled;
      }
      this.callbacks?.onLocalStream(this.localStream);
      return enabled;
    }
    if (!enabled) return false;

    const videoStream = await mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
    const newTrack = videoStream.getVideoTracks()[0];
    if (!newTrack) return false;

    this.localStream.addTrack(newTrack);
    for (const entry of this.peers.values()) {
      entry.pc.addTrack(newTrack, this.localStream);
      void this.sendOffer(entry);
    }
    this.callbacks?.onLocalStream(this.localStream);
    return true;
  }

  switchCamera(): void {
    const videoTrack = this.localStream?.getVideoTracks()[0] as
      | (ReturnType<MediaStream['getVideoTracks']>[number] & { _switchCamera?: () => void })
      | undefined;
    videoTrack?._switchCamera?.();
  }

  async startScreenShare(): Promise<boolean> {
    this.stopScreenStreamOnly();
    const displayStream = await mediaDevices.getDisplayMedia({});
    const screenTrack = displayStream.getVideoTracks()[0];
    if (!screenTrack) return false;

    this.screenStream = displayStream;
    screenTrack.addEventListener('ended', () => {
      void this.stopScreenShare();
      this.callbacks?.onScreenShareEnded?.();
    });

    for (const entry of this.peers.values()) {
      const videoSender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
      } else {
        entry.pc.addTrack(screenTrack, displayStream);
        void this.sendOffer(entry);
      }
    }
    this.callbacks?.onLocalStream(displayStream);
    return true;
  }

  async stopScreenShare(): Promise<void> {
    if (!this.screenStream) return;
    this.stopScreenStreamOnly();
    const cameraTrack = this.localStream?.getVideoTracks()[0] ?? null;
    for (const entry of this.peers.values()) {
      const videoSender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(cameraTrack);
      }
    }
    this.callbacks?.onLocalStream(this.localStream);
  }

  cleanup(): void {
    this.stopScreenStreamOnly();
    for (const entry of this.peers.values()) {
      try {
        entry.pc.close();
      } catch {
        // ignore
      }
    }
    this.peers.clear();
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      this.localStream = null;
    }
    this.myUserId = null;
    this.callbacks = null;
  }

  private stopScreenStreamOnly(): void {
    if (this.screenStream) {
      for (const track of this.screenStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.screenStream = null;
    }
  }

  private async sendOffer(entry: PeerEntry): Promise<void> {
    try {
      const offer = await entry.pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await entry.pc.setLocalDescription(offer);
      this.callbacks?.onOffer(entry.peerUserId, { type: offer.type, sdp: offer.sdp });
    } catch {
      // ignore transient renegotiation errors
    }
  }

  private async flushIce(entry: PeerEntry): Promise<void> {
    const queued = [...entry.pendingIce];
    entry.pendingIce = [];
    for (const c of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
  }
}

export const mobileGroupCallManager = new MobileGroupCallManager();
