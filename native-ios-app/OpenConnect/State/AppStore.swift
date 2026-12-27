import Foundation
import Observation
import SwiftUI

enum AppThemePreference: String, CaseIterable, Identifiable {
    case system, dark, light
    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "System"
        case .dark: return "Dark"
        case .light: return "Light"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .dark: return .dark
        case .light: return .light
        }
    }
}

@MainActor
@Observable
final class AppStore {
    private static let themeKey = "open_connect_native_theme"

    var user: User?
    var isBootstrapping = true
    var wsStatus: WsConnectionStatus = .disconnected
    var channels: [ChannelSummary] = []
    var activeRoomsByChannel: [String: ActiveRoomSummary] = [:]
    var messagesByChannel: [String: [Message]] = [:]
    var membersByChannel: [String: [ChannelMember]] = [:]
    var typingByChannel: [String: [String: Date]] = [:]
    var activeChannelId: String?
    var pendingDeepLinkChannelId: String?
    var onUnhandledWsEvent: (([String: Any]) -> Void)?
    var onDidLogout: (() -> Void)?

    var themePreference: AppThemePreference {
        didSet {
            UserDefaults.standard.set(themePreference.rawValue, forKey: Self.themeKey)
        }
    }

    private let wsClient = WebSocketClient()
    private var lastTypingSentAt: Date = .distantPast
    private let decoder = JSONDecoder()

    var totalUnreadChats: Int {
        channels
            .filter { $0.archived != true && $0.isDirectOrGroup }
            .reduce(0) { $0 + $1.unreadCount }
    }

    var totalUnreadChannels: Int {
        channels
            .filter { $0.archived != true && !$0.isDirectOrGroup }
            .reduce(0) { $0 + $1.unreadCount }
    }

    init() {
        let savedTheme = UserDefaults.standard.string(forKey: Self.themeKey) ?? "system"
        self.themePreference = AppThemePreference(rawValue: savedTheme) ?? .system

        APIClient.shared.onTokensRefreshed = { [weak self] auth in
            Task { @MainActor in
                self?.persistAuth(auth)
            }
        }
        APIClient.shared.onAuthFailed = { [weak self] in
            Task { @MainActor in
                self?.clearSessionState()
            }
        }

        wsClient.onStatusChange = { [weak self] status in
            Task { @MainActor in
                self?.wsStatus = status
            }
        }
        wsClient.onEvent = { [weak self] json in
            Task { @MainActor in
                self?.handleWsEvent(json)
            }
        }
        wsClient.onReconnected = { [weak self] in
            Task { @MainActor in
                await self?.refreshChannels()
                await self?.refreshActiveCalls()
                if let activeId = self?.activeChannelId {
                    await self?.loadMessages(for: activeId)
                }
            }
        }

        NotificationManager.shared.onOpenChannel = { [weak self] channelId in
            self?.pendingDeepLinkChannelId = channelId
        }
    }

    // MARK: - Session Lifecycle
    func bootstrap() async {
        isBootstrapping = true
        defer { isBootstrapping = false }

        guard let stored = KeychainStore.loadSession() else {
            return
        }
        APIClient.shared.accessToken = stored.accessToken
        APIClient.shared.refreshToken = stored.refreshToken
        self.user = stored.user

        do {
            let freshUser = try await APIClient.shared.me()
            self.user = freshUser
            await refreshChannels()
            await refreshActiveCalls()
            wsClient.connect()
            _ = await NotificationManager.shared.requestAuthorization()
        } catch {
            clearSessionState()
        }
    }

    func login(identifier: String, password: String) async throws {
        let auth = try await APIClient.shared.login(identifier: identifier, password: password)
        persistAuth(auth)
        await refreshChannels()
        await refreshActiveCalls()
        wsClient.connect()
        _ = await NotificationManager.shared.requestAuthorization()
    }

    func register(username: String, email: String, displayName: String, password: String) async throws {
        let auth = try await APIClient.shared.register(
            username: username,
            email: email,
            displayName: displayName,
            password: password
        )
        persistAuth(auth)
        await refreshChannels()
        await refreshActiveCalls()
        wsClient.connect()
        _ = await NotificationManager.shared.requestAuthorization()
    }

    func logout() async {
        let rt = APIClient.shared.refreshToken
        wsClient.disconnect()
        if let rt {
            await APIClient.shared.logout(refreshToken: rt)
        }
        clearSessionState()
    }

    private func persistAuth(_ auth: AuthResponse) {
        APIClient.shared.accessToken = auth.accessToken
        APIClient.shared.refreshToken = auth.refreshToken
        self.user = auth.user
        KeychainStore.saveSession(
            StoredSession(accessToken: auth.accessToken, refreshToken: auth.refreshToken, user: auth.user)
        )
    }

    private func clearSessionState() {
        onDidLogout?()
        wsClient.disconnect()
        APIClient.shared.accessToken = nil
        APIClient.shared.refreshToken = nil
        KeychainStore.saveSession(nil)
        user = nil
        channels = []
        activeRoomsByChannel = [:]
        messagesByChannel = [:]
        membersByChannel = [:]
        typingByChannel = [:]
        activeChannelId = nil
        wsStatus = .disconnected
        NotificationManager.shared.updateBadgeCount(0)
    }

    // MARK: - Channels & Messages
    func refreshChannels() async {
        do {
            let list = try await APIClient.shared.listChannels()
            self.channels = list
            syncBadge()
        } catch {
            // keep existing cached list
        }
    }

    func refreshActiveCalls() async {
        do {
            let list = try await APIClient.shared.listActiveCalls()
            var map: [String: ActiveRoomSummary] = [:]
            for item in list where item.participantCount > 0 {
                map[item.channelId] = item
            }
            self.activeRoomsByChannel = map
        } catch {
            // ignore
        }
    }

    func openChannel(_ channelId: String) async {
        activeChannelId = channelId
        NotificationManager.shared.clearDelivered(for: channelId)
        await loadMessages(for: channelId)
    }

    func closeChannel(_ channelId: String) {
        if activeChannelId == channelId {
            activeChannelId = nil
        }
    }

    func loadMessages(for channelId: String) async {
        do {
            async let pageReq = APIClient.shared.getMessages(channelId: channelId, limit: 50)
            async let membersReq = APIClient.shared.listMembers(channelId: channelId)

            let page = try await pageReq
            let members = (try? await membersReq) ?? []
            let chronological = Array(page.items.reversed())

            messagesByChannel[channelId] = chronological
            membersByChannel[channelId] = members

            if let idx = channels.firstIndex(where: { $0.id == channelId }) {
                channels[idx].unreadCount = 0
                syncBadge()
            }

            if let lastMsg = chronological.last {
                wsClient.send([
                    "type": "read.ack",
                    "channelId": channelId,
                    "lastReadMessageId": lastMsg.id,
                ])
            }
        } catch {
            // ignore transient network error
        }
    }

    func sendMessage(channelId: String, rawBody: String) {
        let body = rawBody.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, let me = user else { return }

        let clientMsgId = UUID().uuidString.lowercased()
        let optimistic = Message(
            id: "temp-\(clientMsgId)",
            channelId: channelId,
            senderId: me.id,
            clientMsgId: clientMsgId,
            threadRootId: nil,
            body: body,
            attachments: [],
            reactions: [],
            editedAt: nil,
            createdAt: ISO8601DateFormatter().string(from: Date()),
            pending: true
        )

        var list = messagesByChannel[channelId] ?? []
        list.append(optimistic)
        messagesByChannel[channelId] = list

        wsClient.send([
            "type": "msg.send",
            "channelId": channelId,
            "clientMsgId": clientMsgId,
            "body": body,
            "attachmentIds": [],
        ])
    }

    func sendTyping(channelId: String) {
        let now = Date()
        guard now.timeIntervalSince(lastTypingSentAt) >= 2.5 else { return }
        lastTypingSentAt = now
        wsClient.send(["type": "typing.start", "channelId": channelId])
    }

    func toggleReaction(channelId: String, messageId: String, emoji: String) {
        wsClient.send([
            "type": "reaction.toggle",
            "channelId": channelId,
            "messageId": messageId,
            "emoji": emoji,
        ])
    }

    func deleteMessage(channelId: String, messageId: String) {
        wsClient.send([
            "type": "msg.delete",
            "channelId": channelId,
            "messageId": messageId,
        ])
    }

    func startDirectMessage(targetUserId: String) async throws -> ChannelSummary {
        let dm = try await APIClient.shared.getOrCreateDm(targetUserId: targetUserId)
        await refreshChannels()
        return dm
    }

    func createChannel(name: String, type: ChannelType, description: String?) async throws -> ChannelSummary {
        let created = try await APIClient.shared.createChannel(name: name, type: type, description: description)
        await refreshChannels()
        return created
    }

    func senderDisplayName(for senderId: String, in channelId: String) -> String {
        if senderId == user?.id {
            return user?.displayName ?? user?.username ?? "You"
        }
        if let member = membersByChannel[channelId]?.first(where: { $0.userId == senderId }) {
            return member.displayName
        }
        if let ch = channels.first(where: { $0.id == channelId }), ch.dmPeer?.id == senderId {
            return ch.dmPeer?.displayName ?? ch.dmPeer?.username ?? "User"
        }
        return "User"
    }

    func sendRawWs(_ payload: [String: Any]) {
        wsClient.send(payload)
    }

    func activeTypingNames(in channelId: String) -> [String] {
        guard let map = typingByChannel[channelId] else { return [] }
        let now = Date()
        return map
            .filter { $0.value > now }
            .map { senderDisplayName(for: $0.key, in: channelId) }
    }

    // MARK: - WebSocket Event Dispatch
    private func handleWsEvent(_ json: [String: Any]) {
        guard let type = json["type"] as? String else { return }

        switch type {
        case "msg.new":
            guard let msgObj = json["message"],
                  let data = try? JSONSerialization.data(withJSONObject: msgObj),
                  let msg = try? decoder.decode(Message.self, from: data) else { return }

            var list = (messagesByChannel[msg.channelId] ?? []).filter {
                $0.id != msg.id && $0.clientMsgId != msg.clientMsgId
            }
            list.append(msg)
            messagesByChannel[msg.channelId] = list

            if let idx = channels.firstIndex(where: { $0.id == msg.channelId }) {
                channels[idx].updatedAt = msg.createdAt
                if activeChannelId != msg.channelId && msg.senderId != user?.id {
                    channels[idx].unreadCount += 1
                }
                syncBadge()
            }

            if activeChannelId == msg.channelId {
                wsClient.send([
                    "type": "read.ack",
                    "channelId": msg.channelId,
                    "lastReadMessageId": msg.id,
                ])
            } else if msg.senderId != user?.id {
                let ch = channels.first(where: { $0.id == msg.channelId })
                let isDm = ch?.type == .DM
                let title = senderDisplayName(for: msg.senderId, in: msg.channelId)
                let subtitle = isDm ? "Direct Message" : (ch?.name.map { "#\($0)" })
                NotificationManager.shared.showMessageNotification(
                    title: title,
                    subtitle: subtitle,
                    body: msg.body ?? "Sent an attachment",
                    channelId: msg.channelId
                )
            }

        case "msg.ack":
            guard let channelId = json["channelId"] as? String,
                  let clientMsgId = json["clientMsgId"] as? String,
                  let messageId = json["messageId"] as? String,
                  let createdAt = json["createdAt"] as? String else { return }
            if var list = messagesByChannel[channelId],
               let idx = list.firstIndex(where: { $0.clientMsgId == clientMsgId }) {
                list[idx].id = messageId
                list[idx].createdAt = createdAt
                list[idx].pending = false
                messagesByChannel[channelId] = list
            }

        case "msg.updated":
            guard let channelId = json["channelId"] as? String,
                  let messageId = json["messageId"] as? String,
                  let body = json["body"] as? String else { return }
            let editedAt = json["editedAt"] as? String
            if var list = messagesByChannel[channelId],
               let idx = list.firstIndex(where: { $0.id == messageId }) {
                list[idx].body = body
                list[idx].editedAt = editedAt
                messagesByChannel[channelId] = list
            }

        case "msg.deleted":
            guard let channelId = json["channelId"] as? String,
                  let messageId = json["messageId"] as? String else { return }
            messagesByChannel[channelId]?.removeAll { $0.id == messageId }

        case "reaction.updated":
            guard let channelId = json["channelId"] as? String,
                  let messageId = json["messageId"] as? String,
                  let rawReactions = json["reactions"],
                  let data = try? JSONSerialization.data(withJSONObject: rawReactions),
                  let reactions = try? decoder.decode([ReactionSummary].self, from: data) else { return }
            if var list = messagesByChannel[channelId],
               let idx = list.firstIndex(where: { $0.id == messageId }) {
                list[idx].reactions = reactions
                messagesByChannel[channelId] = list
            }

        case "typing":
            guard let channelId = json["channelId"] as? String,
                  let userId = json["userId"] as? String,
                  userId != user?.id else { return }
            var map = typingByChannel[channelId] ?? [:]
            map[userId] = Date().addingTimeInterval(4)
            typingByChannel[channelId] = map

        case "presence.update":
            guard let userId = json["userId"] as? String,
                  let status = json["status"] as? String else { return }
            let isOnline = status == "ONLINE"
            for i in channels.indices where channels[i].dmPeer?.id == userId {
                channels[i].dmPeer?.online = isOnline
            }

        case "channel.sync":
            Task { await refreshChannels() }

        case "room.active":
            guard let channelId = json["channelId"] as? String,
                  let roomId = json["roomId"] as? String,
                  let count = json["participantCount"] as? Int,
                  let mediaType = json["mediaType"] as? String else { return }
            if count > 0 {
                activeRoomsByChannel[channelId] = ActiveRoomSummary(
                    channelId: channelId,
                    roomId: roomId,
                    participantCount: count,
                    mediaType: mediaType
                )
            } else {
                activeRoomsByChannel.removeValue(forKey: channelId)
            }

        default:
            onUnhandledWsEvent?(json)
        }
    }

    private func syncBadge() {
        NotificationManager.shared.updateBadgeCount(totalUnreadChats + totalUnreadChannels)
    }
}
