package com.openconnect.backend.realtime;

import com.openconnect.backend.realtime.WsProtocol.CallEndedEvent;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class InMemoryCallRegistry {

    public enum CallState {
        RINGING,
        ACTIVE
    }

    public static final class ActiveCall {
        private final UUID callId;
        private final UUID channelId;
        private final UUID callerId;
        private final UUID calleeId;
        private final Instant createdAt;
        private volatile CallState state;
        private volatile Instant connectedAt;

        public ActiveCall(UUID callId, UUID channelId, UUID callerId, UUID calleeId) {
            this.callId = callId;
            this.channelId = channelId;
            this.callerId = callerId;
            this.calleeId = calleeId;
            this.createdAt = Instant.now();
            this.state = CallState.RINGING;
        }

        public UUID getCallId() { return callId; }
        public UUID getChannelId() { return channelId; }
        public UUID getCallerId() { return callerId; }
        public UUID getCalleeId() { return calleeId; }
        public Instant getCreatedAt() { return createdAt; }
        public CallState getState() { return state; }
        public Instant getConnectedAt() { return connectedAt; }

        public boolean involves(UUID userId) {
            return callerId.equals(userId) || calleeId.equals(userId);
        }

        public UUID otherParty(UUID userId) {
            return callerId.equals(userId) ? calleeId : callerId;
        }

        void markActive() {
            this.state = CallState.ACTIVE;
            this.connectedAt = Instant.now();
        }
    }

    private static final long RING_TIMEOUT_SECONDS = 30;

    private final ConcurrentHashMap<UUID, ActiveCall> callsById = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, UUID> activeCallByUser = new ConcurrentHashMap<>();
    private final EventBroadcaster broadcaster;

    public InMemoryCallRegistry(EventBroadcaster broadcaster) {
        this.broadcaster = broadcaster;
    }

    public synchronized Optional<ActiveCall> startCall(UUID channelId, UUID callerId, UUID calleeId) {
        if (activeCallByUser.containsKey(callerId) || activeCallByUser.containsKey(calleeId)) {
            return Optional.empty();
        }
        UUID callId = UUID.randomUUID();
        ActiveCall call = new ActiveCall(callId, channelId, callerId, calleeId);
        callsById.put(callId, call);
        activeCallByUser.put(callerId, callId);
        activeCallByUser.put(calleeId, callId);
        return Optional.of(call);
    }

    public Optional<ActiveCall> getCall(UUID callId) {
        return Optional.ofNullable(callsById.get(callId));
    }

    public synchronized Optional<ActiveCall> acceptCall(UUID callId, UUID calleeId) {
        ActiveCall call = callsById.get(callId);
        if (call == null || !call.getCalleeId().equals(calleeId) || call.getState() != CallState.RINGING) {
            return Optional.empty();
        }
        call.markActive();
        return Optional.of(call);
    }

    public synchronized Optional<ActiveCall> endCall(UUID callId, UUID requesterId) {
        ActiveCall call = callsById.get(callId);
        if (call == null || !call.involves(requesterId)) {
            return Optional.empty();
        }
        removeInternal(call);
        return Optional.of(call);
    }

    public synchronized Optional<ActiveCall> endActiveCallForUser(UUID userId) {
        UUID callId = activeCallByUser.get(userId);
        if (callId == null) {
            return Optional.empty();
        }
        ActiveCall call = callsById.get(callId);
        if (call != null) {
            removeInternal(call);
        } else {
            activeCallByUser.remove(userId);
        }
        return Optional.ofNullable(call);
    }

    @Scheduled(fixedDelay = 5_000)
    public void sweepTimedOutRingingCalls() {
        Instant cutoff = Instant.now().minusSeconds(RING_TIMEOUT_SECONDS);
        for (ActiveCall call : List.copyOf(callsById.values())) {
            if (call.getState() == CallState.RINGING && call.getCreatedAt().isBefore(cutoff)) {
                boolean removed;
                synchronized (this) {
                    ActiveCall current = callsById.get(call.getCallId());
                    if (current != null && current.getState() == CallState.RINGING) {
                        removeInternal(current);
                        removed = true;
                    } else {
                        removed = false;
                    }
                }
                if (removed) {
                    broadcaster.sendToUsers(
                            List.of(call.getCallerId(), call.getCalleeId()),
                            CallEndedEvent.of(call.getCallId(), call.getChannelId(), "MISSED")
                    );
                }
            }
        }
    }

    private void removeInternal(ActiveCall call) {
        callsById.remove(call.getCallId());
        activeCallByUser.remove(call.getCallerId(), call.getCallId());
        activeCallByUser.remove(call.getCalleeId(), call.getCallId());
    }
}
