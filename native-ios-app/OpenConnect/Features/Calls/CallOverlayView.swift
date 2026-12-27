import SwiftUI

struct CallOverlayView: View {
    @Environment(CallStore.self) private var callStore
    @State private var pipOffset: CGSize = .zero

    var body: some View {
        ZStack {
            if callStore.phase == .idle, let notice = callStore.notice {
                VStack {
                    Spacer()
                    Text(notice)
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .adaptiveGlass(in: Capsule())
                        .padding(.bottom, 100)
                }
                .transition(.opacity)
            }
        }
        .fullScreenCover(isPresented: Binding(
            get: { callStore.phase != .idle },
            set: { _ in }
        )) {
            activeCallView
        }
    }

    private var activeCallView: some View {
        let peerName = callStore.peer?.displayName ?? callStore.peer?.username ?? "Caller"
        let hasRemoteVideo = callStore.remoteVideoTrack != nil
            && (callStore.remoteVideoEnabled || callStore.remoteScreenSharing || callStore.mediaType == "VIDEO")

        return ZStack {
            Color.black.ignoresSafeArea()

            if hasRemoteVideo {
                RTCVideoViewRepresentable(
                    track: callStore.remoteVideoTrack,
                    mirror: false,
                    contentMode: callStore.remoteScreenSharing ? .scaleAspectFit : .scaleAspectFill
                )
                .ignoresSafeArea()
            } else {
                VStack(spacing: 16) {
                    AvatarView(name: peerName, size: 108)
                        .padding(10)
                        .background(Color.indigo.opacity(0.2), in: Circle())
                    Text(peerName)
                        .font(.title.bold())
                        .foregroundStyle(.white)
                    statusSubtitle
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.75))
                }
            }

            if hasRemoteVideo {
                VStack {
                    VStack(spacing: 2) {
                        Text(peerName)
                            .font(.subheadline.bold())
                            .foregroundStyle(.white)
                        statusSubtitle
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.8))
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .adaptiveGlass(in: Capsule())
                    .padding(.top, 12)
                    Spacer()
                }
            }

            if (callStore.videoEnabled || callStore.screenSharing), let localTrack = callStore.localVideoTrack {
                VStack {
                    HStack {
                        Spacer()
                        RTCVideoViewRepresentable(
                            track: localTrack,
                            mirror: !callStore.screenSharing,
                            contentMode: callStore.screenSharing ? .scaleAspectFit : .scaleAspectFill
                        )
                            .frame(width: 112, height: 158)
                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .stroke(.white.opacity(0.3), lineWidth: 1.5)
                            )
                            .shadow(radius: 12)
                            .offset(pipOffset)
                            .gesture(
                                DragGesture()
                                    .onChanged { value in pipOffset = value.translation }
                                    .onEnded { _ in
                                        withAnimation(.spring()) { pipOffset = .zero }
                                    }
                            )
                            .padding(.top, 56)
                            .padding(.trailing, 16)
                    }
                    Spacer()
                }
            }

            VStack {
                Spacer()
                controlBar
                    .padding(.bottom, 28)
            }
        }
        .preferredColorScheme(.dark)
    }

    @ViewBuilder
    private var statusSubtitle: some View {
        switch callStore.phase {
        case .incoming:
            Text("Incoming \(callStore.mediaType == "VIDEO" ? "video" : "voice") call…")
        case .outgoing:
            Text("Ringing…")
        case .connecting:
            Text("Connecting…")
        case .connected:
            if let started = callStore.connectedAt {
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    let secs = max(0, Int(ctx.date.timeIntervalSince(started)))
                    Text(String(format: "%02d:%02d", secs / 60, secs % 60))
                        .monospacedDigit()
                }
            } else {
                Text("Connected")
            }
        case .idle:
            EmptyView()
        }
    }

    private var controlBar: some View {
        HStack(spacing: 14) {
            if callStore.phase == .incoming {
                callButton(icon: "phone.down.fill", tint: .red, size: 62) {
                    Haptics.medium()
                    callStore.rejectCall()
                }
                callButton(icon: "phone.fill", tint: .green, size: 62) {
                    Haptics.success()
                    callStore.acceptCall()
                }
            } else {
                callButton(icon: callStore.muted ? "mic.slash.fill" : "mic.fill", active: callStore.muted) {
                    Haptics.light()
                    callStore.toggleMute()
                }
                callButton(icon: callStore.speakerOn ? "speaker.wave.3.fill" : "speaker.fill", active: callStore.speakerOn) {
                    Haptics.light()
                    callStore.toggleSpeaker()
                }
                callButton(icon: callStore.videoEnabled ? "video.fill" : "video.slash.fill", active: callStore.videoEnabled) {
                    Haptics.light()
                    Task { await callStore.toggleCamera() }
                }
                callButton(icon: "rectangle.inset.filled.and.person.filled", active: callStore.screenSharing) {
                    Haptics.light()
                    Task { await callStore.toggleScreenShare() }
                }
                if callStore.videoEnabled && !callStore.screenSharing {
                    callButton(icon: "arrow.triangle.2.circlepath.camera.fill") {
                        Haptics.light()
                        callStore.switchCamera()
                    }
                }
                callButton(icon: "phone.down.fill", tint: .red) {
                    Haptics.medium()
                    callStore.endCall()
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .adaptiveGlass(in: Capsule(), interactive: false)
        .id(callStore.phase == .incoming ? "incoming-bar" : "active-bar")
    }

    private func callButton(
        icon: String,
        active: Bool = false,
        tint: Color? = nil,
        size: CGFloat = 52,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(
                    tint ?? (active ? Color.indigo : Color.white.opacity(0.16)),
                    in: Circle()
                )
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Direct P2P Transfer Overlay

struct P2PTransferBanner: View {
    @Environment(P2PStore.self) private var p2pStore

    var body: some View {
        if !p2pStore.transfers.isEmpty {
            VStack {
                Spacer()
                VStack(spacing: 8) {
                    ForEach(p2pStore.transfers.prefix(3)) { item in
                        transferCard(item)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 92)
            }
            .animation(.spring(response: 0.3, dampingFraction: 0.85), value: p2pStore.transfers.count)
        }
    }

    private func transferCard(_ item: P2PTransferItem) -> some View {
        let progress = item.fileSize > 0
            ? min(1.0, Double(item.bytesTransferred) / Double(item.fileSize))
            : 0.0

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: item.direction == .send ? "arrow.up.circle.fill" : "arrow.down.circle.fill")
                    .font(.title3)
                    .foregroundStyle(item.direction == .send ? Color.indigo : Color.green)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.fileName)
                        .font(.subheadline.bold())
                        .lineLimit(1)
                    Text(subtitle(item, progress: progress))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
            }

            if item.status == .transferring {
                ProgressView(value: progress)
                    .tint(.indigo)
            }

            if let err = item.error {
                Text(err)
                    .font(.caption2)
                    .foregroundStyle(.red)
            }

            HStack {
                Spacer()
                switch item.status {
                case .incoming:
                    Button("Decline") { p2pStore.rejectTransfer(item.id) }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    Button("Accept") {
                        Haptics.light()
                        p2pStore.acceptTransfer(item.id)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.indigo)
                    .controlSize(.small)
                case .pending, .connecting, .transferring:
                    Button("Cancel", role: .destructive) {
                        p2pStore.cancelTransfer(item.id)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                case .completed, .failed, .cancelled:
                    if item.status == .completed, let url = item.savedURL {
                        ShareLink(item: url) {
                            Label("Save / Share", systemImage: "square.and.arrow.up")
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.indigo)
                        .controlSize(.small)
                    }
                    Button("Dismiss") { p2pStore.dismissTransfer(item.id) }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
            }
        }
        .padding(13)
        .adaptiveGlass(in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func subtitle(_ item: P2PTransferItem, progress: Double) -> String {
        let sizeStr = ByteCountFormatter.string(fromByteCount: item.fileSize, countStyle: .file)
        if item.status == .transferring {
            let speedStr = ByteCountFormatter.string(fromByteCount: item.speedBps, countStyle: .file)
            return "\(item.peer.displayName) · \(sizeStr) · \(Int(progress * 100))% (\(speedStr)/s)"
        }
        return "\(item.peer.displayName) · \(sizeStr) · \(item.status.rawValue)"
    }
}
