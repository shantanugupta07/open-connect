import {
  mediaDevices,
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
} from 'react-native-webrtc';
import type { IceCandidatePayload, SdpPayload } from '../api/types';

export interface MobileCallCallbacks {
  onIceCandidate: (candidate: IceCandidatePayload) => void;
  onOffer: (sdp: SdpPayload) => void;
  onConnected: () => void;
  onDisconnected: () => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onLocalStream: (stream: MediaStream | null) => void;
  onScreenShareEnded?: () => void;
}

const RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

class MobileCallManager {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private callbacks: MobileCallCallbacks | null = null;
  private pendingIce: IceCandidatePayload[] = [];
  private hasRemoteDescription = false;

  async acquireMedia(withVideo: boolean): Promise<MediaStream> {
    this.releaseLocalMedia();
    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: withVideo
        ? {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          }
        : false,
    });
    this.localStream = stream;
    this.callbacks?.onLocalStream(stream);
    return stream;
  }

  initPeerConnection(callbacks: MobileCallCallbacks): void {
    this.closePeerConnection();
    this.callbacks = callbacks;
    this.pendingIce = [];
    this.hasRemoteDescription = false;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
      this.callbacks.onLocalStream(this.localStream);
    }

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) {
        this.callbacks?.onIceCandidate({
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        });
      }
    });

    pc.addEventListener('track', (event) => {
      if (event.streams && event.streams[0]) {
        this.remoteStream = event.streams[0];
        this.callbacks?.onRemoteStream(this.remoteStream);
      } else if (event.track) {
        if (!this.remoteStream) {
          this.remoteStream = new MediaStream();
        }
        this.remoteStream.addTrack(event.track);
        this.callbacks?.onRemoteStream(this.remoteStream);
      }
    });

    pc.addEventListener('connectionstatechange', () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        this.callbacks?.onConnected();
      } else if (state === 'failed' || state === 'disconnected' || state === 'closed') {
        this.callbacks?.onDisconnected();
      }
    });
  }

  async createOffer(): Promise<SdpPayload> {
    if (!this.pc) throw new Error('PeerConnection not initialized');
    const offer = await this.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    await this.pc.setLocalDescription(offer);
    return { type: offer.type, sdp: offer.sdp };
  }

  async handleRemoteOffer(sdp: SdpPayload): Promise<SdpPayload> {
    if (!this.pc) throw new Error('PeerConnection not initialized');
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    this.hasRemoteDescription = true;
    await this.flushPendingIce();
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return { type: answer.type, sdp: answer.sdp };
  }

  async handleRemoteAnswer(sdp: SdpPayload): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    this.hasRemoteDescription = true;
    await this.flushPendingIce();
  }

  async addRemoteIceCandidate(candidate: IceCandidatePayload): Promise<void> {
    if (!this.pc) return;
    if (!this.hasRemoteDescription) {
      this.pendingIce.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale ICE candidates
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
    const existingVideo = this.localStream.getVideoTracks();
    if (existingVideo.length > 0) {
      for (const t of existingVideo) {
        t.enabled = enabled;
      }
      this.callbacks?.onLocalStream(this.localStream);
      return enabled;
    }

    if (!enabled) return false;

    const videoStream = await mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    const newTrack = videoStream.getVideoTracks()[0];
    if (!newTrack) return false;

    this.localStream.addTrack(newTrack);
    if (this.pc) {
      this.pc.addTrack(newTrack, this.localStream);
      const offer = await this.createOffer();
      this.callbacks?.onOffer(offer);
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
    if (!this.pc) return false;
    this.stopScreenStreamOnly();
    const displayStream = await mediaDevices.getDisplayMedia({});
    const screenTrack = displayStream.getVideoTracks()[0];
    if (!screenTrack) return false;

    this.screenStream = displayStream;
    screenTrack.addEventListener('ended', () => {
      void this.stopScreenShare();
      this.callbacks?.onScreenShareEnded?.();
    });

    const videoSender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (videoSender) {
      await videoSender.replaceTrack(screenTrack);
    } else {
      this.pc.addTrack(screenTrack, displayStream);
      const offer = await this.createOffer();
      this.callbacks?.onOffer(offer);
    }
    this.callbacks?.onLocalStream(displayStream);
    return true;
  }

  async stopScreenShare(): Promise<void> {
    if (!this.screenStream) return;
    this.stopScreenStreamOnly();

    if (this.pc) {
      const cameraTrack = this.localStream?.getVideoTracks()[0] ?? null;
      const videoSender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(cameraTrack);
      }
    }
    this.callbacks?.onLocalStream(this.localStream);
  }

  cleanup(): void {
    this.stopScreenStreamOnly();
    this.closePeerConnection();
    this.releaseLocalMedia();
    this.remoteStream = null;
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

  private async flushPendingIce(): Promise<void> {
    if (!this.pc || this.pendingIce.length === 0) return;
    const queued = [...this.pendingIce];
    this.pendingIce = [];
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
  }

  private closePeerConnection(): void {
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    this.pendingIce = [];
    this.hasRemoteDescription = false;
  }

  private releaseLocalMedia(): void {
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.localStream = null;
    }
  }
}

export const mobileCallManager = new MobileCallManager();
