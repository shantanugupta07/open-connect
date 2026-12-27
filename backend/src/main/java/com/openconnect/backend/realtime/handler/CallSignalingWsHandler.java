package com.openconnect.backend.realtime.handler;

import static com.openconnect.backend.realtime.handler.WsJsonSupport.requireUuid;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.resolveMdnsIceCandidate;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.summarizeIce;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.textOrNull;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.repository.ChannelRepository;
import com.openconnect.backend.channel.service.ChannelMembershipService;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.push.service.PushNotificationService;
import com.openconnect.backend.realtime.TicketHandshakeInterceptor;
import com.openconnect.backend.realtime.protocol.CallEvents.CallAcceptedEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallAnswerEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallControlGrantEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallControlRequestEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallControlRevokeEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallEndedEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallHandledEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallIceEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallIncomingEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallMediaEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallOfferEvent;
import com.openconnect.backend.realtime.protocol.CallEvents.CallPeerInfo;
import com.openconnect.backend.realtime.protocol.CallEvents.CallRingingEvent;
import com.openconnect.backend.realtime.registry.InMemoryCallRegistry;
import com.openconnect.backend.realtime.registry.InMemoryCallRegistry.ActiveCall;
import com.openconnect.backend.realtime.registry.InMemorySessionRegistry;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.JsonNode;

@Component
@RequiredArgsConstructor
public class CallSignalingWsHandler {

    private static final Logger log = LoggerFactory.getLogger(CallSignalingWsHandler.class);

    private final InMemorySessionRegistry sessionRegistry;
    private final InMemoryCallRegistry callRegistry;
    private final ChannelMembershipService membershipService;
    private final ChannelRepository channelRepository;
    private final UserRepository userRepository;
    private final PushNotificationService pushNotificationService;

    public void handleInvite(WebSocketSession session, UUID callerId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        membershipService.requireMember(channelId, callerId);

        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() != ChannelType.DM) {
            throw ApiException.badRequest("DM_ONLY", "Voice calls are currently supported in Direct Messages only");
        }

        UUID calleeId = membershipService.getMemberUserIds(channelId).stream()
                .filter(id -> !id.equals(callerId))
                .findFirst()
                .orElseThrow(() -> ApiException.badRequest("NO_PEER", "No recipient found in DM"));

        if (!sessionRegistry.isOnline(calleeId)) {
            log.info("[CALL] INVITE rejected (OFFLINE): caller={} callee={} channel={}", callerId, calleeId, channelId);
            sessionRegistry.sendToSession(session, CallEndedEvent.of(UUID.randomUUID(), channelId, "OFFLINE"));
            return;
        }

        Optional<ActiveCall> created = callRegistry.startCall(channelId, callerId, calleeId);
        if (created.isEmpty()) {
            log.info("[CALL] INVITE rejected (BUSY): caller={} callee={} channel={}", callerId, calleeId, channelId);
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

        log.info("[CALL] INVITE callId={} type={} caller={}({}) -> callee={}({})",
                call.getCallId(), mediaType, caller.getUsername(), callerId, callee.getUsername(), calleeId);

        CallPeerInfo callerInfo = new CallPeerInfo(caller.getId(), caller.getUsername(), caller.getDisplayName());
        CallPeerInfo calleeInfo = new CallPeerInfo(callee.getId(), callee.getUsername(), callee.getDisplayName());

        sessionRegistry.sendToSession(session, CallRingingEvent.of(call.getCallId(), channelId, calleeInfo, mediaType));
        sessionRegistry.sendToUser(calleeId, CallIncomingEvent.of(call.getCallId(), channelId, callerInfo, mediaType));
        pushNotificationService.notifyIncomingCall(calleeId, caller.getDisplayName(), channelId, mediaType);
    }

    public void handleAccept(WebSocketSession session, UUID calleeId, JsonNode root) {
        UUID callId = requireUuid(root, "callId");
        Optional<ActiveCall> accepted = callRegistry.acceptCall(callId, calleeId);
        if (accepted.isEmpty()) {
            log.warn("[CALL] ACCEPT expired/invalid: callId={} callee={}", callId, calleeId);
            sessionRegistry.sendToSession(session, CallEndedEvent.of(callId, null, "EXPIRED"));
            return;
        }
        ActiveCall call = accepted.get();
        log.info("[CALL] ACCEPT callId={} callee={} -> notifying caller={}", callId, calleeId, call.getCallerId());
        sessionRegistry.sendToUser(call.getCallerId(), CallAcceptedEvent.of(call.getCallId(), call.getChannelId()));
        sessionRegistry.sendToUserExceptSession(calleeId, session.getId(), CallHandledEvent.of(call.getCallId()));
    }

    public void handleTerminate(UUID userId, JsonNode root, String reason) {
        UUID callId = requireUuid(root, "callId");
        callRegistry.endCall(callId, userId).ifPresentOrElse(call -> {
            UUID other = call.otherParty(userId);
            log.info("[CALL] END callId={} reason={} by={} other={}", callId, reason, userId, other);
            CallEndedEvent event = CallEndedEvent.of(call.getCallId(), call.getChannelId(), reason);
            sessionRegistry.sendToUser(other, event);
            sessionRegistry.sendToUser(userId, event);
        }, () -> log.debug("[CALL] END ignored (not active): callId={} reason={} by={}", callId, reason, userId));
    }

    public void handleRelay(WebSocketSession session, UUID senderId, JsonNode root, String kind) {
        UUID callId = requireUuid(root, "callId");
        ActiveCall call = callRegistry.getCall(callId).orElse(null);
        if (call == null || !call.involves(senderId)) {
            log.warn("[CALL] RELAY({}) dropped (unknown call): callId={} from={}", kind, callId, senderId);
            return;
        }
        UUID recipient = call.otherParty(senderId);
        switch (kind) {
            case "offer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    int sdpLen = sdp.path("sdp").asString("").length();
                    log.info("[CALL] OFFER callId={} from={} -> to={} sdpBytes={}", callId, senderId, recipient, sdpLen);
                    sessionRegistry.sendToUser(recipient, CallOfferEvent.of(callId, sdp));
                }
            }
            case "answer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    int sdpLen = sdp.path("sdp").asString("").length();
                    log.info("[CALL] ANSWER callId={} from={} -> to={} sdpBytes={}", callId, senderId, recipient, sdpLen);
                    sessionRegistry.sendToUser(recipient, CallAnswerEvent.of(callId, sdp));
                }
            }
            case "ice" -> {
                JsonNode candidate = root.get("candidate");
                if (candidate != null && !candidate.isNull()) {
                    String clientIp = (String) session.getAttributes().get(TicketHandshakeInterceptor.ATTR_CLIENT_IP);
                    JsonNode resolved = resolveMdnsIceCandidate(candidate, clientIp);
                    String candLine = resolved.path("candidate").asString("");
                    log.info("[CALL] ICE callId={} from={} -> to={} candidate={}", callId, senderId, recipient, summarizeIce(candLine));
                    sessionRegistry.sendToUser(recipient, CallIceEvent.of(callId, resolved));
                }
            }
            default -> {}
        }
    }

    public void handleMedia(UUID senderId, JsonNode root) {
        UUID callId = requireUuid(root, "callId");
        ActiveCall call = callRegistry.getCall(callId).orElse(null);
        if (call == null || !call.involves(senderId)) {
            return;
        }
        boolean videoEnabled = root.path("videoEnabled").asBoolean(false);
        boolean screenSharing = root.path("screenSharing").asBoolean(false);
        sessionRegistry.sendToUser(call.otherParty(senderId), CallMediaEvent.of(callId, videoEnabled, screenSharing));
    }

    public void handleControl(UUID senderId, JsonNode root, String action) {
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

    public void onUserDisconnected(UUID userId) {
        callRegistry.endActiveCallForUser(userId).ifPresent(call -> {
            UUID other = call.otherParty(userId);
            log.info("[CALL] PEER_DISCONNECTED callId={} disconnected={} other={}", call.getCallId(), userId, other);
            sessionRegistry.sendToUser(other, CallEndedEvent.of(call.getCallId(), call.getChannelId(), "PEER_DISCONNECTED"));
        });
    }

    public void handleDebug(UUID senderId, JsonNode root) {
        String callId = textOrNull(root, "callId");
        String event = textOrNull(root, "event");
        String detail = textOrNull(root, "detail");
        log.info("[CALL-CLIENT] user={} callId={} event={} detail={}", senderId, callId, event, detail);
    }
}
