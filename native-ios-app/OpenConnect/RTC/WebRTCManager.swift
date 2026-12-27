import AVFoundation
import Foundation
import ReplayKit
import WebRTC

enum SharedRTCFactory {
    static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        let encoderFactory = RTCDefaultVideoEncoderFactory()
        let decoderFactory = RTCDefaultVideoDecoderFactory()
        return RTCPeerConnectionFactory(encoderFactory: encoderFactory, decoderFactory: decoderFactory)
    }()

    static func defaultConfiguration() -> RTCConfiguration {
        let config = RTCConfiguration()
        config.iceServers = [RTCIceServer(urlStrings: ["stun:stun.l.google.com:19302"])]
        config.sdpSemantics = .unifiedPlan
        config.continualGatheringPolicy = .gatherContinually
        return config
    }

    @MainActor
    static func configureAudioSession(speaker: Bool) {
        let rtcAudio = RTCAudioSession.sharedInstance()
        rtcAudio.lockForConfiguration()
        defer { rtcAudio.unlockForConfiguration() }
        do {
            try rtcAudio.setCategory(
                AVAudioSession.Category.playAndRecord,
                with: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker]
            )
            try rtcAudio.setMode(AVAudioSession.Mode.voiceChat)
            try rtcAudio.overrideOutputAudioPort(speaker ? .speaker : .none)
            try rtcAudio.setActive(true)
            rtcAudio.isAudioEnabled = true
        } catch {
            // ignore simulator audio route errors
        }
    }

    @MainActor
    static func requestMediaPermissions(withVideo: Bool) async {
        _ = await AVCaptureDevice.requestAccess(for: .audio)
        if withVideo {
            _ = await AVCaptureDevice.requestAccess(for: .video)
        }
    }

    static func serializeIceCandidate(_ candidate: RTCIceCandidate) -> [String: Any] {
        var dict: [String: Any] = [
            "candidate": candidate.sdp,
            "sdpMLineIndex": Int(candidate.sdpMLineIndex),
        ]
        if let mid = candidate.sdpMid {
            dict["sdpMid"] = mid
        }
        return dict
    }
}

final class WebRTCManager: NSObject {
    var onIceCandidate: (([String: Any]) -> Void)?
    var onConnected: (() -> Void)?
    var onDisconnected: (() -> Void)?
    var onRemoteVideoTrack: ((RTCVideoTrack?) -> Void)?
    var onLocalVideoTrack: ((RTCVideoTrack?) -> Void)?
    var onRenegotiateOffer: (([String: Any]) -> Void)?

    private var pc: RTCPeerConnection?
    private var localAudioTrack: RTCAudioTrack?
    private var localVideoTrack: RTCVideoTrack?
    private var videoSource: RTCVideoSource?
    private var capturer: RTCCameraVideoCapturer?
    private var screenVideoSource: RTCVideoSource?
    private var screenVideoTrack: RTCVideoTrack?
    private var screenCapturer: RTCVideoCapturer?
    private var isScreenSharing = false
    private var usingFrontCamera = true
    private var hasRemoteDesc = false
    private var pendingIce: [RTCIceCandidate] = []

    @MainActor
    func prepareMedia(withVideo: Bool, speaker: Bool) {
        SharedRTCFactory.configureAudioSession(speaker: speaker)

        let audioConstraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let audioSource = SharedRTCFactory.factory.audioSource(with: audioConstraints)
        localAudioTrack = SharedRTCFactory.factory.audioTrack(with: audioSource, trackId: "audio0")

        if withVideo {
            startCamera()
        }
    }

    @MainActor
    func initPeerConnection(attachLocalTracks: Bool = true) {
        closePeerConnection()
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let peerConnection = SharedRTCFactory.factory.peerConnection(
            with: SharedRTCFactory.defaultConfiguration(),
            constraints: constraints,
            delegate: self
        ) else { return }

        self.pc = peerConnection

        if attachLocalTracks {
            if let audio = localAudioTrack {
                peerConnection.add(audio, streamIds: ["stream0"])
            }
            if let video = localVideoTrack {
                peerConnection.add(video, streamIds: ["stream0"])
            }
        }
    }

    @MainActor
    func createOffer() async throws -> [String: Any] {
        guard let pc else { throw NSError(domain: "WebRTC", code: 1) }
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: [
                kRTCMediaConstraintsOfferToReceiveAudio: kRTCMediaConstraintsValueTrue,
                kRTCMediaConstraintsOfferToReceiveVideo: kRTCMediaConstraintsValueTrue,
            ],
            optionalConstraints: nil
        )
        let sdp: RTCSessionDescription = try await withCheckedThrowingContinuation { cont in
            pc.offer(for: constraints) { desc, err in
                if let err { cont.resume(throwing: err) }
                else if let desc { cont.resume(returning: desc) }
                else { cont.resume(throwing: NSError(domain: "WebRTC", code: 2)) }
            }
        }
        try await setLocalDescription(sdp)
        return ["type": RTCSessionDescription.string(for: sdp.type), "sdp": sdp.sdp]
    }

    @MainActor
    func handleRemoteOffer(_ sdpDict: [String: Any]) async throws -> [String: Any] {
        guard let pc,
              let sdpStr = sdpDict["sdp"] as? String else {
            throw NSError(domain: "WebRTC", code: 3)
        }
        let remoteDesc = RTCSessionDescription(type: .offer, sdp: sdpStr)
        try await setRemoteDescription(remoteDesc)
        hasRemoteDesc = true
        await flushPendingIce()

        // Bind local tracks onto the remote offer's Unified Plan transceivers (matches web client)
        if let audio = localAudioTrack {
            if let audioTransceiver = pc.transceivers.first(where: { $0.mediaType == .audio }) {
                if audioTransceiver.sender.track == nil {
                    audioTransceiver.sender.track = audio
                }
                audioTransceiver.setDirection(.sendRecv, error: nil)
            } else {
                pc.add(audio, streamIds: ["stream0"])
            }
        }
        if let video = localVideoTrack {
            if let videoTransceiver = pc.transceivers.first(where: { $0.mediaType == .video }) {
                if videoTransceiver.sender.track == nil {
                    videoTransceiver.sender.track = video
                }
                videoTransceiver.setDirection(.sendRecv, error: nil)
            } else {
                pc.add(video, streamIds: ["stream0"])
            }
        }

        let constraints = RTCMediaConstraints(
            mandatoryConstraints: [
                kRTCMediaConstraintsOfferToReceiveAudio: kRTCMediaConstraintsValueTrue,
                kRTCMediaConstraintsOfferToReceiveVideo: kRTCMediaConstraintsValueTrue,
            ],
            optionalConstraints: nil
        )
        let answer: RTCSessionDescription = try await withCheckedThrowingContinuation { cont in
            pc.answer(for: constraints) { desc, err in
                if let err { cont.resume(throwing: err) }
                else if let desc { cont.resume(returning: desc) }
                else { cont.resume(throwing: NSError(domain: "WebRTC", code: 4)) }
            }
        }
        try await setLocalDescription(answer)
        return ["type": RTCSessionDescription.string(for: answer.type), "sdp": answer.sdp]
    }

    @MainActor
    func handleRemoteAnswer(_ sdpDict: [String: Any]) async throws {
        guard let sdpStr = sdpDict["sdp"] as? String else { return }
        let remoteDesc = RTCSessionDescription(type: .answer, sdp: sdpStr)
        try await setRemoteDescription(remoteDesc)
        hasRemoteDesc = true
        await flushPendingIce()
    }

    @MainActor
    func addRemoteIceCandidate(_ dict: [String: Any]) async {
        guard let sdp = dict["candidate"] as? String else { return }
        let sdpMid = dict["sdpMid"] as? String
        let mLine = (dict["sdpMLineIndex"] as? NSNumber)?.int32Value ?? 0
        let candidate = RTCIceCandidate(sdp: sdp, sdpMLineIndex: mLine, sdpMid: sdpMid)

        if !hasRemoteDesc {
            pendingIce.append(candidate)
            return
        }
        try? await pc?.add(candidate)
    }

    func setMuted(_ muted: Bool) {
        localAudioTrack?.isEnabled = !muted
    }

    @MainActor
    func setSpeaker(_ enabled: Bool) {
        SharedRTCFactory.configureAudioSession(speaker: enabled)
    }

    @MainActor
    func setVideoEnabled(_ enabled: Bool) async -> Bool {
        if let track = localVideoTrack {
            track.isEnabled = enabled
            onLocalVideoTrack?(enabled ? track : nil)
            return enabled
        }
        guard enabled else { return false }
        startCamera()
        guard let track = localVideoTrack else { return false }
        if let pc {
            pc.add(track, streamIds: ["stream0"])
            if let offer = try? await createOffer() {
                onRenegotiateOffer?(offer)
            }
        }
        return true
    }

    @MainActor
    func switchCamera() {
        usingFrontCamera.toggle()
        restartCaptureSession()
    }

    @MainActor
    func startScreenShare() async -> Bool {
        guard !isScreenSharing else { return true }
        let recorder = RPScreenRecorder.shared()
        guard recorder.isAvailable else { return false }

        let source = SharedRTCFactory.factory.videoSource()
        let cap = RTCVideoCapturer(delegate: source)
        let track = SharedRTCFactory.factory.videoTrack(with: source, trackId: "screen0")

        do {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
                recorder.startCapture(handler: { sampleBuffer, sampleType, error in
                    guard error == nil,
                          sampleType == .video,
                          let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
                        return
                    }
                    let rtcBuffer = RTCCVPixelBuffer(pixelBuffer: pixelBuffer)
                    let ts = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
                    let tsNs = Int64(ts * 1_000_000_000)
                    let frame = RTCVideoFrame(buffer: rtcBuffer, rotation: ._0, timeStampNs: tsNs)
                    source.capturer(cap, didCapture: frame)
                }, completionHandler: { err in
                    if let err { cont.resume(throwing: err) }
                    else { cont.resume(returning: ()) }
                })
            }
        } catch {
            return false
        }

        screenVideoSource = source
        screenCapturer = cap
        screenVideoTrack = track
        isScreenSharing = true

        if let pc {
            if let sender = pc.senders.first(where: { $0.track?.kind == kRTCMediaStreamTrackKindVideo }) {
                sender.track = track
            } else {
                pc.add(track, streamIds: ["stream0"])
                if let offer = try? await createOffer() {
                    onRenegotiateOffer?(offer)
                }
            }
        }
        onLocalVideoTrack?(track)
        return true
    }

    @MainActor
    func stopScreenShare() async {
        guard isScreenSharing else { return }
        isScreenSharing = false
        let recorder = RPScreenRecorder.shared()
        if recorder.isRecording {
            try? await recorder.stopCapture()
        }
        screenVideoTrack = nil
        screenCapturer = nil
        screenVideoSource = nil

        if let pc,
           let sender = pc.senders.first(where: { $0.track?.kind == kRTCMediaStreamTrackKindVideo }) {
            sender.track = (localVideoTrack?.isEnabled == true) ? localVideoTrack : nil
        }
        onLocalVideoTrack?((localVideoTrack?.isEnabled == true) ? localVideoTrack : nil)
    }

    @MainActor
    func cleanup() {
        if isScreenSharing {
            isScreenSharing = false
            let recorder = RPScreenRecorder.shared()
            if recorder.isRecording {
                recorder.stopCapture { _ in }
            }
        }
        screenVideoTrack = nil
        screenCapturer = nil
        screenVideoSource = nil
        capturer?.stopCapture()
        capturer = nil
        videoSource = nil
        localVideoTrack = nil
        localAudioTrack = nil
        closePeerConnection()
        onLocalVideoTrack?(nil)
        onRemoteVideoTrack?(nil)
    }

    // MARK: - Helpers
    private func startCamera() {
        let source = SharedRTCFactory.factory.videoSource()
        self.videoSource = source
        let cap = RTCCameraVideoCapturer(delegate: source)
        self.capturer = cap
        let track = SharedRTCFactory.factory.videoTrack(with: source, trackId: "video0")
        self.localVideoTrack = track
        restartCaptureSession()
        onLocalVideoTrack?(track)
    }

    private func restartCaptureSession() {
        guard let cap = capturer else { return }
        let devices = RTCCameraVideoCapturer.captureDevices()
        let desiredPosition: AVCaptureDevice.Position = usingFrontCamera ? .front : .back
        guard let device = devices.first(where: { $0.position == desiredPosition }) ?? devices.first else {
            return
        }
        let formats = RTCCameraVideoCapturer.supportedFormats(for: device)
        let selectedFormat = formats.first(where: {
            let dims = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
            return dims.width >= 1280 && dims.height >= 720
        }) ?? formats.last
        guard let format = selectedFormat else { return }
        let maxFps = format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 30
        cap.startCapture(with: device, format: format, fps: min(Int(maxFps), 30))
    }

    private func setLocalDescription(_ sdp: RTCSessionDescription) async throws {
        guard let pc else { return }
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            pc.setLocalDescription(sdp) { err in
                if let err { cont.resume(throwing: err) }
                else { cont.resume(returning: ()) }
            }
        }
    }

    private func setRemoteDescription(_ sdp: RTCSessionDescription) async throws {
        guard let pc else { return }
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            pc.setRemoteDescription(sdp) { err in
                if let err { cont.resume(throwing: err) }
                else { cont.resume(returning: ()) }
            }
        }
    }

    private func flushPendingIce() async {
        let queued = pendingIce
        pendingIce.removeAll()
        for c in queued {
            try? await pc?.add(c)
        }
    }

    private func closePeerConnection() {
        pc?.close()
        pc = nil
        hasRemoteDesc = false
        pendingIce.removeAll()
    }
}

extension WebRTCManager: RTCPeerConnectionDelegate {
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {
        if let video = stream.videoTracks.first {
            onRemoteVideoTrack?(video)
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}

    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        switch newState {
        case .connected, .completed:
            onConnected?()
        case .failed, .closed:
            onDisconnected?()
        default:
            break
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        onIceCandidate?(SharedRTCFactory.serializeIceCandidate(candidate))
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd rtpReceiver: RTCRtpReceiver, streams mediaStreams: [RTCMediaStream]) {
        if let video = rtpReceiver.track as? RTCVideoTrack {
            onRemoteVideoTrack?(video)
        }
    }
}

// MARK: - Direct P2P File Transfer (Raw Binary FileHandle Streaming)

final class P2PFileManager {
    struct Callbacks {
        var onIceCandidate: ([String: Any]) -> Void
        var onProgress: (Int64, Int64) -> Void
        var onComplete: (URL?) -> Void
        var onError: (String) -> Void
    }

    private var sessions: [String: P2PSession] = [:]

    func startSender(transferId: String, fileURL: URL, fileSize: Int64, callbacks: Callbacks) async throws -> [String: Any] {
        cleanup(transferId: transferId)

        let session = P2PSession(transferId: transferId, callbacks: callbacks)
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let pc = SharedRTCFactory.factory.peerConnection(
            with: SharedRTCFactory.defaultConfiguration(),
            constraints: constraints,
            delegate: session
        ) else {
            throw NSError(domain: "P2P", code: 1)
        }
        session.pc = pc

        let dcConfig = RTCDataChannelConfiguration()
        dcConfig.isOrdered = true
        guard let dc = pc.dataChannel(forLabel: "file-transfer", configuration: dcConfig) else {
            throw NSError(domain: "P2P", code: 2)
        }
        session.dc = dc
        dc.delegate = session
        session.sendFileURL = fileURL
        session.expectedSize = fileSize
        sessions[transferId] = session

        let offerConstraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let offer: RTCSessionDescription = try await withCheckedThrowingContinuation { cont in
            pc.offer(for: offerConstraints) { desc, err in
                if let err { cont.resume(throwing: err) }
                else if let desc { cont.resume(returning: desc) }
                else { cont.resume(throwing: NSError(domain: "P2P", code: 3)) }
            }
        }
        try await setLocal(pc, offer)
        return ["type": RTCSessionDescription.string(for: offer.type), "sdp": offer.sdp]
    }

    func handleReceiverOffer(
        transferId: String,
        sdp: [String: Any],
        fileName: String,
        fileSize: Int64,
        callbacks: Callbacks
    ) async throws -> [String: Any] {
        cleanup(transferId: transferId)
        guard let sdpStr = sdp["sdp"] as? String else {
            throw NSError(domain: "P2P", code: 4)
        }

        let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let safeBase = (fileName as NSString).lastPathComponent
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
        let outURL = docsDir.appendingPathComponent("\(Int(Date().timeIntervalSince1970))_\(safeBase)")
        FileManager.default.createFile(atPath: outURL.path, contents: nil)
        let handle = try FileHandle(forWritingTo: outURL)

        let session = P2PSession(transferId: transferId, callbacks: callbacks)
        session.receiveURL = outURL
        session.writeHandle = handle
        session.expectedSize = fileSize

        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let pc = SharedRTCFactory.factory.peerConnection(
            with: SharedRTCFactory.defaultConfiguration(),
            constraints: constraints,
            delegate: session
        ) else {
            try? handle.close()
            throw NSError(domain: "P2P", code: 5)
        }
        session.pc = pc
        sessions[transferId] = session

        let remote = RTCSessionDescription(type: .offer, sdp: sdpStr)
        try await setRemote(pc, remote)
        session.hasRemoteDesc = true
        await flushIce(session)

        let answer: RTCSessionDescription = try await withCheckedThrowingContinuation { cont in
            pc.answer(for: constraints) { desc, err in
                if let err { cont.resume(throwing: err) }
                else if let desc { cont.resume(returning: desc) }
                else { cont.resume(throwing: NSError(domain: "P2P", code: 6)) }
            }
        }
        try await setLocal(pc, answer)
        return ["type": RTCSessionDescription.string(for: answer.type), "sdp": answer.sdp]
    }

    func handleSenderAnswer(transferId: String, sdp: [String: Any]) async {
        guard let session = sessions[transferId],
              let pc = session.pc,
              let sdpStr = sdp["sdp"] as? String else { return }
        let remote = RTCSessionDescription(type: .answer, sdp: sdpStr)
        try? await setRemote(pc, remote)
        session.hasRemoteDesc = true
        await flushIce(session)
    }

    func addIceCandidate(transferId: String, dict: [String: Any]) async {
        guard let session = sessions[transferId],
              let sdp = dict["candidate"] as? String else { return }
        let sdpMid = dict["sdpMid"] as? String
        let mLine = (dict["sdpMLineIndex"] as? NSNumber)?.int32Value ?? 0
        let cand = RTCIceCandidate(sdp: sdp, sdpMLineIndex: mLine, sdpMid: sdpMid)
        if !session.hasRemoteDesc {
            session.pendingIce.append(cand)
            return
        }
        try? await session.pc?.add(cand)
    }

    func cleanup(transferId: String) {
        guard let session = sessions.removeValue(forKey: transferId) else { return }
        session.cancel()
    }

    func cleanupAll() {
        for id in Array(sessions.keys) {
            cleanup(transferId: id)
        }
    }

    private func setLocal(_ pc: RTCPeerConnection, _ sdp: RTCSessionDescription) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            pc.setLocalDescription(sdp) { err in
                if let err { cont.resume(throwing: err) } else { cont.resume(returning: ()) }
            }
        }
    }

    private func setRemote(_ pc: RTCPeerConnection, _ sdp: RTCSessionDescription) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            pc.setRemoteDescription(sdp) { err in
                if let err { cont.resume(throwing: err) } else { cont.resume(returning: ()) }
            }
        }
    }

    private func flushIce(_ session: P2PSession) async {
        let queued = session.pendingIce
        session.pendingIce.removeAll()
        for c in queued {
            try? await session.pc?.add(c)
        }
    }
}

private final class P2PSession: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    let transferId: String
    let callbacks: P2PFileManager.Callbacks
    var pc: RTCPeerConnection?
    var dc: RTCDataChannel?
    var hasRemoteDesc = false
    var pendingIce: [RTCIceCandidate] = []
    var sendFileURL: URL?
    var receiveURL: URL?
    var writeHandle: FileHandle?
    var expectedSize: Int64 = 0

    private var cancelled = false
    private var finished = false
    private var startedAt = Date()
    private var receivedBytes: Int64 = 0
    private var lastReportAt = Date.distantPast
    private let writeQueue = DispatchQueue(label: "com.openconnect.p2p.write")

    init(transferId: String, callbacks: P2PFileManager.Callbacks) {
        self.transferId = transferId
        self.callbacks = callbacks
    }

    func cancel() {
        cancelled = true
        dc?.close()
        dc = nil
        pc?.close()
        pc = nil
        writeQueue.async { [weak self] in
            try? self?.writeHandle?.close()
            self?.writeHandle = nil
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        if !cancelled && !finished && newState == .failed {
            cancel()
            callbacks.onError("Direct peer connection failed")
        }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        guard !cancelled else { return }
        callbacks.onIceCandidate(SharedRTCFactory.serializeIceCandidate(candidate))
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        self.dc = dataChannel
        self.startedAt = Date()
        dataChannel.delegate = self
    }

    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        guard dataChannel.readyState == .open, let fileURL = sendFileURL else { return }
        pumpFile(url: fileURL, dc: dataChannel)
    }

    func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !cancelled else { return }

        if !buffer.isBinary {
            guard let json = try? JSONSerialization.jsonObject(with: buffer.data) as? [String: Any],
                  let type = json["type"] as? String else { return }
            if type == "ack" && !finished {
                finished = true
                cancel()
                callbacks.onComplete(nil)
            } else if type == "eof" && !finished {
                finished = true
                let saved = receiveURL
                writeQueue.async { [weak self] in
                    try? self?.writeHandle?.close()
                    self?.writeHandle = nil
                    if let ackData = try? JSONSerialization.data(withJSONObject: ["type": "ack"]) {
                        dataChannel.sendData(RTCDataBuffer(data: ackData, isBinary: false))
                    }
                    self?.callbacks.onComplete(saved)
                }
            }
            return
        }

        let chunk = buffer.data
        receivedBytes += Int64(chunk.count)
        let currentBytes = receivedBytes
        let now = Date()
        if now.timeIntervalSince(lastReportAt) >= 0.15 || currentBytes >= expectedSize {
            lastReportAt = now
            let elapsed = max(now.timeIntervalSince(startedAt), 0.05)
            callbacks.onProgress(currentBytes, Int64(Double(currentBytes) / elapsed))
        }

        writeQueue.async { [weak self] in
            do {
                try self?.writeHandle?.write(contentsOf: chunk)
            } catch {
                self?.cancel()
                self?.callbacks.onError("Disk write failed")
            }
        }
    }

    private func pumpFile(url: URL, dc: RTCDataChannel) {
        Task.detached(priority: .userInitiated) { [weak self] in
            guard let self else { return }
            let start = Date()
            var sentBytes: Int64 = 0
            var lastReport = Date.distantPast
            let chunkSize = 16_384

            do {
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }

                while !self.cancelled && dc.readyState == .open {
                    while dc.bufferedAmount > 128 * 1024 && !self.cancelled && dc.readyState == .open {
                        try? await Task.sleep(nanoseconds: 5_000_000)
                    }
                    guard let data = try handle.read(upToCount: chunkSize), !data.isEmpty else {
                        break
                    }
                    dc.sendData(RTCDataBuffer(data: data, isBinary: true))
                    sentBytes += Int64(data.count)

                    let now = Date()
                    if now.timeIntervalSince(lastReport) >= 0.15 || sentBytes >= self.expectedSize {
                        lastReport = now
                        let elapsed = max(now.timeIntervalSince(start), 0.05)
                        self.callbacks.onProgress(sentBytes, Int64(Double(sentBytes) / elapsed))
                    }
                }

                if !self.cancelled && dc.readyState == .open {
                    let eof = try JSONSerialization.data(withJSONObject: ["type": "eof", "bytes": sentBytes])
                    dc.sendData(RTCDataBuffer(data: eof, isBinary: false))
                }
            } catch {
                if !self.cancelled {
                    self.cancel()
                    self.callbacks.onError("Failed reading file")
                }
            }
        }
    }
}
