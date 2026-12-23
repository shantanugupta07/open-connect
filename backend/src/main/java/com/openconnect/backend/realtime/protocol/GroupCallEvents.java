package com.openconnect.backend.realtime.protocol;

import com.openconnect.backend.realtime.protocol.CallEvents.CallPeerInfo;
import java.util.List;
import java.util.UUID;

/**
 * WebSocket event payloads for multi-user channel/group calls (Adaptive WebRTC Mesh)
 * and 1-on-1 DM call escalation into a new Group chat.
 */
public final class GroupCallEvents {

    private GroupCallEvents() {}

    public record RoomParticipantInfo(
            UUID userId,
            String username,
            String displayName,
            boolean muted,
            boolean videoEnabled,
            boolean screenSharing
    ) {}

    public record ActiveRoomSummary(
            UUID channelId,
            UUID roomId,
            int participantCount,
            String mediaType
    ) {}

    public record RoomStateEvent(
            String type,
            UUID roomId,
            UUID channelId,
            String channelName,
            String mediaType,
            List<RoomParticipantInfo> participants
    ) {
        public static RoomStateEvent of(
                UUID roomId,
                UUID channelId,
                String channelName,
                String mediaType,
                List<RoomParticipantInfo> participants
        ) {
            return new RoomStateEvent("room.state", roomId, channelId, channelName, mediaType, participants);
        }
    }

    public record RoomParticipantJoinedEvent(
            String type,
            UUID roomId,
            UUID channelId,
            RoomParticipantInfo participant
    ) {
        public static RoomParticipantJoinedEvent of(UUID roomId, UUID channelId, RoomParticipantInfo participant) {
            return new RoomParticipantJoinedEvent("room.participant.joined", roomId, channelId, participant);
        }
    }

    public record RoomParticipantLeftEvent(
            String type,
            UUID roomId,
            UUID channelId,
            UUID userId
    ) {
        public static RoomParticipantLeftEvent of(UUID roomId, UUID channelId, UUID userId) {
            return new RoomParticipantLeftEvent("room.participant.left", roomId, channelId, userId);
        }
    }

    public record RoomMediaEvent(
            String type,
            UUID roomId,
            UUID channelId,
            UUID userId,
            boolean muted,
            boolean videoEnabled,
            boolean screenSharing
    ) {
        public static RoomMediaEvent of(
                UUID roomId,
                UUID channelId,
                UUID userId,
                boolean muted,
                boolean videoEnabled,
                boolean screenSharing
        ) {
            return new RoomMediaEvent(
                    "room.media", roomId, channelId, userId, muted, videoEnabled, screenSharing);
        }
    }

    public record RoomActiveEvent(
            String type,
            UUID channelId,
            UUID roomId,
            int participantCount,
            String mediaType
    ) {
        public static RoomActiveEvent of(UUID channelId, UUID roomId, int participantCount, String mediaType) {
            return new RoomActiveEvent("room.active", channelId, roomId, participantCount, mediaType);
        }
    }

    public record RoomInviteEvent(
            String type,
            UUID roomId,
            UUID channelId,
            String channelName,
            CallPeerInfo inviter,
            String mediaType
    ) {
        public static RoomInviteEvent of(
                UUID roomId,
                UUID channelId,
                String channelName,
                CallPeerInfo inviter,
                String mediaType
        ) {
            return new RoomInviteEvent("room.invite", roomId, channelId, channelName, inviter, mediaType);
        }
    }

    public record RoomOfferEvent(
            String type,
            UUID roomId,
            UUID channelId,
            UUID fromUserId,
            Object sdp
    ) {
        public static RoomOfferEvent of(UUID roomId, UUID channelId, UUID fromUserId, Object sdp) {
            return new RoomOfferEvent("room.offer", roomId, channelId, fromUserId, sdp);
        }
    }

    public record RoomAnswerEvent(
            String type,
            UUID roomId,
            UUID channelId,
            UUID fromUserId,
            Object sdp
    ) {
        public static RoomAnswerEvent of(UUID roomId, UUID channelId, UUID fromUserId, Object sdp) {
            return new RoomAnswerEvent("room.answer", roomId, channelId, fromUserId, sdp);
        }
    }

    public record RoomIceEvent(
            String type,
            UUID roomId,
            UUID channelId,
            UUID fromUserId,
            Object candidate
    ) {
        public static RoomIceEvent of(UUID roomId, UUID channelId, UUID fromUserId, Object candidate) {
            return new RoomIceEvent("room.ice", roomId, channelId, fromUserId, candidate);
        }
    }

    public record CallEscalatedEvent(
            String type,
            UUID oldCallId,
            UUID newChannelId,
            String newChannelName,
            UUID roomId,
            String mediaType,
            CallPeerInfo invitedUser
    ) {
        public static CallEscalatedEvent of(
                UUID oldCallId,
                UUID newChannelId,
                String newChannelName,
                UUID roomId,
                String mediaType,
                CallPeerInfo invitedUser
        ) {
            return new CallEscalatedEvent(
                    "call.escalated", oldCallId, newChannelId, newChannelName, roomId, mediaType, invitedUser);
        }
    }
}
