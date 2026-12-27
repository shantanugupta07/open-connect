import SwiftUI
import UniformTypeIdentifiers

struct ChatView: View {
    @Environment(AppStore.self) private var store
    @Environment(CallStore.self) private var callStore
    @Environment(P2PStore.self) private var p2pStore
    let channel: ChannelSummary

    @State private var draft = ""
    @State private var showFilePicker = false
    @FocusState private var isComposerFocused: Bool

    private static let quickReactions = ["👍", "❤️", "😂", "🔥", "😮"]

    private var messages: [Message] {
        store.messagesByChannel[channel.id] ?? []
    }

    private var typingNames: [String] {
        store.activeTypingNames(in: channel.id)
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 4) {
                    if messages.isEmpty {
                        ContentUnavailableView(
                            "No Messages Yet",
                            systemImage: "bubble.left",
                            description: Text("Send a message to start the conversation.")
                        )
                        .padding(.top, 80)
                    } else {
                        ForEach(Array(messages.enumerated()), id: \.element.id) { index, msg in
                            let prev = index > 0 ? messages[index - 1] : nil
                            let showDay = dayLabel(msg.createdAt) != prev.map { dayLabel($0.createdAt) }
                            let grouped = prev?.senderId == msg.senderId && !showDay

                            if showDay {
                                Text(dayLabel(msg.createdAt))
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 5)
                                    .adaptiveGlass(in: Capsule())
                                    .padding(.vertical, 10)
                            }

                            MessageBubbleRow(
                                message: msg,
                                isMine: msg.senderId == store.user?.id,
                                senderName: store.senderDisplayName(for: msg.senderId, in: channel.id),
                                showSenderHeader: !grouped && msg.senderId != store.user?.id,
                                onReact: { emoji in
                                    Haptics.selection()
                                    store.toggleReaction(channelId: channel.id, messageId: msg.id, emoji: emoji)
                                },
                                onDelete: {
                                    Haptics.medium()
                                    store.deleteMessage(channelId: channel.id, messageId: msg.id)
                                }
                            )
                            .padding(.top, grouped ? 1 : 8)
                            .id(msg.id)
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: messages.count) { _, _ in
                if let lastId = messages.last?.id {
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo(lastId, anchor: .bottom)
                    }
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 4) {
                if !typingNames.isEmpty {
                    Text("\(typingNames.joined(separator: ", ")) typing…")
                        .font(.caption)
                        .foregroundStyle(.indigo)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 20)
                }

                HStack(alignment: .bottom, spacing: 8) {
                    TextField("Message \(channel.displayTitle)", text: $draft, axis: .vertical)
                        .lineLimit(1...5)
                        .focused($isComposerFocused)
                        .padding(.leading, 14)
                        .padding(.vertical, 9)
                        .onChange(of: draft) { _, newValue in
                            if !newValue.isEmpty {
                                store.sendTyping(channelId: channel.id)
                            }
                        }

                    Button {
                        sendDraft()
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 32))
                            .foregroundStyle(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Color.secondary.opacity(0.4) : Color.indigo)
                    }
                    .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .padding(.trailing, 5)
                    .padding(.bottom, 3)
                }
                .adaptiveGlass(in: RoundedRectangle(cornerRadius: 24, style: .continuous), interactive: false)
                .padding(.horizontal, 12)
                .padding(.bottom, 8)
            }
        }
        .navigationTitle(channel.type == .DM ? channel.displayTitle : "# \(channel.displayTitle)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if channel.type == .DM && channel.dmPeer != nil {
                    Button {
                        Haptics.light()
                        showFilePicker = true
                    } label: {
                        Image(systemName: "paperclip")
                    }
                }
                Button {
                    Haptics.light()
                    startCall(mediaType: "AUDIO")
                } label: {
                    Image(systemName: "phone.fill")
                }
                Button {
                    Haptics.light()
                    startCall(mediaType: "VIDEO")
                } label: {
                    Image(systemName: "video.fill")
                }
            }
        }
        .fileImporter(isPresented: $showFilePicker, allowedContentTypes: [.item]) { result in
            if case .success(let url) = result, let peer = channel.dmPeer {
                p2pStore.sendFile(
                    channelId: channel.id,
                    peer: CallPeer(id: peer.id, username: peer.username, displayName: peer.displayName),
                    pickedURL: url
                )
            }
        }
        .task {
            await store.openChannel(channel.id)
        }
        .onDisappear {
            store.closeChannel(channel.id)
        }
    }

    private func startCall(mediaType: String) {
        if channel.type == .DM, let peer = channel.dmPeer {
            callStore.startCall(
                channelId: channel.id,
                peer: CallPeer(id: peer.id, username: peer.username, displayName: peer.displayName),
                mediaType: mediaType
            )
        } else {
            callStore.joinGroupRoom(
                channelId: channel.id,
                channelName: channel.displayTitle,
                mediaType: mediaType
            )
        }
    }

    private func sendDraft() {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        Haptics.light()
        store.sendMessage(channelId: channel.id, rawBody: trimmed)
        draft = ""
    }

    private func dayLabel(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) ?? Date()
        if Calendar.current.isDateInToday(date) { return "Today" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.month(.abbreviated).day().year())
    }
}

private struct MessageBubbleRow: View {
    let message: Message
    let isMine: Bool
    let senderName: String
    let showSenderHeader: Bool
    let onReact: (String) -> Void
    let onDelete: () -> Void

    private static let reactions = ["👍", "❤️", "😂", "🔥", "😮"]

    var body: some View {
        VStack(alignment: isMine ? .trailing : .leading, spacing: 4) {
            HStack {
                if isMine { Spacer(minLength: 48) }

                VStack(alignment: .leading, spacing: 3) {
                    if showSenderHeader {
                        Text(senderName)
                            .font(.caption2.bold())
                            .foregroundStyle(.indigo)
                    }
                    if let body = message.body, !body.isEmpty {
                        Text(body)
                            .font(.body)
                            .foregroundStyle(isMine ? .white : .primary)
                    }
                    if !message.attachments.isEmpty {
                        Label(
                            message.attachments.map(\.filename).joined(separator: ", "),
                            systemImage: "paperclip"
                        )
                        .font(.caption)
                        .foregroundStyle(isMine ? .white.opacity(0.85) : .secondary)
                    }
                    Text(timeLabel(message.createdAt) + (message.pending == true ? " · sending" : message.editedAt != nil ? " · edited" : ""))
                        .font(.system(size: 10))
                        .foregroundStyle(isMine ? .white.opacity(0.7) : .secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                .padding(.horizontal, 13)
                .padding(.vertical, 8)
                .background(
                    isMine ? Color.indigo : Color(.secondarySystemBackground),
                    in: UnevenRoundedRectangle(
                        topLeadingRadius: 18,
                        bottomLeadingRadius: isMine ? 18 : 5,
                        bottomTrailingRadius: isMine ? 5 : 18,
                        topTrailingRadius: 18,
                        style: .continuous
                    )
                )
                .contextMenu {
                    Section("Quick React") {
                        ForEach(Self.reactions, id: \.self) { emoji in
                            Button("React \(emoji)") {
                                onReact(emoji)
                            }
                        }
                    }
                    if let body = message.body {
                        Button {
                            UIPasteboard.general.string = body
                        } label: {
                            Label("Copy", systemImage: "doc.on.doc")
                        }
                    }
                    if isMine && message.pending != true {
                        Button(role: .destructive) {
                            onDelete()
                        } label: {
                            Label("Delete", systemImage: "trash")
                        }
                    }
                }

                if !isMine { Spacer(minLength: 48) }
            }

            if let reactions = message.reactions, !reactions.isEmpty {
                HStack(spacing: 5) {
                    ForEach(reactions, id: \.emoji) { reaction in
                        Button {
                            onReact(reaction.emoji)
                        } label: {
                            Text("\(reaction.emoji) \(reaction.count)")
                                .font(.caption2.weight(.medium))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Color(.secondarySystemFill), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func timeLabel(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        return date?.formatted(date: .omitted, time: .shortened) ?? ""
    }
}
