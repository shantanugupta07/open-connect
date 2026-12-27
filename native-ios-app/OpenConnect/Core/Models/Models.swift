import Foundation

enum ChannelType: String, Codable, Hashable {
    case DM, GROUP, PUBLIC, PRIVATE
}

struct User: Codable, Identifiable, Hashable {
    let id: String
    let username: String
    let email: String
    let displayName: String
    let avatarKey: String?
    let createdAt: String
}

struct AuthResponse: Codable {
    let accessToken: String
    let expiresInSeconds: Int
    let refreshToken: String
    let user: User
}

struct WsTicketResponse: Codable {
    let ticket: String
    let expiresInSeconds: Int
}

struct UserSummary: Codable, Identifiable, Hashable {
    let id: String
    let username: String
    let displayName: String
    let avatarKey: String?
    var online: Bool
}

struct ChannelSummary: Codable, Identifiable, Hashable {
    let id: String
    let type: ChannelType
    let name: String?
    let description: String?
    let createdBy: String
    var unreadCount: Int
    let archived: Bool?
    var dmPeer: UserSummary?
    let createdAt: String
    var updatedAt: String

    var displayTitle: String {
        if type == .DM {
            return dmPeer?.displayName ?? dmPeer?.username ?? "Direct Message"
        }
        return name ?? "Unnamed Channel"
    }

    var isDirectOrGroup: Bool {
        type == .DM || type == .GROUP
    }
}

struct ChannelMember: Codable, Identifiable, Hashable {
    var id: String { userId }
    let userId: String
    let username: String
    let displayName: String
    let avatarKey: String?
    let role: String
    var online: Bool
    let joinedAt: String
}

struct Attachment: Codable, Identifiable, Hashable {
    let id: String
    let filename: String
    let mimeType: String
    let sizeBytes: Int
    let sha256: String
    let status: String
    let createdAt: String
}

struct ReactionSummary: Codable, Hashable {
    let emoji: String
    let count: Int
    let userIds: [String]
}

struct Message: Codable, Identifiable, Hashable {
    var id: String
    let channelId: String
    let senderId: String
    let clientMsgId: String
    let threadRootId: String?
    var body: String?
    let attachments: [Attachment]
    var reactions: [ReactionSummary]?
    var editedAt: String?
    var createdAt: String
    var pending: Bool?
}

struct MessagePage: Codable {
    let items: [Message]
    let hasMore: Bool
    let nextCursor: String?
}

struct ActiveRoomSummary: Codable, Hashable {
    let channelId: String
    let roomId: String
    let participantCount: Int
    let mediaType: String
}

enum WsConnectionStatus: String {
    case disconnected
    case connecting
    case connected
}

struct StoredSession: Codable {
    let accessToken: String
    let refreshToken: String
    let user: User
}
