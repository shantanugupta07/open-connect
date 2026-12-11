package com.openconnect.backend.realtime;

import com.openconnect.backend.message.MessageDtos.MessageResponse;
import com.openconnect.backend.message.MessageDtos.ReactionSummary;
import java.time.Instant;
import java.util.List;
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

    public record ChannelSyncEvent(String type, UUID channelId, String action) {
        public static ChannelSyncEvent of(UUID channelId, String action) {
            return new ChannelSyncEvent("channel.sync", channelId, action);
        }
    }

    public record ReactionUpdatedEvent(
            String type,
            UUID messageId,
            UUID channelId,
            List<ReactionSummary> reactions
    ) {
        public static ReactionUpdatedEvent of(UUID messageId, UUID channelId, List<ReactionSummary> reactions) {
            return new ReactionUpdatedEvent("reaction.updated", messageId, channelId, reactions);
        }
    }

    public record CallPeerInfo(UUID id, String username, String displayName) {}

    public record CallRingingEvent(String type, UUID callId, UUID channelId, CallPeerInfo callee, String mediaType) {
        public static CallRingingEvent of(UUID callId, UUID channelId, CallPeerInfo callee, String mediaType) {
            return new CallRingingEvent("call.ringing", callId, channelId, callee, mediaType);
        }
    }

    public record CallIncomingEvent(String type, UUID callId, UUID channelId, CallPeerInfo caller, String mediaType) {
        public static CallIncomingEvent of(UUID callId, UUID channelId, CallPeerInfo caller, String mediaType) {
            return new CallIncomingEvent("call.incoming", callId, channelId, caller, mediaType);
        }
    }

    public record CallAcceptedEvent(String type, UUID callId, UUID channelId) {
        public static CallAcceptedEvent of(UUID callId, UUID channelId) {
            return new CallAcceptedEvent("call.accepted", callId, channelId);
        }
    }

    public record CallHandledEvent(String type, UUID callId) {
        public static CallHandledEvent of(UUID callId) {
            return new CallHandledEvent("call.handled", callId);
        }
    }

    public record CallOfferEvent(String type, UUID callId, Object sdp) {
        public static CallOfferEvent of(UUID callId, Object sdp) {
            return new CallOfferEvent("call.offer", callId, sdp);
        }
    }

    public record CallAnswerEvent(String type, UUID callId, Object sdp) {
        public static CallAnswerEvent of(UUID callId, Object sdp) {
            return new CallAnswerEvent("call.answer", callId, sdp);
        }
    }

    public record CallIceEvent(String type, UUID callId, Object candidate) {
        public static CallIceEvent of(UUID callId, Object candidate) {
            return new CallIceEvent("call.ice", callId, candidate);
        }
    }

    public record CallEndedEvent(String type, UUID callId, UUID channelId, String reason) {
        public static CallEndedEvent of(UUID callId, UUID channelId, String reason) {
            return new CallEndedEvent("call.ended", callId, channelId, reason);
        }
    }

    public record CallMediaEvent(String type, UUID callId, boolean videoEnabled, boolean screenSharing) {
        public static CallMediaEvent of(UUID callId, boolean videoEnabled, boolean screenSharing) {
            return new CallMediaEvent("call.media", callId, videoEnabled, screenSharing);
        }
    }

    public record CallControlRequestEvent(String type, UUID callId) {
        public static CallControlRequestEvent of(UUID callId) {
            return new CallControlRequestEvent("call.control.request", callId);
        }
    }

    public record CallControlGrantEvent(String type, UUID callId, boolean granted) {
        public static CallControlGrantEvent of(UUID callId, boolean granted) {
            return new CallControlGrantEvent("call.control.grant", callId, granted);
        }
    }

    public record CallControlRevokeEvent(String type, UUID callId, String reason) {
        public static CallControlRevokeEvent of(UUID callId, String reason) {
            return new CallControlRevokeEvent("call.control.revoke", callId, reason);
        }
    }

    // 1-on-1 DM Direct P2P File Transfer signaling (WebRTC DataChannel — zero server storage)
    public record P2pPendingEvent(
            String type,
            UUID transferId,
            UUID channelId,
            CallPeerInfo receiver,
            String fileName,
            long fileSize,
            String mimeType
    ) {
        public static P2pPendingEvent of(
                UUID transferId, UUID channelId, CallPeerInfo receiver, String fileName, long fileSize, String mimeType
        ) {
            return new P2pPendingEvent("p2p.pending", transferId, channelId, receiver, fileName, fileSize, mimeType);
        }
    }

    public record P2pIncomingEvent(
            String type,
            UUID transferId,
            UUID channelId,
            CallPeerInfo sender,
            String fileName,
            long fileSize,
            String mimeType
    ) {
        public static P2pIncomingEvent of(
                UUID transferId, UUID channelId, CallPeerInfo sender, String fileName, long fileSize, String mimeType
        ) {
            return new P2pIncomingEvent("p2p.incoming", transferId, channelId, sender, fileName, fileSize, mimeType);
        }
    }

    public record P2pAcceptedEvent(String type, UUID transferId) {
        public static P2pAcceptedEvent of(UUID transferId) {
            return new P2pAcceptedEvent("p2p.accepted", transferId);
        }
    }

    public record P2pHandledEvent(String type, UUID transferId) {
        public static P2pHandledEvent of(UUID transferId) {
            return new P2pHandledEvent("p2p.handled", transferId);
        }
    }

    public record P2pSdpOfferEvent(String type, UUID transferId, Object sdp) {
        public static P2pSdpOfferEvent of(UUID transferId, Object sdp) {
            return new P2pSdpOfferEvent("p2p.sdp.offer", transferId, sdp);
        }
    }

    public record P2pSdpAnswerEvent(String type, UUID transferId, Object sdp) {
        public static P2pSdpAnswerEvent of(UUID transferId, Object sdp) {
            return new P2pSdpAnswerEvent("p2p.sdp.answer", transferId, sdp);
        }
    }

    public record P2pIceEvent(String type, UUID transferId, Object candidate) {
        public static P2pIceEvent of(UUID transferId, Object candidate) {
            return new P2pIceEvent("p2p.ice", transferId, candidate);
        }
    }

    public record P2pEndedEvent(String type, UUID transferId, String reason) {
        public static P2pEndedEvent of(UUID transferId, String reason) {
            return new P2pEndedEvent("p2p.ended", transferId, reason);
        }
    }
}
