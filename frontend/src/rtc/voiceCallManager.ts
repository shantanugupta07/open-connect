import type { RemoteInputEvent } from './desktopBridge';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

interface VoiceCallCallbacks {
  onIceCandidate: (candidate: RTCIceCandidateInit) => void;
  onConnected: () => void;
  onDisconnected: () => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onControlInput?: (event: RemoteInputEvent) => void;
}

class VoiceCallManager {
  private pc: RTCPeerConnection | null = null;
  private audioSender: RTCRtpSender | null = null;
  private videoSender: RTCRtpSender | null = null;
  private controlChannel: RTCDataChannel | null = null;
  private localAudioStream: MediaStream | null = null;
  private cameraTrack: MediaStreamTrack | null = null;
  private screenTrack: MediaStreamTrack | null = null;
  private screenAudioTrack: MediaStreamTrack | null = null;
  private mixCtx: AudioContext | null = null;
  private remoteStream: MediaStream | null = null;
  private remoteAudio: HTMLAudioElement | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private remoteDescSet = false;

  // Lightweight synthesized ringtone (Web Audio API)
  private ringTimer: number | null = null;
  private audioCtx: AudioContext | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.ensureAudioContext();
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
  }

  private ensureAudioContext(): AudioContext | null {
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      if (!this.audioCtx) {
        this.audioCtx = new Ctx();
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  async acquireMicrophone(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Microphone requires HTTPS or localhost');
    }
    if (this.localAudioStream) {
      return this.localAudioStream;
    }
    try {
      this.localAudioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      return this.localAudioStream;
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError')) {
        return null;
      }
      throw err;
    }
  }

  async acquireCamera(): Promise<MediaStreamTrack | null> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Camera requires HTTPS or localhost');
    }
    if (this.cameraTrack && this.cameraTrack.readyState === 'live') {
      return this.cameraTrack;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });
      this.cameraTrack = stream.getVideoTracks()[0] ?? null;
      return this.cameraTrack;
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError')) {
        return null;
      }
      throw err;
    }
  }

  async setCameraEnabled(enabled: boolean): Promise<{ active: boolean; previewStream: MediaStream | null }> {
    if (enabled) {
      const track = await this.acquireCamera();
      if (!track) {
        return { active: false, previewStream: this.getLocalVideoPreviewStream() };
      }
      if (!this.screenTrack && this.videoSender) {
        await this.videoSender.replaceTrack(track);
        await this.applyVideoEncodingQuality('camera');
      }
      return { active: true, previewStream: this.getLocalVideoPreviewStream() };
    } else {
      if (this.cameraTrack) {
        this.cameraTrack.stop();
        this.cameraTrack = null;
      }
      if (!this.screenTrack && this.videoSender) {
        await this.videoSender.replaceTrack(null);
      }
      return { active: false, previewStream: this.getLocalVideoPreviewStream() };
    }
  }

  private async acquireLinuxMonitorAudioFallback(): Promise<MediaStreamTrack | null> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      return null;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const monitors = devices.filter(
        (d) => d.kind === 'audioinput' && /monitor of|loopback|stereo mix/i.test(d.label)
      );
      if (monitors.length === 0) return null;
      // Prefer a real output monitor if available, otherwise fall back to Monitor of Dummy Output
      const preferred = monitors.find((d) => !/dummy/i.test(d.label)) ?? monitors[0];
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: preferred.deviceId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
      return stream.getAudioTracks()[0] ?? null;
    } catch {
      return null;
    }
  }

  private closeAudioMixer() {
    if (this.mixCtx) {
      void this.mixCtx.close().catch(() => {});
      this.mixCtx = null;
    }
  }

  private async rebuildOutgoingAudioTrack(): Promise<void> {
    this.closeAudioMixer();
    if (!this.audioSender) return;

    const micTrack = this.localAudioStream?.getAudioTracks().find((t) => t.readyState === 'live') ?? null;
    const sysTrack =
      this.screenAudioTrack && this.screenAudioTrack.readyState === 'live' ? this.screenAudioTrack : null;

    if (micTrack && sysTrack) {
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        const dest = ctx.createMediaStreamDestination();
        const micSource = ctx.createMediaStreamSource(new MediaStream([micTrack]));
        const sysSource = ctx.createMediaStreamSource(new MediaStream([sysTrack]));
        micSource.connect(dest);
        sysSource.connect(dest);
        this.mixCtx = ctx;
        const mixedTrack = dest.stream.getAudioTracks()[0] ?? null;
        await this.audioSender.replaceTrack(mixedTrack);
        return;
      } catch {
        this.closeAudioMixer();
        // Fall through to single-track send if Web Audio mixing fails
      }
    }

    await this.audioSender.replaceTrack(sysTrack ?? micTrack ?? null);
  }

  private async applyVideoEncodingQuality(mode: 'camera' | 'screen'): Promise<void> {
    if (!this.videoSender) return;
    try {
      const params = this.videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      // 4.5 Mbps for sharp 1080p screen text; 2.5 Mbps for 1080p webcam
      params.encodings[0].maxBitrate = mode === 'screen' ? 4_500_000 : 2_500_000;
      params.encodings[0].maxFramerate = 30;
      params.degradationPreference = mode === 'screen' ? 'maintain-resolution' : 'balanced';
      await this.videoSender.setParameters(params);
    } catch {
      // ignore if browser doesn't support modifying encoding params yet
    }
  }

  async startScreenShare(
    onBrowserStop: () => void
  ): Promise<{ previewStream: MediaStream | null; hasSystemAudio: boolean }> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      throw new Error('Screen sharing is not supported in this browser or requires HTTPS');
    }
    const videoConstraints: MediaTrackConstraints = {
      width: { ideal: 1920, max: 1920 },
      height: { ideal: 1080, max: 1080 },
      frameRate: { ideal: 30, max: 30 },
    };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      // If user explicitly cancelled, rethrow; otherwise retry without audio constraint
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
        throw err;
      }
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints,
        audio: false,
      });
    }

    const track = stream.getVideoTracks()[0];
    if (!track) {
      return { previewStream: null, hasSystemAudio: false };
    }
    try {
      if ('contentHint' in track) {
        track.contentHint = 'detail';
      }
    } catch {
      // ignore unsupported contentHint
    }

    if (this.screenTrack) {
      this.screenTrack.onended = null;
      this.screenTrack.stop();
    }
    if (this.screenAudioTrack) {
      this.screenAudioTrack.stop();
      this.screenAudioTrack = null;
    }

    this.screenTrack = track;
    track.onended = () => {
      onBrowserStop();
    };

    // Prefer getDisplayMedia system audio track; fall back to PulseAudio/PipeWire Monitor sink on Linux
    let sysAudio: MediaStreamTrack | null = stream.getAudioTracks()[0] ?? null;
    if (!sysAudio) {
      sysAudio = await this.acquireLinuxMonitorAudioFallback();
    }
    this.screenAudioTrack = sysAudio;
    if (this.screenAudioTrack) {
      this.screenAudioTrack.enabled = true;
    }

    if (this.videoSender) {
      await this.videoSender.replaceTrack(track);
      await this.applyVideoEncodingQuality('screen');
    }
    await this.rebuildOutgoingAudioTrack();

    return {
      previewStream: this.getLocalVideoPreviewStream(),
      hasSystemAudio: this.screenAudioTrack !== null,
    };
  }

  async stopScreenShare(): Promise<MediaStream | null> {
    if (this.screenTrack) {
      this.screenTrack.onended = null;
      this.screenTrack.stop();
      this.screenTrack = null;
    }
    if (this.screenAudioTrack) {
      this.screenAudioTrack.stop();
      this.screenAudioTrack = null;
    }
    await this.rebuildOutgoingAudioTrack();

    const fallbackTrack = this.cameraTrack && this.cameraTrack.readyState === 'live' ? this.cameraTrack : null;
    if (this.videoSender) {
      await this.videoSender.replaceTrack(fallbackTrack);
      if (fallbackTrack) {
        await this.applyVideoEncodingQuality('camera');
      }
    }
    return this.getLocalVideoPreviewStream();
  }

  setSystemAudioMuted(muted: boolean) {
    if (this.screenAudioTrack) {
      this.screenAudioTrack.enabled = !muted;
    }
  }

  getLocalVideoPreviewStream(): MediaStream | null {
    const active = this.screenTrack ?? this.cameraTrack;
    if (!active || active.readyState !== 'live') {
      return null;
    }
    return new MediaStream([active]);
  }

  private initPeerConnection(callbacks: VoiceCallCallbacks): RTCPeerConnection {
    this.closePeerOnly();

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    this.pendingIce = [];
    this.remoteDescSet = false;
    this.remoteStream = new MediaStream();

    // Receive peer-created remote-control DataChannel
    pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'remote-control') {
        this.attachControlChannel(ev.channel, callbacks.onControlInput);
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        callbacks.onIceCandidate(ev.candidate.toJSON());
      }
    };

    pc.ontrack = (ev) => {
      if (!this.remoteStream) {
        this.remoteStream = new MediaStream();
      }
      if (!this.remoteStream.getTracks().some((t) => t.id === ev.track.id)) {
        this.remoteStream.addTrack(ev.track);
      }
      if (ev.track.kind === 'audio') {
        if (!this.remoteAudio) {
          this.remoteAudio = document.createElement('audio');
          this.remoteAudio.autoplay = true;
        }
        this.remoteAudio.srcObject = new MediaStream([ev.track]);
        void this.remoteAudio.play().catch(() => {});
      }
      callbacks.onRemoteStream(new MediaStream(this.remoteStream.getTracks()));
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
    const audioStream = await this.acquireMicrophone();
    const pc = this.initPeerConnection(callbacks);

    // Always allocate a sendrecv audio transceiver so system audio can be injected via replaceTrack() even without a mic
    const initialAudioTrack = audioStream?.getAudioTracks()[0] ?? null;
    const audioTransceiver = pc.addTransceiver(initialAudioTrack ?? 'audio', {
      direction: 'sendrecv',
      streams: audioStream ? [audioStream] : [],
    });
    this.audioSender = audioTransceiver.sender;
    if (this.screenAudioTrack) {
      await this.rebuildOutgoingAudioTrack();
    }

    const initialVideoTrack = this.screenTrack ?? this.cameraTrack;
    const videoTransceiver = pc.addTransceiver(initialVideoTrack ?? 'video', { direction: 'sendrecv' });
    this.videoSender = videoTransceiver.sender;
    if (initialVideoTrack) {
      await this.applyVideoEncodingQuality(this.screenTrack ? 'screen' : 'camera');
    }

    // Caller creates the P2P remote-control DataChannel
    const dc = pc.createDataChannel('remote-control', { ordered: true });
    this.attachControlChannel(dc, callbacks.onControlInput);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    return offer;
  }

  sendControlInput(event: RemoteInputEvent) {
    if (this.controlChannel && this.controlChannel.readyState === 'open') {
      this.controlChannel.send(JSON.stringify(event));
    }
  }

  private attachControlChannel(dc: RTCDataChannel, onInput?: (event: RemoteInputEvent) => void) {
    this.controlChannel = dc;
    dc.onmessage = (ev) => {
      if (!onInput || typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as RemoteInputEvent;
        onInput(parsed);
      } catch {
        // ignore malformed input frames
      }
    };
  }

  async handleOffer(
    offer: RTCSessionDescriptionInit,
    callbacks: VoiceCallCallbacks
  ): Promise<RTCSessionDescriptionInit> {
    const audioStream = await this.acquireMicrophone();
    const pc = this.initPeerConnection(callbacks);

    // Unified Plan: setRemoteDescription FIRST so we reuse the offer's exact audio/video transceivers
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    this.remoteDescSet = true;
    await this.flushPendingIce();

    const transceivers = pc.getTransceivers();
    const audioTransceiver = transceivers.find((t) => t.receiver.track?.kind === 'audio');
    const localAudioTrack = audioStream?.getAudioTracks()[0] ?? null;
    if (audioTransceiver) {
      audioTransceiver.direction = 'sendrecv';
      this.audioSender = audioTransceiver.sender;
      if (localAudioTrack) {
        await audioTransceiver.sender.replaceTrack(localAudioTrack);
      }
    } else {
      const at = pc.addTransceiver(localAudioTrack ?? 'audio', { direction: 'sendrecv' });
      this.audioSender = at.sender;
    }
    if (this.screenAudioTrack) {
      await this.rebuildOutgoingAudioTrack();
    }

    const videoTransceiver = transceivers.find((t) => t.receiver.track?.kind === 'video');
    const initialVideoTrack = this.screenTrack ?? this.cameraTrack;
    if (videoTransceiver) {
      videoTransceiver.direction = 'sendrecv';
      this.videoSender = videoTransceiver.sender;
      if (initialVideoTrack) {
        await videoTransceiver.sender.replaceTrack(initialVideoTrack);
        await this.applyVideoEncodingQuality(this.screenTrack ? 'screen' : 'camera');
      }
    } else {
      const vt = pc.addTransceiver(initialVideoTrack ?? 'video', { direction: 'sendrecv' });
      this.videoSender = vt.sender;
      if (initialVideoTrack) {
        await this.applyVideoEncodingQuality(this.screenTrack ? 'screen' : 'camera');
      }
    }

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
    if (!this.localAudioStream) return;
    for (const track of this.localAudioStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  startRingtone(kind: 'incoming' | 'outgoing') {
    this.stopRingtone();

    const playIncomingPattern = () => {
      const ctx = this.ensureAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [
        { freq: 523.25, offset: 0.0, dur: 0.22 },
        { freq: 659.25, offset: 0.14, dur: 0.22 },
        { freq: 783.99, offset: 0.28, dur: 0.24 },
        { freq: 1046.5, offset: 0.44, dur: 0.45 },
      ];
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.freq, now + n.offset);
        gain.gain.setValueAtTime(0.0001, now + n.offset);
        gain.gain.exponentialRampToValueAtTime(0.22, now + n.offset + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + n.offset + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + n.offset);
        osc.stop(now + n.offset + n.dur + 0.02);
      }
    };

    const playOutgoingRingback = () => {
      const ctx = this.ensureAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const freq of [440, 480]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
        gain.gain.setValueAtTime(0.06, now + 0.75);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.92);
      }
    };

    const play = kind === 'incoming' ? playIncomingPattern : playOutgoingRingback;
    play();
    this.ringTimer = window.setInterval(play, kind === 'incoming' ? 2200 : 2800);
  }

  playCue(kind: 'connected' | 'ended') {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = kind === 'connected' ? [523.25, 783.99] : [523.25, 392.0];
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      gain.gain.setValueAtTime(0.0001, now + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.18);
    });
  }

  stopRingtone() {
    if (this.ringTimer !== null) {
      clearInterval(this.ringTimer);
      this.ringTimer = null;
    }
  }

  cleanup() {
    this.stopRingtone();
    this.closeAudioMixer();
    this.closePeerOnly();
    if (this.localAudioStream) {
      for (const track of this.localAudioStream.getTracks()) {
        track.stop();
      }
      this.localAudioStream = null;
    }
    if (this.cameraTrack) {
      this.cameraTrack.stop();
      this.cameraTrack = null;
    }
    if (this.screenTrack) {
      this.screenTrack.onended = null;
      this.screenTrack.stop();
      this.screenTrack = null;
    }
    if (this.screenAudioTrack) {
      this.screenAudioTrack.stop();
      this.screenAudioTrack = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.srcObject = null;
      this.remoteAudio = null;
    }
    this.remoteStream = null;
  }

  private closePeerOnly() {
    this.audioSender = null;
    this.videoSender = null;
    if (this.controlChannel) {
      this.controlChannel.onmessage = null;
      this.controlChannel.close();
      this.controlChannel = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.ondatachannel = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.videoSender = null;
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
