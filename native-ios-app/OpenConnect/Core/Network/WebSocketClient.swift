import Foundation

final class WebSocketClient {
    var onEvent: (([String: Any]) -> Void)?
    var onStatusChange: ((WsConnectionStatus) -> Void)?
    var onReconnected: (() -> Void)?

    private var task: URLSessionWebSocketTask?
    private let session: URLSession
    private var closedByUser = false
    private var hasConnectedOnce = false
    private var reconnectAttempt = 0
    private var heartbeatTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var outboundQueue: [[String: Any]] = []

    init() {
        let config = URLSessionConfiguration.default
        config.waitsForConnectivity = true
        self.session = URLSession(configuration: config)
    }

    func connect() {
        closedByUser = false
        cancelTimers()
        onStatusChange?(.connecting)

        Task {
            do {
                let ticketRes = try await APIClient.shared.wsTicket()
                if closedByUser { return }
                let encoded = ticketRes.ticket.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ticketRes.ticket
                guard let url = URL(string: "\(APIClient.shared.wsBaseURL)/ws?ticket=\(encoded)") else {
                    throw URLError(.badURL)
                }

                let wsTask = session.webSocketTask(with: url)
                self.task = wsTask
                wsTask.resume()

                let isReconnect = hasConnectedOnce
                hasConnectedOnce = true
                reconnectAttempt = 0
                onStatusChange?(.connected)
                startHeartbeat()
                flushQueue()
                if isReconnect {
                    onReconnected?()
                }
                await receiveLoop(wsTask)
            } catch {
                onStatusChange?(.disconnected)
                if !closedByUser {
                    scheduleReconnect()
                }
            }
        }
    }

    func disconnect() {
        closedByUser = true
        outboundQueue.removeAll()
        cancelTimers()
        task?.cancel(with: .normalClosure, reason: nil)
        task = nil
        onStatusChange?(.disconnected)
    }

    @discardableResult
    func send(_ payload: [String: Any]) -> Bool {
        guard let wsTask = task, wsTask.state == .running else {
            if let type = payload["type"] as? String,
               ["msg.send", "msg.edit", "msg.delete", "read.ack"].contains(type) {
                outboundQueue.append(payload)
            }
            return false
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8) else {
            return false
        }
        wsTask.send(.string(text)) { _ in }
        return true
    }

    private func flushQueue() {
        guard !outboundQueue.isEmpty else { return }
        let pending = outboundQueue
        outboundQueue.removeAll()
        for item in pending {
            send(item)
        }
    }

    private func receiveLoop(_ wsTask: URLSessionWebSocketTask) async {
        while !closedByUser && wsTask.state == .running {
            do {
                let message = try await wsTask.receive()
                if case .string(let text) = message,
                   let data = text.data(using: .utf8),
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    onEvent?(json)
                }
            } catch {
                break
            }
        }
        if self.task === wsTask {
            self.task = nil
            stopHeartbeat()
            onStatusChange?(.disconnected)
            if !closedByUser {
                scheduleReconnect()
            }
        }
    }

    private func startHeartbeat() {
        stopHeartbeat()
        heartbeatTask = Task {
            while !Task.isCancelled && !closedByUser {
                try? await Task.sleep(nanoseconds: 25_000_000_000)
                if !Task.isCancelled && !closedByUser {
                    send(["type": "ping"])
                }
            }
        }
    }

    private func stopHeartbeat() {
        heartbeatTask?.cancel()
        heartbeatTask = nil
    }

    private func scheduleReconnect() {
        reconnectTask?.cancel()
        let seconds = min(30.0, pow(2.0, Double(reconnectAttempt)))
        reconnectAttempt += 1
        reconnectTask = Task {
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if !Task.isCancelled && !closedByUser {
                connect()
            }
        }
    }

    private func cancelTimers() {
        stopHeartbeat()
        reconnectTask?.cancel()
        reconnectTask = nil
    }
}
