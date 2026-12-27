import Foundation
import Observation
import WebRTC

enum CallPhase: String {
    case idle, outgoing, incoming, connecting, connected
}

struct CallPeer: Codable, Hashable {
    let id: String
    let username: String
    let displayName: String
}

struct RoomParticipant: Codable, Identifiable, Hashable {
    var id: String { userId }
    let userId: String
    let username: String
    let displayName: String
    var muted: Bool
    var videoEnabled: Bool
    var screenSharing: Bool
}

struct RoomInviteBanner: Identifiable {
    var id: String { roomId }
    let roomId: String
    let channelId: String
    let channelName: String
    let inviter: CallPeer
    let mediaType: String
}

@MainActor
@Observable
final class CallStore {
    // 1-on-1 DM Call State
    var phase: CallPhase = .idle
    var mediaType: String = "AUDIO"
    var callId: String?
    var channelId: String?
    var peer: CallPeer?
    var muted = false
    var speakerOn = true
    var videoEnabled = false
    var screenSharing = false
    var remoteVideoEnabled = false
    var remoteScreenSharing = false
    var localVideoTrack: RTCVideoTrack?
    var remoteVideoTrack: RTCVideoTrack?
    var connectedAt: Date?
    var notice: String?

    // Group Call State
    var groupActive = false
    var groupChannelId: String?
    var groupChannelName: String?
    var groupParticipants: [RoomParticipant] = []
    var groupLocalVideoTrack: RTCVideoTrack?
    var groupRemoteVideoTracks: [String: RTCVideoTrack] = [:]
    var groupMuted = false
    var groupVideoEnabled = false
    var groupScreenSharing = false
    var incomingRoomInvite: RoomInviteBanner?

    var sendWs: (([String: Any]) -> Void)?
    var currentUserId: (() -> String?)?

    private let rtc = WebRTCManager()
    private let groupRtc = GroupCallManager()
    private let decoder = JSONDecoder()

    init() {
        setupRtcCallbacks()
        setupGroupRtcCallbacks()
    }

    // MARK: - 1-on-1 Actions
    func startCall(channelId: String, peer: CallPeer, mediaType: String) {
        guard phase == .idle else { return }
        let wantVideo = mediaType == "VIDEO"
        self.mediaType = mediaType
        self.channelId = channelId
        self.peer = peer
        self.phase = .outgoing
        self.muted = false
        self.speakerOn = wantVideo
        self.videoEnabled = wantVideo

        Task {
            await SharedRTCFactory.requestMediaPermissions(withVideo: wantVideo)
            rtc.prepareMedia(withVideo: wantVideo, speaker: speakerOn)
            sendWs?([
                "type": "call.invite",
                "channelId": channelId,
                "mediaType": mediaType,
            ])
        }
    }

    func acceptCall() {
        guard phase == .incoming, let callId else { return }
        let wantVideo = mediaType == "VIDEO"
        self.phase = .connecting
        self.muted = false
        self.speakerOn = wantVideo
        self.videoEnabled = wantVideo

        Task {
            await SharedRTCFactory.requestMediaPermissions(withVideo: wantVideo)
            rtc.prepareMedia(withVideo: wantVideo, speaker: speakerOn)
            rtc.initPeerConnection(attachLocalTracks: false)
            sendWs?(["type": "call.accept", "callId": callId])
        }
    }

    func rejectCall() {
        if let callId {
            sendWs?(["type": "call.reject", "callId": callId])
        }
        resetCall()
    }

    func endCall() {
        if let callId {
            sendWs?(["type": phase == .outgoing ? "call.cancel" : "call.end", "callId": callId])
        }
        resetCall()
    }

    func toggleMute() {
        muted.toggle()
        rtc.setMuted(muted)
    }

    func toggleSpeaker() {
        speakerOn.toggle()
        rtc.setSpeaker(speakerOn)
    }

    func toggleCamera() async {
        let next = !videoEnabled
        let active = await rtc.setVideoEnabled(next)
        videoEnabled = active
        syncCallMedia()
    }

    func switchCamera() {
        rtc.switchCamera()
    }

    func toggleScreenShare() async {
        if screenSharing {
            await rtc.stopScreenShare()
            screenSharing = false
            syncCallMedia()
            return
        }
        let started = await rtc.startScreenShare()
        if started {
            screenSharing = true
            syncCallMedia()
        }
    }

    // MARK: - Group Call Actions
    func joinGroupRoom(channelId: String, channelName: String, mediaType: String) {
        guard let me = currentUserId?() else { return }
        if groupActive && groupChannelId != channelId {
            leaveGroupRoom()
        }
        let wantVideo = mediaType == "VIDEO"
        groupActive = true
        groupChannelId = channelId
        groupChannelName = channelName
        groupMuted = false
        groupVideoEnabled = wantVideo
        if incomingRoomInvite?.channelId == channelId {
            incomingRoomInvite = nil
        }

        groupRtc.start(myUserId: me, withVideo: wantVideo)
        sendWs?([
            "type": "room.join",
            "channelId": channelId,
            "mediaType": mediaType,
            "muted": false,
            "videoEnabled": wantVideo,
        ])
    }

    func leaveGroupRoom() {
        if let cid = groupChannelId {
            sendWs?(["type": "room.leave", "channelId": cid])
        }
        groupRtc.cleanup()
        groupActive = false
        groupChannelId = nil
        groupChannelName = nil
        groupParticipants = []
        groupLocalVideoTrack = nil
        groupRemoteVideoTracks = [:]
        groupMuted = false
        groupVideoEnabled = false
        groupScreenSharing = false
    }

    func toggleGroupMute() {
        groupMuted.toggle()
        groupRtc.setMuted(groupMuted)
        syncGroupMedia()
    }

    func toggleGroupCamera() {
        let active = groupRtc.setVideoEnabled(!groupVideoEnabled)
        groupVideoEnabled = active
        syncGroupMedia()
    }

    func switchGroupCamera() {
        groupRtc.switchCamera()
    }

    func toggleGroupScreenShare() async {
        if groupScreenSharing {
            await groupRtc.stopScreenShare()
            groupScreenSharing = false
            syncGroupMedia()
            return
        }
        let started = await groupRtc.startScreenShare()
        if started {
            groupScreenSharing = true
            syncGroupMedia()
        }
    }

    func resetAll() {
        if let callId { sendWs?(["type": "call.end", "callId": callId]) }
        resetCall()
        leaveGroupRoom()
        incomingRoomInvite = nil
    }

    // MARK: - WebSocket Event Handling
    func handleWsEvent(_ json: [String: Any]) {
        guard let type = json["type"] as? String else { return }

        switch type {
        case "call.ringing":
            if phase == .outgoing, let cid = json["callId"] as? String {
                callId = cid
            }

        case "call.incoming":
            guard let cid = json["callId"] as? String,
                  let chId = json["channelId"] as? String,
                  let callerObj = json["caller"],
                  let data = try? JSONSerialization.data(withJSONObject: callerObj),
                  let caller = try? decoder.decode(CallPeer.self, from: data) else { return }
            if phase != .idle {
                sendWs?(["type": "call.reject", "callId": cid])
                return
            }
            let mType = (json["mediaType"] as? String) ?? "AUDIO"
            callId = cid
            channelId = chId
            peer = caller
            mediaType = mType
            phase = .incoming
            NotificationManager.shared.showMessageNotification(
                title: "Incoming \(mType == "VIDEO" ? "Video" : "Voice") Call",
                subtitle: "Open-Connect",
                body: "\(caller.displayName) is calling…",
                channelId: chId
            )

        case "call.accepted":
            guard let cid = json["callId"] as? String, cid == callId else { return }
            phase = .connecting
            rtc.initPeerConnection()
            Task {
                do {
                    let sdp = try await rtc.createOffer()
                    sendWs?(["type": "call.offer", "callId": cid, "sdp": sdp])
                } catch {
                    endCall()
                }
            }

        case "call.offer":
            guard let cid = json["callId"] as? String, cid == callId,
                  let sdp = json["sdp"] as? [String: Any] else { return }
            Task {
                do {
                    let answer = try await rtc.handleRemoteOffer(sdp)
                    sendWs?(["type": "call.answer", "callId": cid, "sdp": answer])
                } catch {
                    endCall()
                }
            }

        case "call.answer":
            guard let cid = json["callId"] as? String, cid == callId,
                  let sdp = json["sdp"] as? [String: Any] else { return }
            Task { try? await rtc.handleRemoteAnswer(sdp) }

        case "call.ice":
            guard let cid = json["callId"] as? String, cid == callId,
                  let cand = json["candidate"] as? [String: Any] else { return }
            Task { await rtc.addRemoteIceCandidate(cand) }

        case "call.media":
            guard let cid = json["callId"] as? String, cid == callId else { return }
            remoteVideoEnabled = (json["videoEnabled"] as? Bool) ?? false
            remoteScreenSharing = (json["screenSharing"] as? Bool) ?? false

        case "call.handled":
            if (json["callId"] as? String) == callId {
                resetCall(notice: "Answered on another device")
            }

        case "call.ended":
            if (json["callId"] as? String) == callId || phase == .outgoing {
                let reason = (json["reason"] as? String) ?? "ENDED"
                resetCall(notice: formatEndReason(reason))
            }

        // MARK: Group Room Signaling
        case "room.invite":
            guard let roomId = json["roomId"] as? String,
                  let chId = json["channelId"] as? String,
                  let chName = json["channelName"] as? String,
                  let inviterObj = json["inviter"],
                  let data = try? JSONSerialization.data(withJSONObject: inviterObj),
                  let inviter = try? decoder.decode(CallPeer.self, from: data) else { return }
            if groupChannelId == chId { return }
            let mType = (json["mediaType"] as? String) ?? "AUDIO"
            incomingRoomInvite = RoomInviteBanner(
                roomId: roomId,
                channelId: chId,
                channelName: chName,
                inviter: inviter,
                mediaType: mType
            )

        case "room.state":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let partsObj = json["participants"],
                  let data = try? JSONSerialization.data(withJSONObject: partsObj),
                  let parts = try? decoder.decode([RoomParticipant].self, from: data) else { return }
            groupParticipants = parts
            let me = currentUserId?()
            for p in parts where p.userId != me {
                groupRtc.ensurePeer(p.userId, initiateOffer: true)
            }

        case "room.participant.joined":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let pObj = json["participant"],
                  let data = try? JSONSerialization.data(withJSONObject: pObj),
                  let participant = try? decoder.decode(RoomParticipant.self, from: data) else { return }
            groupParticipants.removeAll { $0.userId == participant.userId }
            groupParticipants.append(participant)
            if participant.userId != currentUserId?() {
                groupRtc.ensurePeer(participant.userId, initiateOffer: false)
            }

        case "room.participant.left":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let uid = json["userId"] as? String else { return }
            groupRtc.removePeer(uid)
            groupParticipants.removeAll { $0.userId == uid }

        case "room.media":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let uid = json["userId"] as? String,
                  let idx = groupParticipants.firstIndex(where: { $0.userId == uid }) else { return }
            groupParticipants[idx].muted = (json["muted"] as? Bool) ?? false
            groupParticipants[idx].videoEnabled = (json["videoEnabled"] as? Bool) ?? false
            groupParticipants[idx].screenSharing = (json["screenSharing"] as? Bool) ?? false

        case "room.offer":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let fromUid = json["fromUserId"] as? String,
                  let sdp = json["sdp"] as? [String: Any] else { return }
            Task { await groupRtc.handleOffer(from: fromUid, sdp: sdp) }

        case "room.answer":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let fromUid = json["fromUserId"] as? String,
                  let sdp = json["sdp"] as? [String: Any] else { return }
            Task { await groupRtc.handleAnswer(from: fromUid, sdp: sdp) }

        case "room.ice":
            guard let chId = json["channelId"] as? String, chId == groupChannelId,
                  let fromUid = json["fromUserId"] as? String,
                  let cand = json["candidate"] as? [String: Any] else { return }
            Task { await groupRtc.handleIce(from: fromUid, dict: cand) }

        default:
            break
        }
    }

    private func setupRtcCallbacks() {
        rtc.onIceCandidate = { [weak self] cand in
            Task { @MainActor in
                guard let cid = self?.callId else { return }
                self?.sendWs?(["type": "call.ice", "callId": cid, "candidate": cand])
            }
        }
        rtc.onRenegotiateOffer = { [weak self] sdp in
            Task { @MainActor in
                guard let cid = self?.callId else { return }
                self?.sendWs?(["type": "call.offer", "callId": cid, "sdp": sdp])
            }
        }
        rtc.onConnected = { [weak self] in
            Task { @MainActor in
                guard let self, self.phase != .idle else { return }
                self.phase = .connected
                if self.connectedAt == nil { self.connectedAt = Date() }
                self.syncCallMedia()
            }
        }
        rtc.onDisconnected = { [weak self] in
            Task { @MainActor in
                guard let self, self.phase == .connected else { return }
                self.endCall()
            }
        }
        rtc.onLocalVideoTrack = { [weak self] track in
            Task { @MainActor in self?.localVideoTrack = track }
        }
        rtc.onRemoteVideoTrack = { [weak self] track in
            Task { @MainActor in self?.remoteVideoTrack = track }
        }
    }

    private func setupGroupRtcCallbacks() {
        groupRtc.onOffer = { [weak self] targetUid, sdp in
            Task { @MainActor in
                guard let cid = self?.groupChannelId else { return }
                self?.sendWs?(["type": "room.offer", "channelId": cid, "targetUserId": targetUid, "sdp": sdp])
            }
        }
        groupRtc.onAnswer = { [weak self] targetUid, sdp in
            Task { @MainActor in
                guard let cid = self?.groupChannelId else { return }
                self?.sendWs?(["type": "room.answer", "channelId": cid, "targetUserId": targetUid, "sdp": sdp])
            }
        }
        groupRtc.onIceCandidate = { [weak self] targetUid, cand in
            Task { @MainActor in
                guard let cid = self?.groupChannelId else { return }
                self?.sendWs?(["type": "room.ice", "channelId": cid, "targetUserId": targetUid, "candidate": cand])
            }
        }
        groupRtc.onLocalVideoTrack = { [weak self] track in
            Task { @MainActor in self?.groupLocalVideoTrack = track }
        }
        groupRtc.onRemoteVideoTrack = { [weak self] uid, track in
            Task { @MainActor in
                if let track { self?.groupRemoteVideoTracks[uid] = track }
                else { self?.groupRemoteVideoTracks.removeValue(forKey: uid) }
            }
        }
    }

    private func syncCallMedia() {
        guard let callId else { return }
        sendWs?([
            "type": "call.media",
            "callId": callId,
            "videoEnabled": videoEnabled,
            "screenSharing": screenSharing,
        ])
    }

    private func syncGroupMedia() {
        guard let groupChannelId else { return }
        sendWs?([
            "type": "room.media",
            "channelId": groupChannelId,
            "muted": groupMuted,
            "videoEnabled": groupVideoEnabled,
            "screenSharing": groupScreenSharing,
        ])
    }

    private func resetCall(notice: String? = nil) {
        rtc.cleanup()
        phase = .idle
        mediaType = "AUDIO"
        callId = nil
        channelId = nil
        peer = nil
        muted = false
        videoEnabled = false
        screenSharing = false
        remoteVideoEnabled = false
        remoteScreenSharing = false
        localVideoTrack = nil
        remoteVideoTrack = nil
        connectedAt = nil
        if let notice {
            self.notice = notice
            Task {
                try? await Task.sleep(nanoseconds: 3_500_000_000)
                if self.notice == notice { self.notice = nil }
            }
        }
    }

    private func formatEndReason(_ reason: String) -> String {
        switch reason {
        case "BUSY": return "User is busy"
        case "OFFLINE": return "User is offline"
        case "REJECTED": return "Call declined"
        case "MISSED": return "No answer"
        case "PEER_DISCONNECTED": return "Peer disconnected"
        case "CANCELLED": return "Call cancelled"
        default: return "Call ended"
        }
    }
}

// MARK: - Direct P2P File Transfer Store

struct P2PTransferItem: Identifiable {
    enum Direction { case send, receive }
    enum Status: String { case pending, incoming, connecting, transferring, completed, failed, cancelled }

    let id: String
    let direction: Direction
    let channelId: String
    let peer: CallPeer
    let fileName: String
    let fileSize: Int64
    var status: Status
    var bytesTransferred: Int64 = 0
    var speedBps: Int64 = 0
    var savedURL: URL?
    var error: String?
}

@MainActor
@Observable
final class P2PStore {
    var transfers: [P2PTransferItem] = []
    var sendWs: (([String: Any]) -> Void)?

    private let manager = P2PFileManager()
    private var outgoingFiles: [String: (url: URL, size: Int64)] = [:]
    private let decoder = JSONDecoder()

    func sendFile(channelId: String, peer: CallPeer, pickedURL: URL) {
        let accessed = pickedURL.startAccessingSecurityScopedResource()
        defer {
            if accessed { pickedURL.stopAccessingSecurityScopedResource() }
        }

        let fileName = pickedURL.lastPathComponent
        let tempCopy = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(UUID().uuidString)_\(fileName)")
        do {
            try FileManager.default.copyItem(at: pickedURL, to: tempCopy)
            let attrs = try FileManager.default.attributesOfItem(atPath: tempCopy.path)
            let fileSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
            let transferId = UUID().uuidString.lowercased()

            outgoingFiles[transferId] = (tempCopy, fileSize)
            let item = P2PTransferItem(
                id: transferId,
                direction: .send,
                channelId: channelId,
                peer: peer,
                fileName: fileName,
                fileSize: fileSize,
                status: .pending
            )
            transfers.insert(item, at: 0)

            sendWs?([
                "type": "p2p.offer",
                "transferId": transferId,
                "channelId": channelId,
                "fileName": fileName,
                "fileSize": fileSize,
                "mimeType": "application/octet-stream",
            ])
        } catch {
            // ignore unreadable file
        }
    }

    func acceptTransfer(_ id: String) {
        patch(id) { $0.status = .connecting }
        sendWs?(["type": "p2p.accept", "transferId": id])
    }

    func rejectTransfer(_ id: String) {
        sendWs?(["type": "p2p.reject", "transferId": id])
        transfers.removeAll { $0.id == id }
    }

    func cancelTransfer(_ id: String) {
        cleanupTempFile(id)
        manager.cleanup(transferId: id)
        sendWs?(["type": "p2p.cancel", "transferId": id])
        patch(id) { $0.status = .cancelled }
    }

    func dismissTransfer(_ id: String) {
        cleanupTempFile(id)
        transfers.removeAll { $0.id == id }
    }

    func resetAll() {
        for id in Array(outgoingFiles.keys) { cleanupTempFile(id) }
        manager.cleanupAll()
        transfers = []
    }

    func handleWsEvent(_ json: [String: Any]) {
        guard let type = json["type"] as? String else { return }

        switch type {
        case "p2p.incoming":
            guard let tid = json["transferId"] as? String,
                  let cid = json["channelId"] as? String,
                  let fileName = json["fileName"] as? String,
                  let senderObj = json["sender"],
                  let data = try? JSONSerialization.data(withJSONObject: senderObj),
                  let sender = try? decoder.decode(CallPeer.self, from: data) else { return }
            let size = (json["fileSize"] as? NSNumber)?.int64Value ?? 0
            let item = P2PTransferItem(
                id: tid,
                direction: .receive,
                channelId: cid,
                peer: sender,
                fileName: fileName,
                fileSize: size,
                status: .incoming
            )
            transfers.removeAll { $0.id == tid }
            transfers.insert(item, at: 0)
            NotificationManager.shared.showMessageNotification(
                title: "Incoming P2P File",
                subtitle: sender.displayName,
                body: fileName,
                channelId: cid
            )

        case "p2p.accepted":
            guard let tid = json["transferId"] as? String,
                  let file = outgoingFiles[tid] else { return }
            patch(tid) { $0.status = .connecting }
            Task {
                do {
                    let sdp = try await manager.startSender(
                        transferId: tid,
                        fileURL: file.url,
                        fileSize: file.size,
                        callbacks: P2PFileManager.Callbacks(
                            onIceCandidate: { [weak self] cand in
                                Task { @MainActor in
                                    self?.sendWs?(["type": "p2p.ice", "transferId": tid, "candidate": cand])
                                }
                            },
                            onProgress: { [weak self] bytes, speed in
                                Task { @MainActor in
                                    self?.patch(tid) {
                                        $0.status = .transferring
                                        $0.bytesTransferred = bytes
                                        $0.speedBps = speed
                                    }
                                }
                            },
                            onComplete: { [weak self] _ in
                                Task { @MainActor in
                                    self?.cleanupTempFile(tid)
                                    self?.patch(tid) {
                                        $0.status = .completed
                                        $0.bytesTransferred = file.size
                                    }
                                    self?.sendWs?(["type": "p2p.complete", "transferId": tid])
                                }
                            },
                            onError: { [weak self] err in
                                Task { @MainActor in
                                    self?.cleanupTempFile(tid)
                                    self?.patch(tid) {
                                        $0.status = .failed
                                        $0.error = err
                                    }
                                    self?.sendWs?(["type": "p2p.cancel", "transferId": tid])
                                }
                            }
                        )
                    )
                    sendWs?(["type": "p2p.sdp.offer", "transferId": tid, "sdp": sdp])
                } catch {
                    cleanupTempFile(tid)
                    patch(tid) { $0.status = .failed; $0.error = "Offer failed" }
                    sendWs?(["type": "p2p.cancel", "transferId": tid])
                }
            }

        case "p2p.sdp.offer":
            guard let tid = json["transferId"] as? String,
                  let sdp = json["sdp"] as? [String: Any],
                  let item = transfers.first(where: { $0.id == tid }) else { return }
            Task {
                do {
                    let answer = try await manager.handleReceiverOffer(
                        transferId: tid,
                        sdp: sdp,
                        fileName: item.fileName,
                        fileSize: item.fileSize,
                        callbacks: P2PFileManager.Callbacks(
                            onIceCandidate: { [weak self] cand in
                                Task { @MainActor in
                                    self?.sendWs?(["type": "p2p.ice", "transferId": tid, "candidate": cand])
                                }
                            },
                            onProgress: { [weak self] bytes, speed in
                                Task { @MainActor in
                                    self?.patch(tid) {
                                        $0.status = .transferring
                                        $0.bytesTransferred = bytes
                                        $0.speedBps = speed
                                    }
                                }
                            },
                            onComplete: { [weak self] savedURL in
                                Task { @MainActor in
                                    self?.patch(tid) {
                                        $0.status = .completed
                                        $0.bytesTransferred = item.fileSize
                                        $0.savedURL = savedURL
                                    }
                                }
                            },
                            onError: { [weak self] err in
                                Task { @MainActor in
                                    self?.patch(tid) {
                                        $0.status = .failed
                                        $0.error = err
                                    }
                                    self?.sendWs?(["type": "p2p.cancel", "transferId": tid])
                                }
                            }
                        )
                    )
                    sendWs?(["type": "p2p.sdp.answer", "transferId": tid, "sdp": answer])
                } catch {
                    patch(tid) { $0.status = .failed; $0.error = "Answer failed" }
                    sendWs?(["type": "p2p.cancel", "transferId": tid])
                }
            }

        case "p2p.sdp.answer":
            guard let tid = json["transferId"] as? String,
                  let sdp = json["sdp"] as? [String: Any] else { return }
            Task { await manager.handleSenderAnswer(transferId: tid, sdp: sdp) }

        case "p2p.ice":
            guard let tid = json["transferId"] as? String,
                  let cand = json["candidate"] as? [String: Any] else { return }
            Task { await manager.addIceCandidate(transferId: tid, dict: cand) }

        case "p2p.handled":
            if let tid = json["transferId"] as? String {
                transfers.removeAll { $0.id == tid }
            }

        case "p2p.ended":
            guard let tid = json["transferId"] as? String else { return }
            let reason = (json["reason"] as? String) ?? "ENDED"
            cleanupTempFile(tid)
            manager.cleanup(transferId: tid)
            patch(tid) {
                if $0.status != .completed {
                    $0.status = reason == "CANCELLED" ? .cancelled : .failed
                    $0.error = reason
                }
            }

        default:
            break
        }
    }

    private func patch(_ id: String, mutate: (inout P2PTransferItem) -> Void) {
        if let idx = transfers.firstIndex(where: { $0.id == id }) {
            mutate(&transfers[idx])
        }
    }

    private func cleanupTempFile(_ id: String) {
        if let file = outgoingFiles.removeValue(forKey: id) {
            try? FileManager.default.removeItem(at: file.url)
        }
    }
}
