package com.openconnect.backend.realtime.handler;

import static com.openconnect.backend.realtime.handler.WsJsonSupport.requireUuid;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.resolveMdnsIceCandidate;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.textOrNull;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.dto.ChannelSummaryResponse;
import com.openconnect.backend.channel.dto.CreateChannelRequest;
import com.openconnect.backend.channel.repository.ChannelRepository;
import com.openconnect.backend.channel.service.ChannelMembershipService;
import com.openconnect.backend.channel.service.ChannelService;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.realtime.TicketHandshakeInterceptor;
import com.openconnect.backend.realtime.protocol.CallEvents.CallPeerInfo;
import com.openconnect.backend.realtime.protocol.ChatEvents.ErrorEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.CallEscalatedEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomActiveEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomAnswerEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomIceEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomInviteEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomMediaEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomOfferEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomParticipantJoinedEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomParticipantLeftEvent;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomStateEvent;
import com.openconnect.backend.realtime.registry.InMemoryCallRegistry;
import com.openconnect.backend.realtime.registry.InMemoryCallRegistry.ActiveCall;
import com.openconnect.backend.realtime.registry.InMemoryGroupCallRegistry;
import com.openconnect.backend.realtime.registry.InMemoryGroupCallRegistry.GroupCallRoom;
import com.openconnect.backend.realtime.registry.InMemoryGroupCallRegistry.JoinOutcome;
import com.openconnect.backend.realtime.registry.InMemoryGroupCallRegistry.LeaveOutcome;
import com.openconnect.backend.realtime.registry.InMemorySessionRegistry;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.JsonNode;

@Component
@RequiredArgsConstructor
public class GroupCallWsHandler {

    private static final Logger log = LoggerFactory.getLogger(GroupCallWsHandler.class);

    private final InMemorySessionRegistry sessionRegistry;
    private final InMemoryGroupCallRegistry groupCallRegistry;
    private final InMemoryCallRegistry callRegistry;
    private final ChannelMembershipService membershipService;
    private final ChannelService channelService;
    private final ChannelRepository channelRepository;
    private final UserRepository userRepository;

    public void handleJoin(WebSocketSession session, UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        membershipService.requireMember(channelId, userId);

        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() == ChannelType.DM) {
            throw ApiException.badRequest("USE_DM_CALL", "Use 1-on-1 DM calling for Direct Messages");
        }

        User user = userRepository.findById(userId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "User not found"));

        String rawMediaType = textOrNull(root, "mediaType");
        String mediaType = "VIDEO".equalsIgnoreCase(rawMediaType) ? "VIDEO" : "AUDIO";
        boolean muted = root.has("muted") && root.get("muted").asBoolean(false);
        boolean videoEnabled = root.has("videoEnabled")
                ? root.get("videoEnabled").asBoolean(false)
                : "VIDEO".equals(mediaType);

        JoinOutcome outcome = groupCallRegistry.joinRoom(
                channelId,
                mediaType,
                userId,
                user.getUsername(),
                user.getDisplayName(),
                session.getId(),
                muted,
                videoEnabled
        );

        if (outcome.roomFull()) {
            log.info("[GROUP_CALL] JOIN rejected (ROOM_FULL) channel={} user={}", channelId, userId);
            sessionRegistry.sendToSession(
                    session,
                    ErrorEvent.of(
                            "ROOM_FULL",
                            "This call has reached the maximum of " + InMemoryGroupCallRegistry.MAX_PARTICIPANTS + " participants.",
                            null
                    )
            );
            return;
        }

        GroupCallRoom room = outcome.room();
        String channelName = channel.getName() != null ? channel.getName() : "Group call";
        log.info("[GROUP_CALL] JOIN room={} channel={} user={}({}) count={}",
                room.getRoomId(), channelId, user.getUsername(), userId, outcome.allParticipants().size());

        // Send full snapshot to the joiner's active session
        sessionRegistry.sendToSession(
                session,
                RoomStateEvent.of(room.getRoomId(), channelId, channelName, room.getMediaType(), outcome.allParticipants())
        );

        // Notify other participants in the room
        Set<UUID> others = room.participantUserIds().stream()
                .filter(id -> !id.equals(userId))
                .collect(Collectors.toSet());
        if (!others.isEmpty()) {
            sessionRegistry.sendToUsers(
                    others,
                    RoomParticipantJoinedEvent.of(room.getRoomId(), channelId, outcome.participant().toInfo())
            );
        }

        // Broadcast active room count to all channel members (for sidebar & header badges)
        broadcastRoomActive(channelId, room.getRoomId(), outcome.allParticipants().size(), room.getMediaType());
    }

    public void handleLeave(UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        Optional<LeaveOutcome> left = groupCallRegistry.leaveRoom(channelId, userId);
        left.ifPresent(outcome -> notifyParticipantLeft(userId, outcome));
    }

    public void handleRelay(WebSocketSession session, UUID fromUserId, JsonNode root, String kind) {
        UUID channelId = requireUuid(root, "channelId");
        UUID targetUserId = requireUuid(root, "targetUserId");

        GroupCallRoom room = groupCallRegistry.getRoom(channelId).orElse(null);
        if (room == null || !room.contains(fromUserId) || !room.contains(targetUserId)) {
            return;
        }

        Object event = switch (kind) {
            case "offer" -> RoomOfferEvent.of(room.getRoomId(), channelId, fromUserId, root.get("sdp"));
            case "answer" -> RoomAnswerEvent.of(room.getRoomId(), channelId, fromUserId, root.get("sdp"));
            case "ice" -> {
                String senderIp = (String) session.getAttributes().get(TicketHandshakeInterceptor.ATTR_CLIENT_IP);
                JsonNode resolved = resolveMdnsIceCandidate(root.get("candidate"), senderIp);
                yield RoomIceEvent.of(room.getRoomId(), channelId, fromUserId, resolved);
            }
            default -> null;
        };

        if (event != null) {
            sessionRegistry.sendToUser(targetUserId, event);
        }
    }

    public void handleMedia(UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        boolean muted = root.has("muted") && root.get("muted").asBoolean(false);
        boolean videoEnabled = root.has("videoEnabled") && root.get("videoEnabled").asBoolean(false);
        boolean screenSharing = root.has("screenSharing") && root.get("screenSharing").asBoolean(false);

        Optional<GroupCallRoom> updated = groupCallRegistry.updateMedia(
                channelId, userId, muted, videoEnabled, screenSharing);
        if (updated.isEmpty()) {
            return;
        }

        GroupCallRoom room = updated.get();
        Set<UUID> others = room.participantUserIds().stream()
                .filter(id -> !id.equals(userId))
                .collect(Collectors.toSet());
        if (!others.isEmpty()) {
            sessionRegistry.sendToUsers(
                    others,
                    RoomMediaEvent.of(room.getRoomId(), channelId, userId, muted, videoEnabled, screenSharing)
            );
        }
    }

    public void handleInvite(UUID inviterId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        UUID targetUserId = requireUuid(root, "targetUserId");
        if (inviterId.equals(targetUserId)) {
            return;
        }

        membershipService.requireMember(channelId, inviterId);
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() == ChannelType.DM) {
            throw ApiException.badRequest("USE_ESCALATE", "Use call.escalate to add someone to a 1-on-1 DM call");
        }

        GroupCallRoom room = groupCallRegistry.getRoom(channelId)
                .orElseThrow(() -> ApiException.badRequest("NO_ACTIVE_ROOM", "No active call in this channel"));
        if (!room.contains(inviterId)) {
            throw ApiException.forbidden("NOT_IN_ROOM", "You must be in the call to invite others");
        }
        if (room.size() >= InMemoryGroupCallRegistry.MAX_PARTICIPANTS) {
            throw ApiException.badRequest("ROOM_FULL", "Call has reached maximum capacity");
        }

        // Add the invited user to the channel if they are not already a member (best-effort for GROUP/PUBLIC/PRIVATE)
        if (!membershipService.getMemberUserIds(channelId).contains(targetUserId)) {
            membershipService.addMembers(inviterId, channelId, List.of(targetUserId));
        }

        User inviter = userRepository.findById(inviterId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Inviter not found"));
        CallPeerInfo inviterInfo = new CallPeerInfo(inviter.getId(), inviter.getUsername(), inviter.getDisplayName());

        log.info("[GROUP_CALL] INVITE room={} channel={} inviter={} -> target={}",
                room.getRoomId(), channelId, inviterId, targetUserId);
        sessionRegistry.sendToUser(
                targetUserId,
                RoomInviteEvent.of(
                        room.getRoomId(),
                        channelId,
                        channel.getName() != null ? channel.getName() : "Group call",
                        inviterInfo,
                        room.getMediaType()
                )
        );
    }

    /**
     * Teams-style 1-on-1 DM call escalation:
     * Creates a new GROUP channel with [caller, callee, inviteUserId],
     * terminates the 1-on-1 DM call, spins up a GroupCallRoom on the new channel,
     * notifies both active peers with call.escalated, and rings the newly invited user.
     */
    public void handleEscalate(UUID requesterId, JsonNode root) {
        UUID callId = requireUuid(root, "callId");
        UUID inviteUserId = requireUuid(root, "inviteUserId");
        String rawMediaType = textOrNull(root, "mediaType");
        String mediaType = "VIDEO".equalsIgnoreCase(rawMediaType) ? "VIDEO" : "AUDIO";

        ActiveCall call = callRegistry.getCall(callId)
                .orElseThrow(() -> ApiException.notFound("CALL_NOT_FOUND", "Active 1-on-1 call not found"));
        if (!call.involves(requesterId)) {
            throw ApiException.forbidden("NOT_IN_CALL", "You are not a participant in this call");
        }
        if (call.involves(inviteUserId)) {
            throw ApiException.badRequest("ALREADY_IN_CALL", "User is already in this call");
        }

        UUID peerId = call.otherParty(requesterId);
        User requester = userRepository.findById(requesterId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Requester not found"));
        User peer = userRepository.findById(peerId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Peer not found"));
        User invited = userRepository.findById(inviteUserId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Invited user not found"));

        String groupName = buildEscalatedGroupName(requester.getDisplayName(), peer.getDisplayName(), invited.getDisplayName());
        ChannelSummaryResponse newChannel = channelService.createChannel(
                requesterId,
                new CreateChannelRequest(
                        ChannelType.GROUP,
                        groupName,
                        "Group call started from direct message",
                        List.of(peerId, inviteUserId)
                )
        );

        // End the 1-on-1 DM call cleanly
        callRegistry.endCall(callId, requesterId);

        // Pre-create the GroupCallRoom on the new GROUP channel
        GroupCallRoom room = groupCallRegistry.ensureRoom(newChannel.id(), mediaType);

        CallPeerInfo invitedInfo = new CallPeerInfo(invited.getId(), invited.getUsername(), invited.getDisplayName());
        CallPeerInfo inviterInfo = new CallPeerInfo(requester.getId(), requester.getUsername(), requester.getDisplayName());

        log.info("[GROUP_CALL] ESCALATE oldCall={} -> newGroupChannel={} room={} peers=[{}, {}] invited={}",
                callId, newChannel.id(), room.getRoomId(), requesterId, peerId, inviteUserId);

        CallEscalatedEvent escalated = CallEscalatedEvent.of(
                callId, newChannel.id(), groupName, room.getRoomId(), mediaType, invitedInfo);
        sessionRegistry.sendToUser(requesterId, escalated);
        sessionRegistry.sendToUser(peerId, escalated);

        sessionRegistry.sendToUser(
                inviteUserId,
                RoomInviteEvent.of(room.getRoomId(), newChannel.id(), groupName, inviterInfo, mediaType)
        );
    }

    public void onSessionClosed(UUID userId, String sessionId) {
        List<LeaveOutcome> outcomes = groupCallRegistry.removeSession(userId, sessionId);
        for (LeaveOutcome outcome : outcomes) {
            notifyParticipantLeft(userId, outcome);
        }
    }

    private void notifyParticipantLeft(UUID userId, LeaveOutcome outcome) {
        log.info("[GROUP_CALL] LEFT room={} channel={} user={} remaining={}",
                outcome.roomId(), outcome.channelId(), userId, outcome.remainingCount());
        if (!outcome.remainingUserIds().isEmpty()) {
            sessionRegistry.sendToUsers(
                    outcome.remainingUserIds(),
                    RoomParticipantLeftEvent.of(outcome.roomId(), outcome.channelId(), userId)
            );
        }
        broadcastRoomActive(outcome.channelId(), outcome.roomId(), outcome.remainingCount(), outcome.mediaType());
    }

    private void broadcastRoomActive(UUID channelId, UUID roomId, int count, String mediaType) {
        List<UUID> channelMembers = membershipService.getMemberUserIds(channelId);
        sessionRegistry.sendToUsers(
                channelMembers,
                RoomActiveEvent.of(channelId, roomId, count, mediaType)
        );
    }

    private static String buildEscalatedGroupName(String a, String b, String c) {
        String raw = firstName(a) + ", " + firstName(b) + ", " + firstName(c);
        return raw.length() > 80 ? raw.substring(0, 77) + "..." : raw;
    }

    private static String firstName(String displayName) {
        if (displayName == null || displayName.isBlank()) return "User";
        String trimmed = displayName.trim();
        int space = trimmed.indexOf(' ');
        return space > 0 ? trimmed.substring(0, space) : trimmed;
    }
}
