import Foundation
import UIKit

struct APIError: LocalizedError {
    let status: Int
    let code: String
    let detail: String

    var errorDescription: String? { detail }
}

final class APIClient {
    static let shared = APIClient()

    private static let serverUrlKey = "open_connect_native_server_url"
    private static let defaultServerUrl = "http://127.0.0.1:8120"

    var accessToken: String?
    var refreshToken: String?
    var onTokensRefreshed: ((AuthResponse) -> Void)?
    var onAuthFailed: (() -> Void)?

    private let session: URLSession
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    var serverURL: String {
        get {
            let saved = UserDefaults.standard.string(forKey: Self.serverUrlKey)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            return (saved?.isEmpty == false) ? saved! : Self.defaultServerUrl
        }
        set {
            let cleaned = newValue
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            UserDefaults.standard.set(cleaned.isEmpty ? Self.defaultServerUrl : cleaned, forKey: Self.serverUrlKey)
        }
    }

    var wsBaseURL: String {
        if serverURL.hasPrefix("https://") {
            return "wss://" + serverURL.dropFirst("https://".count)
        }
        if serverURL.hasPrefix("http://") {
            return "ws://" + serverURL.dropFirst("http://".count)
        }
        return serverURL
    }

    private let deviceInfo: String

    private init() {
        self.deviceInfo = "OpenConnect-iOS/\(ProcessInfo.processInfo.operatingSystemVersionString)"
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 30
        self.session = URLSession(configuration: config)
    }

    private func performRequest<T: Decodable>(
        path: String,
        method: String = "GET",
        body: [String: Any]? = nil,
        authenticated: Bool = true,
        retried: Bool = false
    ) async throws -> T {
        guard let url = URL(string: "\(serverURL)\(path)") else {
            throw APIError(status: 0, code: "INVALID_URL", detail: "Invalid server URL: \(serverURL)")
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        if authenticated, let token = accessToken {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw APIError(status: 0, code: "NETWORK", detail: "No response from server")
        }

        if http.statusCode == 401 && authenticated && !retried {
            if await tryRefreshToken() {
                return try await performRequest(
                    path: path,
                    method: method,
                    body: body,
                    authenticated: authenticated,
                    retried: true
                )
            }
        }

        guard (200...299).contains(http.statusCode) else {
            var code = "HTTP_\(http.statusCode)"
            var detail = HTTPURLResponse.localizedString(forStatusCode: http.statusCode)
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let c = json["code"] as? String { code = c }
                if let d = json["detail"] as? String { detail = d }
                else if let m = json["message"] as? String { detail = m }
            }
            throw APIError(status: http.statusCode, code: code, detail: detail)
        }

        if T.self == EmptyResponse.self {
            return EmptyResponse() as! T
        }
        return try decoder.decode(T.self, from: data)
    }

    private func tryRefreshToken() async -> Bool {
        guard let rt = refreshToken else {
            onAuthFailed?()
            return false
        }
        guard let url = URL(string: "\(serverURL)/api/v1/auth/refresh") else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "refreshToken": rt,
            "deviceInfo": deviceInfo,
        ])
        do {
            let (data, res) = try await session.data(for: req)
            guard let http = res as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                onAuthFailed?()
                return false
            }
            let auth = try decoder.decode(AuthResponse.self, from: data)
            self.accessToken = auth.accessToken
            self.refreshToken = auth.refreshToken
            onTokensRefreshed?(auth)
            return true
        } catch {
            onAuthFailed?()
            return false
        }
    }

    // MARK: - Auth
    func login(identifier: String, password: String) async throws -> AuthResponse {
        try await performRequest(
            path: "/api/v1/auth/login",
            method: "POST",
            body: ["identifier": identifier, "password": password, "deviceInfo": deviceInfo],
            authenticated: false
        )
    }

    func register(username: String, email: String, displayName: String, password: String) async throws -> AuthResponse {
        try await performRequest(
            path: "/api/v1/auth/register",
            method: "POST",
            body: [
                "username": username,
                "email": email,
                "displayName": displayName,
                "password": password,
                "deviceInfo": deviceInfo,
            ],
            authenticated: false
        )
    }

    func logout(refreshToken: String) async {
        let _: EmptyResponse? = try? await performRequest(
            path: "/api/v1/auth/logout",
            method: "POST",
            body: ["refreshToken": refreshToken]
        )
    }

    func me() async throws -> User {
        try await performRequest(path: "/api/v1/auth/me")
    }

    func wsTicket() async throws -> WsTicketResponse {
        try await performRequest(path: "/api/v1/auth/ws-ticket", method: "POST")
    }

    // MARK: - Channels & Messages
    func listChannels() async throws -> [ChannelSummary] {
        try await performRequest(path: "/api/v1/channels")
    }

    func listActiveCalls() async throws -> [ActiveRoomSummary] {
        try await performRequest(path: "/api/v1/channels/active-calls")
    }

    func createChannel(name: String, type: ChannelType, description: String?) async throws -> ChannelSummary {
        var body: [String: Any] = ["name": name, "type": type.rawValue]
        if let description, !description.isEmpty {
            body["description"] = description
        }
        return try await performRequest(path: "/api/v1/channels", method: "POST", body: body)
    }

    func getOrCreateDm(targetUserId: String) async throws -> ChannelSummary {
        try await performRequest(
            path: "/api/v1/channels/dm",
            method: "POST",
            body: ["targetUserId": targetUserId]
        )
    }

    func listMembers(channelId: String) async throws -> [ChannelMember] {
        try await performRequest(path: "/api/v1/channels/\(channelId)/members")
    }

    func searchUsers(query: String) async throws -> [UserSummary] {
        let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? query
        return try await performRequest(path: "/api/v1/users/search?q=\(encoded)")
    }

    func getMessages(channelId: String, before: String? = nil, limit: Int = 50) async throws -> MessagePage {
        var path = "/api/v1/channels/\(channelId)/messages?limit=\(limit)"
        if let before {
            path += "&before=\(before)"
        }
        return try await performRequest(path: path)
    }
}

private struct EmptyResponse: Decodable {}
