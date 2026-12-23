package com.openconnect.backend.realtime.handler;

import static com.openconnect.backend.realtime.handler.WsJsonSupport.textOrNull;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.uuidOrNull;

import com.openconnect.backend.channel.service.ChannelMembershipService;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.common.ratelimit.RateLimitResult;
import com.openconnect.backend.common.ratelimit.RateLimitRule;
import com.openconnect.backend.common.ratelimit.RateLimiterService;
import com.openconnect.backend.realtime.TicketHandshakeInterceptor;
import com.openconnect.backend.realtime.protocol.ChatEvents.ErrorEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.PongEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.PresenceUpdateEvent;
import com.openconnect.backend.realtime.registry.InMemorySessionRegistry;
import java.io.IOException;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@RequiredArgsConstructor
public class ChatWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(ChatWebSocketHandler.class);

    public static final RateLimitRule WS_SESSION_CEILING_RULE = new RateLimitRule(150, 50, Duration.ofSeconds(1));
    public static final RateLimitRule WS_CHAT_RULE = new RateLimitRule(20, 5, Duration.ofSeconds(1));
    public static final RateLimitRule WS_INVITE_RULE = new RateLimitRule(6, 1, Duration.ofSeconds(5));
    public static final RateLimitRule WS_TYPING_RULE = new RateLimitRule(5, 1, Duration.ofSeconds(1));
    private static final int MAX_CONSECUTIVE_FLOOD_VIOLATIONS = 10;

    private final InMemorySessionRegistry sessionRegistry;
    private final ChannelMembershipService membershipService;
    private final MessagingWsHandler messagingHandler;
    private final CallSignalingWsHandler callHandler;
    private final GroupCallWsHandler groupCallHandler;
    private final P2pTransferWsHandler p2pHandler;
    private final RateLimiterService rateLimiter;
    private final ObjectMapper objectMapper;
    private final ConcurrentHashMap<String, AtomicInteger> sessionFloodViolations = new ConcurrentHashMap<>();

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        UUID userId = getUserId(session);
        log.info("[WS] CONNECTED user={} session={} remote={}", userId, session.getId(), session.getRemoteAddress());
        boolean becameOnline = sessionRegistry.register(userId, session);
        if (becameOnline) {
            Set<UUID> peers = membershipService.getPeerUserIds(userId);
            sessionRegistry.sendToUsers(peers, PresenceUpdateEvent.online(userId));
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        UUID userId = getUserId(session);
        UUID clientMsgId = null;

        // Global per-session frame ceiling (protects against raw WS flooding)
        RateLimitResult ceiling = rateLimiter.tryConsume("ws:session", session.getId(), WS_SESSION_CEILING_RULE);
        if (!ceiling.allowed()) {
            int violations = sessionFloodViolations
                    .computeIfAbsent(session.getId(), k -> new AtomicInteger())
                    .incrementAndGet();
            log.warn("[RATE_LIMIT] WS flood ceiling hit user={} session={} violations={}",
                    userId, session.getId(), violations);
            if (violations > MAX_CONSECUTIVE_FLOOD_VIOLATIONS) {
                try {
                    session.close(CloseStatus.POLICY_VIOLATION.withReason("Rate limit exceeded"));
                } catch (IOException ignored) {
                    // ignore close errors
                }
            }
            return;
        }
        AtomicInteger violationCounter = sessionFloodViolations.get(session.getId());
        if (violationCounter != null) {
            violationCounter.set(0);
        }

        try {
            JsonNode root = objectMapper.readTree(message.getPayload());
            String type = textOrNull(root, "type");
            if (type == null) {
                sessionRegistry.sendToSession(session, ErrorEvent.of("MISSING_TYPE", "Event 'type' is required", null));
                return;
            }
            clientMsgId = uuidOrNull(root, "clientMsgId");

            if (!checkCategoryRateLimit(session, userId, type, clientMsgId)) {
                return;
            }

            switch (type) {
                case "ping" -> sessionRegistry.sendToSession(session, PongEvent.now());
                // Messaging & presence
                case "msg.send" -> messagingHandler.handleSend(session, userId, root, clientMsgId);
                case "msg.edit" -> messagingHandler.handleEdit(userId, root);
                case "msg.delete" -> messagingHandler.handleDelete(userId, root);
                case "reaction.toggle" -> messagingHandler.handleReactionToggle(userId, root);
                case "read.ack" -> messagingHandler.handleReadAck(userId, root);
                case "typing.start" -> messagingHandler.handleTyping(userId, root);
                // 1-on-1 DM WebRTC voice/video/screen/remote-control signaling
                case "call.invite" -> callHandler.handleInvite(session, userId, root);
                case "call.accept" -> callHandler.handleAccept(session, userId, root);
                case "call.reject" -> callHandler.handleTerminate(userId, root, "REJECTED");
                case "call.cancel" -> callHandler.handleTerminate(userId, root, "CANCELLED");
                case "call.end" -> callHandler.handleTerminate(userId, root, "ENDED");
                case "call.offer" -> callHandler.handleRelay(session, userId, root, "offer");
                case "call.answer" -> callHandler.handleRelay(session, userId, root, "answer");
                case "call.ice" -> callHandler.handleRelay(session, userId, root, "ice");
                case "call.media" -> callHandler.handleMedia(userId, root);
                case "call.control.request" -> callHandler.handleControl(userId, root, "request");
                case "call.control.grant" -> callHandler.handleControl(userId, root, "grant");
                case "call.control.revoke" -> callHandler.handleControl(userId, root, "revoke");
                case "call.debug" -> callHandler.handleDebug(userId, root);
                case "call.escalate" -> groupCallHandler.handleEscalate(userId, root);
                // Multi-user channel/group WebRTC Adaptive Mesh signaling
                case "room.join" -> groupCallHandler.handleJoin(session, userId, root);
                case "room.leave" -> groupCallHandler.handleLeave(userId, root);
                case "room.offer" -> groupCallHandler.handleRelay(session, userId, root, "offer");
                case "room.answer" -> groupCallHandler.handleRelay(session, userId, root, "answer");
                case "room.ice" -> groupCallHandler.handleRelay(session, userId, root, "ice");
                case "room.media" -> groupCallHandler.handleMedia(userId, root);
                case "room.invite" -> groupCallHandler.handleInvite(userId, root);
                // 1-on-1 DM Direct P2P file transfer signaling
                case "p2p.offer" -> p2pHandler.handleOffer(session, userId, root);
                case "p2p.accept" -> p2pHandler.handleAccept(session, userId, root);
                case "p2p.reject" -> p2pHandler.handleTerminate(userId, root, "REJECTED");
                case "p2p.cancel" -> p2pHandler.handleTerminate(userId, root, "CANCELLED");
                case "p2p.complete" -> p2pHandler.handleTerminate(userId, root, "COMPLETED");
                case "p2p.sdp.offer" -> p2pHandler.handleRelay(session, userId, root, "offer");
                case "p2p.sdp.answer" -> p2pHandler.handleRelay(session, userId, root, "answer");
                case "p2p.ice" -> p2pHandler.handleRelay(session, userId, root, "ice");
                default -> sessionRegistry.sendToSession(
                        session, ErrorEvent.of("UNKNOWN_EVENT", "Unsupported event type: " + type, clientMsgId));
            }
        } catch (ApiException ex) {
            sessionRegistry.sendToSession(session, ErrorEvent.of(ex.getCode(), ex.getMessage(), clientMsgId));
        } catch (Exception ex) {
            log.debug("Invalid WS payload from user {}: {}", userId, ex.getMessage());
            sessionRegistry.sendToSession(session, ErrorEvent.of("INVALID_PAYLOAD", "Malformed JSON frame", clientMsgId));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        sessionFloodViolations.remove(session.getId());
        rateLimiter.remove("ws:session", session.getId());

        UUID userId = getUserId(session);
        if (userId == null) {
            return;
        }
        log.info("[WS] CLOSED user={} session={} status={}", userId, session.getId(), status);
        p2pHandler.onSessionClosed(userId, session.getId());
        groupCallHandler.onSessionClosed(userId, session.getId());

        boolean wentOffline = sessionRegistry.unregister(userId, session);
        if (wentOffline) {
            callHandler.onUserDisconnected(userId);
            sessionRegistry.scheduleOffline(userId, () -> {
                Set<UUID> peers = membershipService.getPeerUserIds(userId);
                sessionRegistry.sendToUsers(peers, PresenceUpdateEvent.offline(userId));
            });
        }
    }

    private boolean checkCategoryRateLimit(
            WebSocketSession session,
            UUID userId,
            String type,
            UUID clientMsgId
    ) {
        String userKey = userId.toString();
        switch (type) {
            case "msg.send", "msg.edit", "msg.delete", "reaction.toggle" -> {
                RateLimitResult res = rateLimiter.tryConsume("ws:chat", userKey, WS_CHAT_RULE);
                if (!res.allowed()) {
                    log.warn("[RATE_LIMIT] WS blocked category=chat type={} user={} retryAfter={}s",
                            type, userId, res.retryAfterSeconds());
                    sessionRegistry.sendToSession(
                            session,
                            ErrorEvent.of(
                                    "RATE_LIMITED",
                                    "You are sending messages too fast. Please slow down.",
                                    clientMsgId
                            )
                    );
                    return false;
                }
            }
            case "call.invite", "call.escalate", "room.invite", "p2p.offer" -> {
                RateLimitResult res = rateLimiter.tryConsume("ws:invite", userKey, WS_INVITE_RULE);
                if (!res.allowed()) {
                    log.warn("[RATE_LIMIT] WS blocked category=invite type={} user={} retryAfter={}s",
                            type, userId, res.retryAfterSeconds());
                    sessionRegistry.sendToSession(
                            session,
                            ErrorEvent.of(
                                    "RATE_LIMITED",
                                    "Too many call or file requests. Please wait a moment.",
                                    clientMsgId
                            )
                    );
                    return false;
                }
            }
            case "typing.start" -> {
                RateLimitResult res = rateLimiter.tryConsume("ws:typing", userKey, WS_TYPING_RULE);
                if (!res.allowed()) {
                    return false; // Silently drop excessive typing frames
                }
            }
            default -> {
                // Signaling (ICE/SDP/media/control), ping, and read.ack are governed only by the global session ceiling
            }
        }
        return true;
    }

    private static UUID getUserId(WebSocketSession session) {
        return (UUID) session.getAttributes().get(TicketHandshakeInterceptor.ATTR_USER_ID);
    }
}
