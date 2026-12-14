package com.openconnect.backend.realtime.protocol;

import com.openconnect.backend.realtime.protocol.CallEvents.CallPeerInfo;
import java.util.UUID;

public final class P2pEvents {

    private P2pEvents() {}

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
