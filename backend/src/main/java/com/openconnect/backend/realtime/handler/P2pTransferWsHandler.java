package com.openconnect.backend.realtime.handler;

import static com.openconnect.backend.realtime.handler.WsJsonSupport.requireUuid;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.resolveMdnsIceCandidate;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.summarizeIce;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.textOrNull;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.uuidOrNull;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.repository.ChannelRepository;
import com.openconnect.backend.channel.service.ChannelMembershipService;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.realtime.TicketHandshakeInterceptor;
import com.openconnect.backend.realtime.protocol.CallEvents.CallPeerInfo;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pAcceptedEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pEndedEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pHandledEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pIceEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pIncomingEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pPendingEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pSdpAnswerEvent;
import com.openconnect.backend.realtime.protocol.P2pEvents.P2pSdpOfferEvent;
import com.openconnect.backend.realtime.registry.InMemoryP2pTransferRegistry;
import com.openconnect.backend.realtime.registry.InMemoryP2pTransferRegistry.P2pTransfer;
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
public class P2pTransferWsHandler {

    private static final Logger log = LoggerFactory.getLogger(P2pTransferWsHandler.class);

    private final InMemorySessionRegistry sessionRegistry;
    private final InMemoryP2pTransferRegistry p2pRegistry;
    private final ChannelMembershipService membershipService;
    private final ChannelRepository channelRepository;
    private final UserRepository userRepository;

    public void handleOffer(WebSocketSession session, UUID senderId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        UUID transferId = uuidOrNull(root, "transferId");
        String fileName = textOrNull(root, "fileName");
        long fileSize = root.path("fileSize").asLong(0L);
        String mimeType = textOrNull(root, "mimeType");
        if (fileName == null || fileName.isBlank() || fileSize <= 0) {
            throw ApiException.badRequest("INVALID_P2P_FILE", "fileName and positive fileSize are required");
        }

        membershipService.requireMember(channelId, senderId);
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() != ChannelType.DM) {
            throw ApiException.badRequest("DM_ONLY", "Direct P2P file transfer is supported in Direct Messages only");
        }

        UUID receiverId = membershipService.getMemberUserIds(channelId).stream()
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

    public void handleAccept(WebSocketSession session, UUID receiverId, JsonNode root) {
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

    public void handleTerminate(UUID userId, JsonNode root, String reason) {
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

    public void handleRelay(WebSocketSession session, UUID senderId, JsonNode root, String kind) {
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
                    log.info("[P2P] OFFER transferId={} from={} -> to={}", transferId, senderId, recipient);
                    sessionRegistry.sendToUser(recipient, P2pSdpOfferEvent.of(transferId, sdp));
                }
            }
            case "answer" -> {
                JsonNode sdp = root.get("sdp");
                if (sdp != null && !sdp.isNull()) {
                    log.info("[P2P] ANSWER transferId={} from={} -> to={}", transferId, senderId, recipient);
                    sessionRegistry.sendToUser(recipient, P2pSdpAnswerEvent.of(transferId, sdp));
                }
            }
            case "ice" -> {
                JsonNode candidate = root.get("candidate");
                if (candidate != null && !candidate.isNull()) {
                    String clientIp = (String) session.getAttributes().get(TicketHandshakeInterceptor.ATTR_CLIENT_IP);
                    JsonNode resolved = resolveMdnsIceCandidate(candidate, clientIp);
                    String candLine = resolved.path("candidate").asString("");
                    log.info("[P2P] ICE transferId={} from={} -> to={} candidate={}", transferId, senderId, recipient, summarizeIce(candLine));
                    sessionRegistry.sendToUser(recipient, P2pIceEvent.of(transferId, resolved));
                }
            }
            default -> {}
        }
    }

    public void onSessionClosed(UUID userId, String sessionId) {
        for (P2pTransfer transfer : p2pRegistry.endTransfersForSession(sessionId)) {
            UUID other = transfer.otherParty(userId);
            sessionRegistry.sendToUser(other, P2pEndedEvent.of(transfer.getTransferId(), "PEER_DISCONNECTED"));
        }
    }
}
