package com.openconnect.backend.realtime.protocol;

import java.util.UUID;

public final class CallEvents {

    private CallEvents() {}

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
}
