import SwiftUI

struct ConversationListView: View {
    enum Mode {
        case chats
        case channels

        var title: String {
            switch self {
            case .chats: return "Chats"
            case .channels: return "Channels"
            }
        }

        var searchPrompt: String {
            switch self {
            case .chats: return "Search chats"
            case .channels: return "Search channels"
            }
        }
    }

    @Environment(AppStore.self) private var store
    let mode: Mode

    @State private var searchText = ""
    @State private var path = NavigationPath()
    @State private var showNewSheet = false

    private var filteredChannels: [ChannelSummary] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return store.channels
            .filter { ch in
                if ch.archived == true { return false }
                if mode == .chats && !ch.isDirectOrGroup { return false }
                if mode == .channels && ch.isDirectOrGroup { return false }
                if q.isEmpty { return true }
                return ch.displayTitle.lowercased().contains(q)
                    || (ch.dmPeer?.username.lowercased().contains(q) ?? false)
            }
            .sorted { $0.updatedAt > $1.updatedAt }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if store.wsStatus != .connected {
                    HStack(spacing: 8) {
                        ProgressView()
                            .controlSize(.small)
                        Text(store.wsStatus == .connecting ? "Connecting to server…" : "Offline — reconnecting…")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .listRowBackground(Color.clear)
                }

                if filteredChannels.isEmpty {
                    ContentUnavailableView(
                        mode == .chats ? "No Chats Yet" : "No Channels Yet",
                        systemImage: mode == .chats ? "bubble.left.and.bubble.right" : "number",
                        description: Text("Tap + in the top right to start a conversation.")
                    )
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                } else {
                    ForEach(filteredChannels) { channel in
                        NavigationLink(value: channel) {
                            ConversationRow(
                                channel: channel,
                                activeRoom: store.activeRoomsByChannel[channel.id]
                            )
                        }
                    }
                }
            }
            .listStyle(.plain)
            .refreshable {
                await store.refreshChannels()
                await store.refreshActiveCalls()
            }
            .searchable(text: $searchText, prompt: mode.searchPrompt)
            .navigationTitle(mode.title)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Haptics.light()
                        showNewSheet = true
                    } label: {
                        Image(systemName: "square.and.pencil")
                            .fontWeight(.semibold)
                    }
                }
            }
            .navigationDestination(for: ChannelSummary.self) { channel in
                ChatView(channel: channel)
            }
            .sheet(isPresented: $showNewSheet) {
                NewConversationSheet(initialTab: mode == .chats ? 0 : 1) { created in
                    path.append(created)
                }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
            .onChange(of: store.pendingDeepLinkChannelId) { _, targetId in
                guard let targetId,
                      let ch = store.channels.first(where: { $0.id == targetId }) else { return }
                let belongsHere = (mode == .chats && ch.isDirectOrGroup) || (mode == .channels && !ch.isDirectOrGroup)
                if belongsHere {
                    store.pendingDeepLinkChannelId = nil
                    path.append(ch)
                }
            }
        }
    }
}

private struct ConversationRow: View {
    let channel: ChannelSummary
    let activeRoom: ActiveRoomSummary?

    var body: some View {
        HStack(spacing: 12) {
            AvatarView(
                name: channel.displayTitle,
                size: 48,
                online: channel.type == .DM ? (channel.dmPeer?.online ?? false) : nil,
                isChannel: channel.type != .DM
            )

            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(channel.displayTitle)
                        .font(.body.weight(.semibold))
                        .lineLimit(1)
                    Spacer()
                    Text(shortDate(channel.updatedAt))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                HStack {
                    Text(
                        channel.type == .DM
                            ? "@\(channel.dmPeer?.username ?? "")"
                            : (channel.description ?? "\(channel.type.rawValue.lowercased()) channel")
                    )
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                    Spacer()

                    if let activeRoom {
                        Label("\(activeRoom.participantCount)", systemImage: "phone.fill")
                            .font(.caption2.bold())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Color.green, in: Capsule())
                    }

                    if channel.unreadCount > 0 {
                        Text(channel.unreadCount > 99 ? "99+" : "\(channel.unreadCount)")
                            .font(.caption2.bold())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Color.indigo, in: Capsule())
                    }
                }
            }
        }
        .padding(.vertical, 3)
    }

    private func shortDate(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return "" }
        if Calendar.current.isDateInToday(date) {
            return date.formatted(date: .omitted, time: .shortened)
        }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}
