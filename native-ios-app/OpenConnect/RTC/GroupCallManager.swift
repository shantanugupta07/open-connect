import AVFoundation
import Foundation
import ReplayKit
import WebRTC

final class GroupCallManager {
    var onOffer: ((String, [String: Any]) -> Void)?
    var onAnswer: ((String, [String: Any]) -> Void)?
    var onIceCandidate: ((String, [String: Any]) -> Void)?
    var onRemoteVideoTrack: ((String, RTCVideoTrack?) -> Void)?
    var onLocalVideoTrack: ((RTCVideoTrack?) -> Void)?

    private var myUserId: String?
    private var localAudioTrack: RTCAudioTrack?
    private var localVideoTrack: RTCVideoTrack?
    private var videoSource: RTCVideoSource?
    private var capturer: RTCCameraVideoCapturer?
    private var screenVideoSource: RTCVideoSource?
    private var screenVideoTrack: RTCVideoTrack?
    private var screenCapturer: RTCVideoCapturer?
    private var isScreenSharing = false
    private var usingFrontCamera = true
    private var peers: [String: GroupPeerSlot] = [:]

    @MainActor
    func start(myUserId: String, withVideo: Bool) {
        cleanup()
        self.myUserId = myUserId
        SharedRTCFactory.configureAudioSession(speaker: true)

        let audioConstraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        let audioSource = SharedRTCFactory.factory.audioSource(with: audioConstraints)
        localAudioTrack = SharedRTCFactory.factory.audioTrack(with: audioSource, trackId: "group-audio0")

        if withVideo {
            startCamera()
        }
    }

    func ensurePeer(_ peerUserId: String, initiateOffer: Bool) {
        guard let myUserId, peerUserId != myUserId else { return }
        if peers[peerUserId] != nil { return }

        let slot = GroupPeerSlot(peerUserId: peerUserId)
        slot.onIceCandidate = { [weak self] cand in
            self?.onIceCandidate?(peerUserId, cand)
        }
        slot.onRemoteVideoTrack = { [weak self] track in
            self?.onRemoteVideoTrack?(peerUserId, track)
        }

        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let pc = SharedRTCFactory.factory.peerConnection(
            with: SharedRTCFactory.defaultConfiguration(),
            constraints: constraints,
            delegate: slot
        ) else { return }

        slot.pc = pc
        if let audio = localAudioTrack { pc.add(audio, streamIds: ["group-stream"]) }
        if let video = localVideoTrack { pc.add(video, streamIds: ["group-stream"]) }
        peers[peerUserId] = slot

        if initiateOffer {
            Task { await sendOffer(to: slot) }
        }
    }

    func removePeer(_ peerUserId: String) {
        guard let slot = peers.removeValue(forKey: peerUserId) else { return }
        slot.pc?.close()
        slot.pc = nil
        onRemoteVideoTrack?(peerUserId, nil)
    }

    func handleOffer(from peerUserId: String, sdp: [String: Any]) async {
        if peers[peerUserId] == nil {
            ensurePeer(peerUserId, initiateOffer: false)
        }
        guard let slot = peers[peerUserId],
              let pc = slot.pc,
              let sdpStr = sdp["sdp"] as? String else { return }

        let remote = RTCSessionDescription(type: .offer, sdp: sdpStr)
        try? await setRemote(pc, remote)
        slot.hasRemoteDesc = true
        await flushIce(slot)

        let constraints = RTCMediaConstraints(
            mandatoryConstraints: [
                kRTCMediaConstraintsOfferToReceiveAudio: kRTCMediaConstraintsValueTrue,
                kRTCMediaConstraintsOfferToReceiveVideo: kRTCMediaConstraintsValueTrue,
            ],
            optionalConstraints: nil
        )
        let answer: RTCSessionDescription? = try? await withCheckedThrowingContinuation { cont in
            pc.answer(for: constraints) { desc, err in
                if let err { cont.resume(throwing: err) }
                else if let desc { cont.resume(returning: desc) }
                else { cont.resume(throwing: NSError(domain: "GroupRTC", code: 1)) }
            }
        }
        if let answer {
            try? await setLocal(pc, answer)
            onAnswer?(peerUserId, [
                "type": RTCSessionDescription.string(for: answer.type),
                "sdp": answer.sdp,
            ])
        }
    }

    func handleAnswer(from peerUserId: String, sdp: [String: Any]) async {
        guard let slot = peers[peerUserId],
              let pc = slot.pc,
              let sdpStr = sdp["sdp"] as? String else { return }
        let remote = RTCSessionDescription(type: .answer, sdp: sdpStr)
        try? await setRemote(pc, remote)
        slot.hasRemoteDesc = true
        await flushIce(slot)
    }

    func handleIce(from peerUserId: String, dict: [String: Any]) async {
        guard let slot = peers[peerUserId],
              let sdp = dict["candidate"] as? String else { return }
        let sdpMid = dict["sdpMid"] as? String
        let mLine = (dict["sdpMLineIndex"] as? NSNumber)?.int32Value ?? 0
        let candidate = RTCIceCandidate(sdp: sdp, sdpMLineIndex: mLine, sdpMid: sdpMid)
        if !slot.hasRemoteDesc {
            slot.pendingIce.append(candidate)
            return
        }
        try? await slot.pc?.add(candidate)
    }

    func setMuted(_ muted: Bool) {
        localAudioTrack?.isEnabled = !muted
    }

    @MainActor
    func setVideoEnabled(_ enabled: Bool) -> Bool {
        if let track = localVideoTrack {
            track.isEnabled = enabled
            onLocalVideoTrack?(enabled ? track : nil)
            return enabled
        }
        guard enabled else { return false }
        startCamera()
        guard let track = localVideoTrack else { return false }
        for slot in peers.values {
            slot.pc?.add(track, streamIds: ["group-stream"])
            Task { await sendOffer(to: slot) }
        }
        return true
    }

    @MainActor
    func switchCamera() {
        usingFrontCamera.toggle()
        restartCapture()
    }

    @MainActor
    func startScreenShare() async -> Bool {
        guard !isScreenSharing else { return true }
        let recorder = RPScreenRecorder.shared()
        guard recorder.isAvailable else { return false }

        let source = SharedRTCFactory.factory.videoSource()
        let cap = RTCVideoCapturer(delegate: source)
        let track = SharedRTCFactory.factory.videoTrack(with: source, trackId: "group-screen0")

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

        for slot in peers.values {
            guard let pc = slot.pc else { continue }
            if let sender = pc.senders.first(where: { $0.track?.kind == kRTCMediaStreamTrackKindVideo }) {
                sender.track = track
            } else {
                pc.add(track, streamIds: ["group-stream"])
                Task { await sendOffer(to: slot) }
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

        let restored: RTCVideoTrack? = (localVideoTrack?.isEnabled == true) ? localVideoTrack : nil
        for slot in peers.values {
            if let sender = slot.pc?.senders.first(where: { $0.track?.kind == kRTCMediaStreamTrackKindVideo }) {
                sender.track = restored
            }
        }
        onLocalVideoTrack?(restored)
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
        for slot in peers.values {
            slot.pc?.close()
            slot.pc = nil
        }
        peers.removeAll()
        capturer?.stopCapture()
        capturer = nil
        videoSource = nil
        localVideoTrack = nil
        localAudioTrack = nil
        myUserId = nil
        onLocalVideoTrack?(nil)
    }

    private func sendOffer(to slot: GroupPeerSlot) async {
        guard let pc = slot.pc else { return }
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: [
                kRTCMediaConstraintsOfferToReceiveAudio: kRTCMediaConstraintsValueTrue,
                kRTCMediaConstraintsOfferToReceiveVideo: kRTCMediaConstraintsValueTrue,
            ],
            optionalConstraints: nil
        )
        let offer: RTCSessionDescription? = try? await withCheckedThrowingContinuation { cont in
            pc.offer(for: constraints) { desc, err in
                if let err { cont.resume(throwing: err) }
                else if let desc { cont.resume(returning: desc) }
                else { cont.resume(throwing: NSError(domain: "GroupRTC", code: 2)) }
            }
        }
        if let offer {
            try? await setLocal(pc, offer)
            onOffer?(slot.peerUserId, [
                "type": RTCSessionDescription.string(for: offer.type),
                "sdp": offer.sdp,
            ])
        }
    }

    private func startCamera() {
        let source = SharedRTCFactory.factory.videoSource()
        videoSource = source
        let cap = RTCCameraVideoCapturer(delegate: source)
        capturer = cap
        let track = SharedRTCFactory.factory.videoTrack(with: source, trackId: "group-video0")
        localVideoTrack = track
        restartCapture()
        onLocalVideoTrack?(track)
    }

    private func restartCapture() {
        guard let cap = capturer else { return }
        let devices = RTCCameraVideoCapturer.captureDevices()
        let desired: AVCaptureDevice.Position = usingFrontCamera ? .front : .back
        guard let device = devices.first(where: { $0.position == desired }) ?? devices.first else { return }
        let formats = RTCCameraVideoCapturer.supportedFormats(for: device)
        let selected = formats.first(where: {
            let d = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
            return d.width >= 640 && d.height >= 480
        }) ?? formats.last
        guard let format = selected else { return }
        cap.startCapture(with: device, format: format, fps: 24)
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

    private func flushIce(_ slot: GroupPeerSlot) async {
        let queued = slot.pendingIce
        slot.pendingIce.removeAll()
        for c in queued {
            try? await slot.pc?.add(c)
        }
    }
}

private final class GroupPeerSlot: NSObject, RTCPeerConnectionDelegate {
    let peerUserId: String
    var pc: RTCPeerConnection?
    var hasRemoteDesc = false
    var pendingIce: [RTCIceCandidate] = []
    var onIceCandidate: (([String: Any]) -> Void)?
    var onRemoteVideoTrack: ((RTCVideoTrack?) -> Void)?

    init(peerUserId: String) {
        self.peerUserId = peerUserId
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {
        if let v = stream.videoTracks.first { onRemoteVideoTrack?(v) }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        onIceCandidate?(SharedRTCFactory.serializeIceCandidate(candidate))
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd rtpReceiver: RTCRtpReceiver, streams mediaStreams: [RTCMediaStream]) {
        if let v = rtpReceiver.track as? RTCVideoTrack { onRemoteVideoTrack?(v) }
    }
}
