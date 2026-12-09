package com.openconnect.backend.realtime;

import com.openconnect.backend.channel.ChannelService;
import com.openconnect.backend.config.ApiException;
import com.openconnect.backend.message.MessageDtos.MessageResponse;
import com.openconnect.backend.message.MessageDtos.ReactionUpdateResult;
import com.openconnect.backend.message.MessageService;
import com.openconnect.backend.realtime.WsProtocol.ErrorEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgAckEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgDeletedEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgNewEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgUpdatedEvent;
import com.openconnect.backend.realtime.WsProtocol.PongEvent;
import com.openconnect.backend.realtime.WsProtocol.PresenceUpdateEvent;
import com.openconnect.backend.realtime.WsProtocol.ReactionUpdatedEvent;
import com.openconnect.backend.realtime.WsProtocol.TypingEvent;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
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
public class ChatWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(ChatWebSocketHandler.class);

    private final InMemorySessionRegistry sessionRegistry;
    private final MessageService messageService;
    private final ChannelService channelService;
    private final ObjectMapper objectMapper;

    public ChatWebSocketHandler(
            InMemorySessionRegistry sessionRegistry,
            MessageService messageService,
            ChannelService channelService,
            ObjectMapper objectMapper
    ) {
        this.sessionRegistry = sessionRegistry;
        this.messageService = messageService;
        this.channelService = channelService;
        this.objectMapper = objectMapper;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        UUID userId = getUserId(session);
        boolean becameOnline = sessionRegistry.register(userId, session);
        if (becameOnline) {
            Set<UUID> peers = channelService.getPeerUserIds(userId);
            sessionRegistry.sendToUsers(peers, PresenceUpdateEvent.online(userId));
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        UUID userId = getUserId(session);
        UUID clientMsgId = null;
        try {
            JsonNode root = objectMapper.readTree(message.getPayload());
            String type = textOrNull(root, "type");
            if (type == null) {
                sessionRegistry.sendToSession(session, ErrorEvent.of("MISSING_TYPE", "Event 'type' is required", null));
                return;
            }
            clientMsgId = uuidOrNull(root, "clientMsgId");

            switch (type) {
                case "ping" -> sessionRegistry.sendToSession(session, PongEvent.now());
                case "msg.send" -> handleMsgSend(session, userId, root, clientMsgId);
                case "msg.edit" -> handleMsgEdit(userId, root);
                case "msg.delete" -> handleMsgDelete(userId, root);
                case "reaction.toggle" -> handleReactionToggle(userId, root);
                case "read.ack" -> handleReadAck(userId, root);
                case "typing.start" -> handleTyping(userId, root);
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
        UUID userId = getUserId(session);
        if (userId == null) {
            return;
        }
        boolean wentOffline = sessionRegistry.unregister(userId, session);
        if (wentOffline) {
            Set<UUID> peers = channelService.getPeerUserIds(userId);
            sessionRegistry.sendToUsers(peers, PresenceUpdateEvent.offline(userId));
        }
    }

    private void handleMsgSend(WebSocketSession session, UUID userId, JsonNode root, UUID clientMsgId) {
        UUID channelId = requireUuid(root, "channelId");
        UUID threadRootId = uuidOrNull(root, "threadRootId");
        String body = textOrNull(root, "body");
        List<UUID> attachmentIds = uuidListOrEmpty(root, "attachmentIds");

        MessageResponse saved = messageService.sendMessage(userId, channelId, clientMsgId, threadRootId, body, attachmentIds);
        sessionRegistry.sendToSession(session, MsgAckEvent.of(saved));

        List<UUID> members = channelService.getMemberUserIds(channelId);
        sessionRegistry.sendToUsers(members, MsgNewEvent.of(saved));
    }

    private void handleMsgEdit(UUID userId, JsonNode root) {
        UUID messageId = requireUuid(root, "messageId");
        String body = textOrNull(root, "body");

        MessageResponse updated = messageService.editMessage(userId, messageId, body);
        List<UUID> members = channelService.getMemberUserIds(updated.channelId());
        sessionRegistry.sendToUsers(members, MsgUpdatedEvent.of(updated));
    }

    private void handleMsgDelete(UUID userId, JsonNode root) {
        UUID messageId = requireUuid(root, "messageId");

        MessageResponse deleted = messageService.deleteMessage(userId, messageId);
        List<UUID> members = channelService.getMemberUserIds(deleted.channelId());
        sessionRegistry.sendToUsers(members, MsgDeletedEvent.of(deleted.id(), deleted.channelId()));
    }

    private void handleReactionToggle(UUID userId, JsonNode root) {
        UUID messageId = requireUuid(root, "messageId");
        String emoji = textOrNull(root, "emoji");

        ReactionUpdateResult result = messageService.toggleReaction(userId, messageId, emoji);
        List<UUID> members = channelService.getMemberUserIds(result.channelId());
        sessionRegistry.sendToUsers(
                members,
                ReactionUpdatedEvent.of(result.messageId(), result.channelId(), result.reactions())
        );
    }

    private void handleReadAck(UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        UUID lastReadMessageId = requireUuid(root, "lastReadMessageId");
        channelService.markRead(userId, channelId, lastReadMessageId);
    }

    private void handleTyping(UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        channelService.requireMember(channelId, userId);
        if (!sessionRegistry.allowTyping(channelId, userId)) {
            return;
        }
        List<UUID> recipients = channelService.getMemberUserIds(channelId).stream()
                .filter(id -> !id.equals(userId))
                .toList();
        sessionRegistry.sendToUsers(recipients, TypingEvent.of(channelId, userId, Instant.now().plusSeconds(4)));
    }

    private static UUID getUserId(WebSocketSession session) {
        return (UUID) session.getAttributes().get(TicketHandshakeInterceptor.ATTR_USER_ID);
    }

    private static String textOrNull(JsonNode root, String field) {
        JsonNode node = root.get(field);
        return (node == null || node.isNull()) ? null : node.asString();
    }

    private static UUID uuidOrNull(JsonNode root, String field) {
        String raw = textOrNull(root, field);
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException ex) {
            throw ApiException.badRequest("INVALID_UUID", "Invalid UUID for field '" + field + "'");
        }
    }

    private static UUID requireUuid(JsonNode root, String field) {
        UUID value = uuidOrNull(root, field);
        if (value == null) {
            throw ApiException.badRequest("MISSING_FIELD", "Field '" + field + "' is required");
        }
        return value;
    }

    private static List<UUID> uuidListOrEmpty(JsonNode root, String field) {
        JsonNode node = root.get(field);
        if (node == null || node.isNull()) {
            return List.of();
        }
        if (!node.isArray()) {
            throw ApiException.badRequest("INVALID_FIELD", "Field '" + field + "' must be an array of UUIDs");
        }
        java.util.ArrayList<UUID> result = new java.util.ArrayList<>();
        for (JsonNode item : node) {
            if (!item.isNull()) {
                try {
                    result.add(UUID.fromString(item.asString()));
                } catch (IllegalArgumentException ex) {
                    throw ApiException.badRequest("INVALID_UUID", "Invalid UUID in '" + field + "'");
                }
            }
        }
        return result;
    }
}
