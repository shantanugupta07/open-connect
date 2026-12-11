package com.openconnect.backend.realtime;

import com.openconnect.backend.auth.User;
import com.openconnect.backend.auth.UserRepository;
import com.openconnect.backend.channel.Channel;
import com.openconnect.backend.channel.ChannelRepository;
import com.openconnect.backend.channel.ChannelService;
import com.openconnect.backend.channel.ChannelType;
import com.openconnect.backend.config.ApiException;
import com.openconnect.backend.message.MessageDtos.MessageResponse;
import com.openconnect.backend.message.MessageDtos.ReactionUpdateResult;
import com.openconnect.backend.message.MessageService;
import com.openconnect.backend.realtime.InMemoryCallRegistry.ActiveCall;
import com.openconnect.backend.realtime.InMemoryP2pTransferRegistry.P2pTransfer;
import com.openconnect.backend.realtime.WsProtocol.CallAcceptedEvent;
import com.openconnect.backend.realtime.WsProtocol.CallAnswerEvent;
import com.openconnect.backend.realtime.WsProtocol.CallControlGrantEvent;
import com.openconnect.backend.realtime.WsProtocol.CallControlRequestEvent;
import com.openconnect.backend.realtime.WsProtocol.CallControlRevokeEvent;
import com.openconnect.backend.realtime.WsProtocol.CallEndedEvent;
import com.openconnect.backend.realtime.WsProtocol.CallHandledEvent;
import com.openconnect.backend.realtime.WsProtocol.CallIceEvent;
import com.openconnect.backend.realtime.WsProtocol.CallIncomingEvent;
import com.openconnect.backend.realtime.WsProtocol.CallMediaEvent;
import com.openconnect.backend.realtime.WsProtocol.CallOfferEvent;
import com.openconnect.backend.realtime.WsProtocol.CallPeerInfo;
import com.openconnect.backend.realtime.WsProtocol.CallRingingEvent;
import com.openconnect.backend.realtime.WsProtocol.ErrorEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgAckEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgDeletedEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgNewEvent;
import com.openconnect.backend.realtime.WsProtocol.MsgUpdatedEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pAcceptedEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pEndedEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pHandledEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pIceEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pIncomingEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pPendingEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pSdpAnswerEvent;
import com.openconnect.backend.realtime.WsProtocol.P2pSdpOfferEvent;
import com.openconnect.backend.realtime.WsProtocol.PongEvent;
import com.openconnect.backend.realtime.WsProtocol.PresenceUpdateEvent;
import com.openconnect.backend.realtime.WsProtocol.ReactionUpdatedEvent;
import com.openconnect.backend.realtime.WsProtocol.TypingEvent;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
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
    private final InMemoryCallRegistry callRegistry;
    private final InMemoryP2pTransferRegistry p2pRegistry;
    private final MessageService messageService;
    private final ChannelService channelService;
    private final ChannelRepository channelRepository;
    private final UserRepository userRepository;
    private final ObjectMapper objectMapper;

    public ChatWebSocketHandler(
            InMemorySessionRegistry sessionRegistry,
            InMemoryCallRegistry callRegistry,
            InMemoryP2pTransferRegistry p2pRegistry,
            MessageService messageService,
            ChannelService channelService,
            ChannelRepository channelRepository,
            UserRepository userRepository,
            ObjectMapper objectMapper
    ) {
        this.sessionRegistry = sessionRegistry;
        this.callRegistry = callRegistry;
        this.p2pRegistry = p2pRegistry;
        this.messageService = messageService;
        this.channelService = channelService;
        this.channelRepository = channelRepository;
        this.userRepository = userRepository;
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
                // 1-on-1 DM WebRTC Voice Call signaling
                case "call.invite" -> handleCallInvite(session, userId, root);
                case "call.accept" -> handleCallAccept(session, userId, root);
                case "call.reject" -> handleCallTerminate(userId, root, "REJECTED");
                case "call.cancel" -> handleCallTerminate(userId, root, "CANCELLED");
                case "call.end" -> handleCallTerminate(userId, root, "ENDED");
                case "call.offer" -> handleCallRelay(userId, root, "offer");
                case "call.answer" -> handleCallRelay(userId, root, "answer");
                case "call.ice" -> handleCallRelay(userId, root, "ice");
                case "call.media" -> handleCallMedia(userId, root);
                case "call.control.request" -> handleCallControl(userId, root, "request");
                case "call.control.grant" -> handleCallControl(userId, root, "grant");
                case "call.control.revoke" -> handleCallControl(userId, root, "revoke");
                // 1-on-1 DM Direct P2P File Transfer signaling
                case "p2p.offer" -> handleP2pOffer(session, userId, root);
                case "p2p.accept" -> handleP2pAccept(session, userId, root);
                case "p2p.reject" -> handleP2pTerminate(userId, root, "REJECTED");
                case "p2p.cancel" -> handleP2pTerminate(userId, root, "CANCELLED");
                case "p2p.complete" -> handleP2pTerminate(userId, root, "COMPLETED");
                case "p2p.sdp.offer" -> handleP2pRelay(userId, root, "offer");
                case "p2p.sdp.answer" -> handleP2pRelay(userId, root, "answer");
                case "p2p.ice" -> handleP2pRelay(userId, root, "ice");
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
        // Cancel any active P2P file transfers bound to this disconnected tab/session
        for (P2pTransfer transfer : p2pRegistry.endTransfersForSession(session.getId())) {
            UUID other = transfer.otherParty(userId);
            sessionRegistry.sendToUser(other, P2pEndedEvent.of(transfer.getTransferId(), "PEER_DISCONNECTED"));
        }

        boolean wentOffline = sessionRegistry.unregister(userId, session);
        if (wentOffline) {
            // End any active voice call immediately since WebRTC media cannot survive a page reload
            callRegistry.endActiveCallForUser(userId).ifPresent(call -> {
                UUID other = call.otherParty(userId);
                sessionRegistry.sendToUser(other, CallEndedEvent.of(call.getCallId(), call.getChannelId(), "PEER_DISCONNECTED"));
            });
            // Delay OFFLINE presence broadcast by 5s so quick page refreshes don't blink peers' UI
            sessionRegistry.scheduleOffline(userId, () -> {
                Set<UUID> peers = channelService.getPeerUserIds(userId);
                sessionRegistry.sendToUsers(peers, PresenceUpdateEvent.offline(userId));
            });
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

    private void handleCallInvite(WebSocketSession session, UUID callerId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        channelService.requireMember(channelId, callerId);

        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() != ChannelType.DM) {
            throw ApiException.badRequest("DM_ONLY", "Voice calls are currently supported in Direct Messages only");
        }

        UUID calleeId = channelService.getMemberUserIds(channelId).stream()
                .filter(id -> !id.equals(callerId))
                .findFirst()
                .orElseThrow(() -> ApiException.badRequest("NO_PEER", "No recipient found in DM"));

        if (!sessionRegistry.isOnline(calleeId)) {
            sessionRegistry.sendToSession(session, CallEndedEvent.of(UUID.randomUUID(), channelId, "OFFLINE"));
            return;
        }

        Optional<ActiveCall> created = callRegistry.startCall(channelId, callerId, calleeId);
        if (created.isEmpty()) {
            sessionRegistry.sendToSession(session, CallEndedEvent.of(UUID.randomUUID(), channelId, "BUSY"));
            return;
        }

        ActiveCall call = created.get();
        User caller = userRepository.findById(callerId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Caller not found"));
        User callee = userRepository.findById(calleeId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Callee not found"));

        String rawMediaType = textOrNull(root, "mediaType");
        String mediaType = "VIDEO".equalsIgnoreCase(rawMediaType) ? "VIDEO" : "AUDIO";

        CallPeerInfo callerInfo = new CallPeerInfo(caller.getId(), caller.getUsername(), caller.getDisplayName());
        CallPeerInfo calleeInfo = new CallPeerInfo(callee.getId(), callee.getUsername(), callee.getDisplayName());

        sessionRegistry.sendToSession(session, CallRingingEvent.of(call.getCallId(), channelId, calleeInfo, mediaType));
        sessionRegistry.sendToUser(calleeId, CallIncomingEvent.of(call.getCallId(), channelId, callerInfo, mediaType));
    }

    private void handleCallAccept(WebSocketSession session, UUID calleeId, JsonNode root) {
        UUID callId = requireUuid(root, "callId");
        Optional<ActiveCall> accepted = callRegistry.acceptCall(callId, calleeId);
        if (accepted.isEmpty()) {
            sessionRegistry.sendToSession(session, CallEndedEvent.of(callId, null, "EXPIRED"));
            return;
        }
        ActiveCall call = accepted.get();
        sessionRegistry.sendToUser(call.getCallerId(), CallAcceptedEvent.of(call.getCallId(), call.getChannelId()));
        // Silence ringing on callee's other open tabs/devices
        sessionRegistry.sendToUserExceptSession(calleeId, session.getId(), CallHandledEvent.of(call.getCallId()));
    }

    private void handleCallTerminate(UUID userId, JsonNode root, String reason) {
        UUID callId = requireUuid(root, "callId");
        callRegistry.endCall(callId, userId).ifPresent(call -> {
            UUID other = call.otherParty(userId);
            CallEndedEvent event = CallEndedEvent.of(call.getCallId(), call.getChannelId(), reason);
            sessionRegistry.sendToUser(other, event);
            sessionRegistry.sendToUser(userId, event);
        });
    }

    private void handleCallRelay(UUID senderId, JsonNode root, String kind) {
        UUID callId = requireUuid(root, "callId");
        ActiveCall call = callRegistry.getCall(callId).orElse(null);
        if (call == null || !call.involves(senderId)) {
            return;
        }
        UUID recipient = call.otherParty(senderId);
        switch (kind) {
            case "offer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    sessionRegistry.sendToUser(recipient, CallOfferEvent.of(callId, sdp));
                }
            }
            case "answer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    sessionRegistry.sendToUser(recipient, CallAnswerEvent.of(callId, sdp));
                }
            }
            case "ice" -> {
                JsonNode candidate = root.get("candidate");
                if (candidate != null && !candidate.isNull()) {
                    sessionRegistry.sendToUser(recipient, CallIceEvent.of(callId, candidate));
                }
            }
            default -> {}
        }
    }

    private void handleCallMedia(UUID senderId, JsonNode root) {
        UUID callId = requireUuid(root, "callId");
        ActiveCall call = callRegistry.getCall(callId).orElse(null);
        if (call == null || !call.involves(senderId)) {
            return;
        }
        boolean videoEnabled = root.path("videoEnabled").asBoolean(false);
        boolean screenSharing = root.path("screenSharing").asBoolean(false);
        UUID recipient = call.otherParty(senderId);
        sessionRegistry.sendToUser(recipient, CallMediaEvent.of(callId, videoEnabled, screenSharing));
    }

    private void handleCallControl(UUID senderId, JsonNode root, String action) {
        UUID callId = requireUuid(root, "callId");
        ActiveCall call = callRegistry.getCall(callId).orElse(null);
        if (call == null || !call.involves(senderId)) {
            return;
        }
        UUID recipient = call.otherParty(senderId);
        switch (action) {
            case "request" -> sessionRegistry.sendToUser(recipient, CallControlRequestEvent.of(callId));
            case "grant" -> {
                boolean granted = root.path("granted").asBoolean(false);
                sessionRegistry.sendToUser(recipient, CallControlGrantEvent.of(callId, granted));
            }
            case "revoke" -> {
                String reason = textOrNull(root, "reason");
                sessionRegistry.sendToUser(recipient, CallControlRevokeEvent.of(callId, reason != null ? reason : "REVOKED"));
            }
            default -> {}
        }
    }

    private void handleP2pOffer(WebSocketSession session, UUID senderId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        UUID transferId = uuidOrNull(root, "transferId");
        String fileName = textOrNull(root, "fileName");
        long fileSize = root.path("fileSize").asLong(0L);
        String mimeType = textOrNull(root, "mimeType");
        if (fileName == null || fileName.isBlank() || fileSize <= 0) {
            throw ApiException.badRequest("INVALID_P2P_FILE", "fileName and positive fileSize are required");
        }

        channelService.requireMember(channelId, senderId);
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() != ChannelType.DM) {
            throw ApiException.badRequest("DM_ONLY", "Direct P2P file transfer is supported in Direct Messages only");
        }

        UUID receiverId = channelService.getMemberUserIds(channelId).stream()
                .filter(id -> !id.equals(senderId))
                .findFirst()
                .orElseThrow(() -> ApiException.badRequest("NO_PEER", "No recipient found in DM"));

        UUID effectiveId = transferId != null ? transferId : UUID.randomUUID();
        if (!sessionRegistry.isOnline(receiverId)) {
            sessionRegistry.sendToSession(session, P2pEndedEvent.of(effectiveId, "OFFLINE"));
            return;
        }

        P2pTransfer transfer = p2pRegistry.createTransfer(
                effectiveId,
                channelId,
                senderId,
                receiverId,
                session.getId(),
                fileName,
                fileSize,
                mimeType != null ? mimeType : "application/octet-stream"
        );

        User sender = userRepository.findById(senderId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Sender not found"));
        User receiver = userRepository.findById(receiverId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Receiver not found"));

        CallPeerInfo senderInfo = new CallPeerInfo(sender.getId(), sender.getUsername(), sender.getDisplayName());
        CallPeerInfo receiverInfo = new CallPeerInfo(receiver.getId(), receiver.getUsername(), receiver.getDisplayName());

        sessionRegistry.sendToSession(
                session,
                P2pPendingEvent.of(transfer.getTransferId(), channelId, receiverInfo, transfer.getFileName(), transfer.getFileSize(), transfer.getMimeType())
        );
        sessionRegistry.sendToUser(
                receiverId,
                P2pIncomingEvent.of(transfer.getTransferId(), channelId, senderInfo, transfer.getFileName(), transfer.getFileSize(), transfer.getMimeType())
        );
    }

    private void handleP2pAccept(WebSocketSession session, UUID receiverId, JsonNode root) {
        UUID transferId = requireUuid(root, "transferId");
        Optional<P2pTransfer> accepted = p2pRegistry.acceptTransfer(transferId, receiverId, session.getId());
        if (accepted.isEmpty()) {
            sessionRegistry.sendToSession(session, P2pEndedEvent.of(transferId, "EXPIRED"));
            return;
        }
        P2pTransfer transfer = accepted.get();
        sessionRegistry.sendToUser(transfer.getSenderId(), P2pAcceptedEvent.of(transfer.getTransferId()));
        sessionRegistry.sendToUserExceptSession(receiverId, session.getId(), P2pHandledEvent.of(transfer.getTransferId()));
    }

    private void handleP2pTerminate(UUID userId, JsonNode root, String reason) {
        UUID transferId = requireUuid(root, "transferId");
        p2pRegistry.endTransfer(transferId, userId).ifPresent(transfer -> {
            UUID other = transfer.otherParty(userId);
            P2pEndedEvent event = P2pEndedEvent.of(transfer.getTransferId(), reason);
            sessionRegistry.sendToUser(other, event);
            if (!"COMPLETED".equals(reason)) {
                sessionRegistry.sendToUser(userId, event);
            }
        });
    }

    private void handleP2pRelay(UUID senderId, JsonNode root, String kind) {
        UUID transferId = requireUuid(root, "transferId");
        P2pTransfer transfer = p2pRegistry.getTransfer(transferId).orElse(null);
        if (transfer == null || !transfer.involves(senderId)) {
            return;
        }
        UUID recipient = transfer.otherParty(senderId);
        switch (kind) {
            case "offer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    sessionRegistry.sendToUser(recipient, P2pSdpOfferEvent.of(transferId, sdp));
                }
            }
            case "answer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    sessionRegistry.sendToUser(recipient, P2pSdpAnswerEvent.of(transferId, sdp));
                }
            }
            case "ice" -> {
                JsonNode candidate = root.get("candidate");
                if (candidate != null && !candidate.isNull()) {
                    sessionRegistry.sendToUser(recipient, P2pIceEvent.of(transferId, candidate));
                }
            }
            default -> {}
        }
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
