package com.openconnect.backend.realtime;

import com.openconnect.backend.message.MessageDtos.MessageResponse;
import java.time.Instant;
import java.util.UUID;

public final class WsProtocol {

    private WsProtocol() {}

    public record MsgAckEvent(
            String type,
            UUID clientMsgId,
            UUID messageId,
            UUID channelId,
            Instant createdAt
    ) {
        public static MsgAckEvent of(MessageResponse msg) {
            return new MsgAckEvent("msg.ack", msg.clientMsgId(), msg.id(), msg.channelId(), msg.createdAt());
        }
    }

    public record MsgNewEvent(
            String type,
            MessageResponse message
    ) {
        public static MsgNewEvent of(MessageResponse msg) {
            return new MsgNewEvent("msg.new", msg);
        }
    }

    public record MsgUpdatedEvent(
            String type,
            UUID messageId,
            UUID channelId,
            String body,
            Instant editedAt
    ) {
        public static MsgUpdatedEvent of(MessageResponse msg) {
            return new MsgUpdatedEvent("msg.updated", msg.id(), msg.channelId(), msg.body(), msg.editedAt());
        }
    }

    public record MsgDeletedEvent(
            String type,
            UUID messageId,
            UUID channelId
    ) {
        public static MsgDeletedEvent of(UUID messageId, UUID channelId) {
            return new MsgDeletedEvent("msg.deleted", messageId, channelId);
        }
    }

    public record TypingEvent(
            String type,
            UUID channelId,
            UUID userId,
            Instant expiresAt
    ) {
        public static TypingEvent of(UUID channelId, UUID userId, Instant expiresAt) {
            return new TypingEvent("typing", channelId, userId, expiresAt);
        }
    }

    public record PresenceUpdateEvent(
            String type,
            UUID userId,
            String status,
            Instant lastSeenAt
    ) {
        public static PresenceUpdateEvent online(UUID userId) {
            return new PresenceUpdateEvent("presence.update", userId, "ONLINE", null);
        }

        public static PresenceUpdateEvent offline(UUID userId) {
            return new PresenceUpdateEvent("presence.update", userId, "OFFLINE", Instant.now());
        }
    }

    public record ErrorEvent(
            String type,
            String code,
            String message,
            UUID refClientMsgId
    ) {
        public static ErrorEvent of(String code, String message, UUID refClientMsgId) {
            return new ErrorEvent("error", code, message, refClientMsgId);
        }
    }

    public record PongEvent(String type, Instant serverTime) {
        public static PongEvent now() {
            return new PongEvent("pong", Instant.now());
        }
    }
}
