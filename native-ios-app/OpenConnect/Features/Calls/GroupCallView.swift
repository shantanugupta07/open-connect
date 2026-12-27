import SwiftUI

struct GroupCallView: View {
    @Environment(AppStore.self) private var store
    @Environment(CallStore.self) private var callStore

    private let columns = [
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
    ]

    var body: some View {
        ZStack {
            if !callStore.groupActive, let invite = callStore.incomingRoomInvite {
                VStack {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(invite.inviter.displayName) invited you")
                                .font(.subheadline.bold())
                            Text("#\(invite.channelName) · \(invite.mediaType.lowercased()) call")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Dismiss") {
                            callStore.incomingRoomInvite = nil
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)

                        Button("Join") {
                            Haptics.success()
                            callStore.joinGroupRoom(
                                channelId: invite.channelId,
                                channelName: invite.channelName,
                                mediaType: invite.mediaType
                            )
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.green)
                        .controlSize(.small)
                    }
                    .padding(14)
                    .adaptiveGlass(in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .padding(.horizontal, 14)
                    .padding(.top, 8)
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .fullScreenCover(isPresented: Binding(
            get: { callStore.groupActive },
            set: { _ in }
        )) {
            activeRoomView
        }
    }

    private var activeRoomView: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            VStack(spacing: 0) {
                VStack(spacing: 2) {
                    Text("# \(callStore.groupChannelName ?? "Group Call")")
                        .font(.headline)
                        .foregroundStyle(.white)
                    Text("\(callStore.groupParticipants.count) in call")
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.65))
                }
                .padding(.vertical, 12)

                ScrollView {
                    LazyVGrid(columns: columns, spacing: 10) {
                        ForEach(callStore.groupParticipants) { participant in
                            let isMe = participant.userId == store.user?.id
                            let track = isMe
                                ? callStore.groupLocalVideoTrack
                                : callStore.groupRemoteVideoTracks[participant.userId]
                            let showVideo = track != nil
                                && (isMe ? (callStore.groupVideoEnabled || callStore.groupScreenSharing) : (participant.videoEnabled || participant.screenSharing))

                            ZStack(alignment: .bottomLeading) {
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .fill(Color.white.opacity(0.08))

                                if showVideo {
                                    RTCVideoViewRepresentable(
                                        track: track,
                                        mirror: isMe && !callStore.groupScreenSharing,
                                        contentMode: (isMe ? callStore.groupScreenSharing : participant.screenSharing) ? .scaleAspectFit : .scaleAspectFill
                                    )
                                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                } else {
                                    AvatarView(name: participant.displayName, size: 64)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                                }

                                HStack(spacing: 5) {
                                    Text(participant.displayName + (isMe ? " (You)" : ""))
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.white)
                                        .lineLimit(1)
                                    Spacer()
                                    if participant.muted {
                                        Image(systemName: "mic.slash.fill")
                                            .font(.caption2)
                                            .foregroundStyle(.red)
                                    }
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(.ultraThinMaterial, in: Capsule())
                                .padding(8)
                            }
                            .frame(height: 210)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.bottom, 120)
                }
            }

            VStack {
                Spacer()
                HStack(spacing: 14) {
                    groupBtn(icon: callStore.groupMuted ? "mic.slash.fill" : "mic.fill", active: callStore.groupMuted) {
                        Haptics.light()
                        callStore.toggleGroupMute()
                    }
                    groupBtn(icon: callStore.groupVideoEnabled ? "video.fill" : "video.slash.fill", active: callStore.groupVideoEnabled) {
                        Haptics.light()
                        callStore.toggleGroupCamera()
                    }
                    groupBtn(icon: "rectangle.inset.filled.and.person.filled", active: callStore.groupScreenSharing) {
                        Haptics.light()
                        Task { await callStore.toggleGroupScreenShare() }
                    }
                    if callStore.groupVideoEnabled && !callStore.groupScreenSharing {
                        groupBtn(icon: "arrow.triangle.2.circlepath.camera.fill") {
                            Haptics.light()
                            callStore.switchGroupCamera()
                        }
                    }
                    groupBtn(icon: "phone.down.fill", tint: .red) {
                        Haptics.medium()
                        callStore.leaveGroupRoom()
                    }
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .adaptiveGlass(in: Capsule(), interactive: false)
                .padding(.bottom, 28)
            }
        }
        .preferredColorScheme(.dark)
    }

    private func groupBtn(
        icon: String,
        active: Bool = false,
        tint: Color? = nil,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 52, height: 52)
                .background(tint ?? (active ? Color.indigo : Color.white.opacity(0.16)), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
    }
}
