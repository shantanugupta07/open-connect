const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export interface GroupCallCallbacks {
  myUserId: string;
  onOffer: (targetUserId: string, sdp: RTCSessionDescriptionInit) => void;
  onAnswer: (targetUserId: string, sdp: RTCSessionDescriptionInit) => void;
  onIceCandidate: (targetUserId: string, candidate: RTCIceCandidateInit) => void;
  onRemoteStream: (peerUserId: string, stream: MediaStream | null) => void;
  onSpeakingChange: (speakingIds: Set<string>) => void;
  onScreenShareEnded: () => void;
}

interface PeerEntry {
  peerUserId: string;
  pc: RTCPeerConnection;
  audioSender: RTCRtpSender | null;
  videoSender: RTCRtpSender | null;
  remoteStream: MediaStream;
  remoteAudio: HTMLAudioElement;
  pendingIce: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  analyser: AnalyserNode | null;
  analyserSource: MediaStreamAudioSourceNode | null;
}

/**
 * In-house Adaptive WebRTC Full-Mesh engine supporting up to 8 participants:
 * - Single shared local mic + camera + screen-share (+ Web Audio system audio mixer)
 * - Collision-free "Perfect Negotiation" (deterministic polite/impolite peer rule)
 * - Adaptive bitrate & resolution governor that scales outgoing webcam quality by peer count
 * - Client-side active speaker detection via Web Audio AnalyserNode
 */
class GroupCallManager {
  private callbacks: GroupCallCallbacks | null = null;
  private peers = new Map<string, PeerEntry>();

  private localAudioStream: MediaStream | null = null;
  private cameraTrack: MediaStreamTrack | null = null;
  private screenTrack: MediaStreamTrack | null = null;
  private screenAudioTrack: MediaStreamTrack | null = null;
  private mixCtx: AudioContext | null = null;
  private micMuted = false;
  private systemAudioMuted = false;

  // Active speaker monitoring
  private speakerCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localAnalyserSource: MediaStreamAudioSourceNode | null = null;
  private speakerTimer: number | null = null;
  private lastSpeakingKey = '';

  init(callbacks: GroupCallCallbacks) {
    this.callbacks = callbacks;
    this.startSpeakerMonitor();
  }

  async acquireLocalAudio(initialMuted = false): Promise<MediaStream | null> {
    this.micMuted = initialMuted;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Microphone requires HTTPS or localhost');
    }
    if (!this.localAudioStream) {
      try {
        this.localAudioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          this.localAudioStream = null;
        } else {
          throw err;
        }
      }
    }

    if (this.localAudioStream) {
      for (const t of this.localAudioStream.getAudioTracks()) {
        t.enabled = !this.micMuted;
      }
      this.attachLocalSpeakerAnalyser(this.localAudioStream);
    }
    return this.localAudioStream;
  }

  setMuted(muted: boolean) {
    this.micMuted = muted;
    if (this.localAudioStream) {
      for (const t of this.localAudioStream.getAudioTracks()) {
        t.enabled = !muted;
      }
    }
    if (this.screenAudioTrack) {
      void this.rebuildMixedAudioForAllPeers();
    }
  }

  getLocalPreviewStream(): MediaStream | null {
    const active = this.screenTrack ?? this.cameraTrack;
    return active ? new MediaStream([active]) : null;
  }

  hasSystemAudio(): boolean {
    return this.screenAudioTrack !== null;
  }

  setSystemAudioMuted(muted: boolean) {
    this.systemAudioMuted = muted;
    if (this.screenAudioTrack) {
      this.screenAudioTrack.enabled = !muted;
    }
  }

  async enableCamera(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Camera requires HTTPS or localhost');
    }
    if (!this.cameraTrack || this.cameraTrack.readyState === 'ended') {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });
      this.cameraTrack = stream.getVideoTracks()[0] ?? null;
      if (this.cameraTrack && 'contentHint' in this.cameraTrack) {
        this.cameraTrack.contentHint = 'motion';
      }
    }
    if (!this.screenTrack && this.cameraTrack) {
      await this.replaceVideoTrackForAllPeers(this.cameraTrack);
    }
    return this.getLocalPreviewStream();
  }

  async disableCamera(): Promise<MediaStream | null> {
    if (this.cameraTrack) {
      this.cameraTrack.stop();
      this.cameraTrack = null;
    }
    if (!this.screenTrack) {
      await this.replaceVideoTrackForAllPeers(null);
    }
    return this.getLocalPreviewStream();
  }

  async startScreenShare(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      throw new Error('Screen sharing is not supported in this browser');
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 1920, max: 1920 },
        height: { ideal: 1080, max: 1080 },
        frameRate: { ideal: 30, max: 30 },
      },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const track = stream.getVideoTracks()[0];
    if (!track) return this.getLocalPreviewStream();

    if ('contentHint' in track) {
      track.contentHint = 'detail';
    }
    this.screenTrack = track;
    this.screenAudioTrack = stream.getAudioTracks()[0] ?? null;
    this.systemAudioMuted = false;

    track.onended = () => {
      void this.stopScreenShare().then(() => {
        this.callbacks?.onScreenShareEnded();
      });
    };

    await this.replaceVideoTrackForAllPeers(track);
    if (this.screenAudioTrack) {
      await this.rebuildMixedAudioForAllPeers();
    }
    return this.getLocalPreviewStream();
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
      this.systemAudioMuted = false;
      this.closeMixContext();
      await this.restoreMicTrackForAllPeers();
    }
    await this.replaceVideoTrackForAllPeers(this.cameraTrack ?? null);
    return this.getLocalPreviewStream();
  }

  /**
   * Connect to a remote peer. If {@code initiateOffer} is true, we proactively create an offer.
   */
  async connectPeer(peerUserId: string, initiateOffer: boolean): Promise<void> {
    if (!this.callbacks || peerUserId === this.callbacks.myUserId) return;
    let entry = this.peers.get(peerUserId);
    if (!entry) {
      entry = this.createPeerEntry(peerUserId);
      this.peers.set(peerUserId, entry);
      await this.applyAdaptiveEncodingToAllPeers();
    }

    if (initiateOffer) {
      await this.sendOfferToPeer(entry);
    }
  }

  removePeer(peerUserId: string) {
    const entry = this.peers.get(peerUserId);
    if (!entry) return;
    this.peers.delete(peerUserId);
    this.disposePeerEntry(entry);
    this.callbacks?.onRemoteStream(peerUserId, null);
    void this.applyAdaptiveEncodingToAllPeers();
  }

  async handleOffer(fromUserId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.callbacks) return;
    let entry = this.peers.get(fromUserId);
    if (!entry) {
      entry = this.createPeerEntry(fromUserId);
      this.peers.set(fromUserId, entry);
      await this.applyAdaptiveEncodingToAllPeers();
    }

    const polite = this.callbacks.myUserId < fromUserId;
    const offerCollision = entry.makingOffer || entry.pc.signalingState !== 'stable';
    entry.ignoreOffer = !polite && offerCollision;
    if (entry.ignoreOffer) {
      return;
    }

    if (offerCollision && polite) {
      await entry.pc.setLocalDescription({ type: 'rollback' });
    }

    await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingIce(entry);

    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);
    if (entry.pc.localDescription) {
      this.callbacks.onAnswer(fromUserId, {
        type: entry.pc.localDescription.type,
        sdp: entry.pc.localDescription.sdp,
      });
    }
  }

  async handleAnswer(fromUserId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const entry = this.peers.get(fromUserId);
    if (!entry) return;
    if (entry.pc.signalingState !== 'have-local-offer') {
      return;
    }
    await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingIce(entry);
  }

  async handleIceCandidate(fromUserId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const entry = this.peers.get(fromUserId);
    if (!entry) return;
    if (entry.ignoreOffer) return;

    if (!entry.pc.remoteDescription) {
      entry.pendingIce.push(candidate);
      return;
    }
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale candidates
    }
  }

  cleanup() {
    this.stopSpeakerMonitor();
    for (const entry of this.peers.values()) {
      this.disposePeerEntry(entry);
    }
    this.peers.clear();

    if (this.screenTrack) {
      this.screenTrack.onended = null;
      this.screenTrack.stop();
      this.screenTrack = null;
    }
    if (this.screenAudioTrack) {
      this.screenAudioTrack.stop();
      this.screenAudioTrack = null;
    }
    this.closeMixContext();

    if (this.cameraTrack) {
      this.cameraTrack.stop();
      this.cameraTrack = null;
    }
    if (this.localAudioStream) {
      for (const t of this.localAudioStream.getTracks()) {
        t.stop();
      }
      this.localAudioStream = null;
    }
    this.micMuted = false;
    this.systemAudioMuted = false;
    this.callbacks = null;
  }

  // ---- Internal helpers ----

  private createPeerEntry(peerUserId: string): PeerEntry {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const remoteStream = new MediaStream();
    const remoteAudio = new Audio();
    remoteAudio.autoplay = true;
    remoteAudio.srcObject = remoteStream;

    // Pre-allocate sendrecv transceivers so video can be toggled mid-call cleanly without glare
    const activeAudio = this.getActiveOutgoingAudioTrack();
    const audioTx = pc.addTransceiver(activeAudio ?? 'audio', { direction: 'sendrecv' });
    const activeVideo = this.screenTrack ?? this.cameraTrack;
    const videoTx = pc.addTransceiver(activeVideo ?? 'video', { direction: 'sendrecv' });

    const entry: PeerEntry = {
      peerUserId,
      pc,
      audioSender: audioTx.sender,
      videoSender: videoTx.sender,
      remoteStream,
      remoteAudio,
      pendingIce: [],
      makingOffer: false,
      ignoreOffer: false,
      analyser: null,
      analyserSource: null,
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.callbacks) {
        this.callbacks.onIceCandidate(peerUserId, ev.candidate.toJSON());
      }
    };

    pc.ontrack = (ev) => {
      const track = ev.track;
      // Avoid duplicate tracks of the same kind
      for (const existing of entry.remoteStream.getTracks()) {
        if (existing.id === track.id) return;
      }
      entry.remoteStream.addTrack(track);

      if (track.kind === 'audio') {
        entry.remoteAudio.srcObject = entry.remoteStream;
        void entry.remoteAudio.play().catch(() => {});
        this.attachRemoteSpeakerAnalyser(entry);
      }

      // Emit a fresh MediaStream clone reference so React video elements re-bind cleanly
      this.callbacks?.onRemoteStream(peerUserId, new MediaStream(entry.remoteStream.getTracks()));

      track.onended = () => {
        entry.remoteStream.removeTrack(track);
        this.callbacks?.onRemoteStream(peerUserId, new MediaStream(entry.remoteStream.getTracks()));
      };
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        // Attempt an ICE restart if we are the impolite peer
        if (this.callbacks && this.callbacks.myUserId > peerUserId) {
          void this.sendOfferToPeer(entry, true);
        }
      }
    };

    return entry;
  }

  private async sendOfferToPeer(entry: PeerEntry, iceRestart = false): Promise<void> {
    if (!this.callbacks) return;
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer({ iceRestart });
      if (entry.pc.signalingState !== 'stable') return;
      await entry.pc.setLocalDescription(offer);
      if (entry.pc.localDescription) {
        this.callbacks.onOffer(entry.peerUserId, {
          type: entry.pc.localDescription.type,
          sdp: entry.pc.localDescription.sdp,
        });
      }
    } catch {
      // ignore transient negotiation errors
    } finally {
      entry.makingOffer = false;
    }
  }

  private async flushPendingIce(entry: PeerEntry) {
    if (entry.pendingIce.length === 0) return;
    const queued = entry.pendingIce.splice(0, entry.pendingIce.length);
    for (const c of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
  }

  private async replaceVideoTrackForAllPeers(track: MediaStreamTrack | null): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const entry of this.peers.values()) {
      if (entry.videoSender) {
        tasks.push(
          entry.videoSender.replaceTrack(track).catch(() => {})
        );
      }
    }
    await Promise.all(tasks);
    await this.applyAdaptiveEncodingToAllPeers();
  }

  /**
   * Adaptive Bitrate & Resolution Governor:
   * Automatically scales outgoing webcam bitrate & resolution down as peer count grows (2 -> 8)
   * while keeping screen sharing crisp at 1080p.
   */
  private async applyAdaptiveEncodingToAllPeers(): Promise<void> {
    const totalParticipants = this.peers.size + 1;
    const isScreen = this.screenTrack !== null;

    let maxBitrate: number;
    let scaleResolutionDownBy = 1.0;

    if (isScreen) {
      maxBitrate = totalParticipants <= 4 ? 3_000_000 : 2_000_000;
      scaleResolutionDownBy = 1.0;
    } else if (totalParticipants <= 2) {
      maxBitrate = 2_000_000;
      scaleResolutionDownBy = 1.0;
    } else if (totalParticipants <= 4) {
      maxBitrate = 900_000;
      scaleResolutionDownBy = 1.0;
    } else {
      maxBitrate = 400_000;
      scaleResolutionDownBy = 1.5;
    }

    for (const entry of this.peers.values()) {
      const sender = entry.videoSender;
      if (!sender || !sender.track) continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = maxBitrate;
        params.encodings[0].scaleResolutionDownBy = scaleResolutionDownBy;
        if ('degradationPreference' in params) {
          (params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference =
            isScreen ? 'maintain-resolution' : 'balanced';
        }
        await sender.setParameters(params);
      } catch {
        // some browsers ignore optional encoding hints
      }
    }
  }

  private getActiveOutgoingAudioTrack(): MediaStreamTrack | null {
    if (this.screenAudioTrack) {
      const mixed = this.buildMixedAudioTrack();
      if (mixed) return mixed;
    }
    return this.localAudioStream?.getAudioTracks()[0] ?? null;
  }

  private buildMixedAudioTrack(): MediaStreamTrack | null {
    try {
      this.closeMixContext();
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.mixCtx = new Ctx();
      const dest = this.mixCtx.createMediaStreamDestination();
      if (this.localAudioStream) {
        const micSrc = this.mixCtx.createMediaStreamSource(this.localAudioStream);
        micSrc.connect(dest);
      }
      if (this.screenAudioTrack) {
        this.screenAudioTrack.enabled = !this.systemAudioMuted;
        const sysSrc = this.mixCtx.createMediaStreamSource(new MediaStream([this.screenAudioTrack]));
        sysSrc.connect(dest);
      }
      return dest.stream.getAudioTracks()[0] ?? null;
    } catch {
      return null;
    }
  }

  private async rebuildMixedAudioForAllPeers() {
    const mixed = this.buildMixedAudioTrack();
    if (!mixed) return;
    for (const entry of this.peers.values()) {
      if (entry.audioSender) {
        await entry.audioSender.replaceTrack(mixed).catch(() => {});
      }
    }
  }

  private async restoreMicTrackForAllPeers() {
    const mic = this.localAudioStream?.getAudioTracks()[0] ?? null;
    for (const entry of this.peers.values()) {
      if (entry.audioSender) {
        await entry.audioSender.replaceTrack(mic).catch(() => {});
      }
    }
  }

  private closeMixContext() {
    if (this.mixCtx) {
      void this.mixCtx.close().catch(() => {});
      this.mixCtx = null;
    }
  }

  // ---- Active Speaker Detection ----

  private ensureSpeakerCtx(): AudioContext | null {
    if (this.speakerCtx) return this.speakerCtx;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.speakerCtx = new Ctx();
      return this.speakerCtx;
    } catch {
      return null;
    }
  }

  private attachLocalSpeakerAnalyser(stream: MediaStream) {
    const ctx = this.ensureSpeakerCtx();
    if (!ctx) return;
    try {
      this.localAnalyserSource?.disconnect();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.localAnalyserSource = src;
      this.localAnalyser = analyser;
    } catch {
      // ignore
    }
  }

  private attachRemoteSpeakerAnalyser(entry: PeerEntry) {
    const ctx = this.ensureSpeakerCtx();
    if (!ctx) return;
    try {
      entry.analyserSource?.disconnect();
      const src = ctx.createMediaStreamSource(entry.remoteStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      entry.analyserSource = src;
      entry.analyser = analyser;
    } catch {
      // ignore
    }
  }

  private startSpeakerMonitor() {
    this.stopSpeakerMonitor();
    const buf = new Uint8Array(128);
    this.speakerTimer = window.setInterval(() => {
      if (!this.callbacks) return;
      const speaking = new Set<string>();

      if (this.localAnalyser && !this.micMuted) {
        this.localAnalyser.getByteTimeDomainData(buf);
        if (this.computeRms(buf) > 0.03) {
          speaking.add(this.callbacks.myUserId);
        }
      }

      for (const entry of this.peers.values()) {
        if (!entry.analyser) continue;
        entry.analyser.getByteTimeDomainData(buf);
        if (this.computeRms(buf) > 0.03) {
          speaking.add(entry.peerUserId);
        }
      }

      const key = Array.from(speaking).sort().join(',');
      if (key !== this.lastSpeakingKey) {
        this.lastSpeakingKey = key;
        this.callbacks.onSpeakingChange(speaking);
      }
    }, 180);
  }

  private stopSpeakerMonitor() {
    if (this.speakerTimer !== null) {
      clearInterval(this.speakerTimer);
      this.speakerTimer = null;
    }
    this.localAnalyserSource?.disconnect();
    this.localAnalyserSource = null;
    this.localAnalyser = null;
    if (this.speakerCtx) {
      void this.speakerCtx.close().catch(() => {});
      this.speakerCtx = null;
    }
    this.lastSpeakingKey = '';
  }

  private computeRms(data: Uint8Array): number {
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const normalized = (data[i] - 128) / 128;
      sum += normalized * normalized;
    }
    return Math.sqrt(sum / data.length);
  }

  private disposePeerEntry(entry: PeerEntry) {
    try {
      entry.analyserSource?.disconnect();
    } catch {
      // ignore
    }
    entry.pc.onicecandidate = null;
    entry.pc.ontrack = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.close();
    entry.remoteAudio.pause();
    entry.remoteAudio.srcObject = null;
  }
}

export const groupCallManager = new GroupCallManager();
