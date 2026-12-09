const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

interface VoiceCallCallbacks {
  onIceCandidate: (candidate: RTCIceCandidateInit) => void;
  onConnected: () => void;
  onDisconnected: () => void;
}

class VoiceCallManager {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteAudio: HTMLAudioElement | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private remoteDescSet = false;

  // Lightweight synthesized ringtone (Web Audio API)
  private ringTimer: number | null = null;
  private audioCtx: AudioContext | null = null;

  async acquireMicrophone(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Microphone requires HTTPS or localhost');
    }
    if (this.localStream) {
      return this.localStream;
    }
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      return this.localStream;
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError')) {
        // Desktop PC with no mic plugged in — allow listen-only mode
        return null;
      }
      throw err;
    }
  }

  async createPeerConnection(callbacks: VoiceCallCallbacks): Promise<RTCPeerConnection> {
    this.closePeerOnly();
    const stream = await this.acquireMicrophone();

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    this.pendingIce = [];
    this.remoteDescSet = false;

    if (stream) {
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
    } else {
      // No local mic — still negotiate receive-only audio so user can hear the other side
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        callbacks.onIceCandidate(ev.candidate.toJSON());
      }
    };

    pc.ontrack = (ev) => {
      const [remoteStream] = ev.streams;
      if (!remoteStream) return;
      if (!this.remoteAudio) {
        this.remoteAudio = document.createElement('audio');
        this.remoteAudio.autoplay = true;
      }
      this.remoteAudio.srcObject = remoteStream;
      void this.remoteAudio.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        callbacks.onConnected();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        callbacks.onDisconnected();
      }
    };

    return pc;
  }

  async createOffer(callbacks: VoiceCallCallbacks): Promise<RTCSessionDescriptionInit> {
    const pc = await this.createPeerConnection(callbacks);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    return offer;
  }

  async handleOffer(
    offer: RTCSessionDescriptionInit,
    callbacks: VoiceCallCallbacks
  ): Promise<RTCSessionDescriptionInit> {
    const pc = await this.createPeerConnection(callbacks);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    this.remoteDescSet = true;
    await this.flushPendingIce();

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return answer;
  }

  async handleAnswer(answer: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
    this.remoteDescSet = true;
    await this.flushPendingIce();
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || !this.remoteDescSet) {
      this.pendingIce.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale ICE candidates
    }
  }

  setMuted(muted: boolean) {
    if (!this.localStream) return;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  startRingtone(kind: 'incoming' | 'outgoing') {
    this.stopRingtone();
    const playPulse = () => {
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        if (!this.audioCtx) this.audioCtx = new Ctx();
        const ctx = this.audioCtx;
        if (ctx.state === 'suspended') void ctx.resume();

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = kind === 'incoming' ? 660 : 440;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.38);
      } catch {
        // autoplay policy may block before user interaction
      }
    };

    playPulse();
    this.ringTimer = window.setInterval(playPulse, kind === 'incoming' ? 1800 : 2600);
  }

  stopRingtone() {
    if (this.ringTimer !== null) {
      clearInterval(this.ringTimer);
      this.ringTimer = null;
    }
  }

  cleanup() {
    this.stopRingtone();
    this.closePeerOnly();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.srcObject = null;
      this.remoteAudio = null;
    }
  }

  private closePeerOnly() {
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.pendingIce = [];
    this.remoteDescSet = false;
  }

  private async flushPendingIce() {
    if (!this.pc) return;
    const queued = this.pendingIce;
    this.pendingIce = [];
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
  }
}

export const voiceCallManager = new VoiceCallManager();
