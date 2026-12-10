package com.openconnect.backend.realtime;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import tools.jackson.databind.ObjectMapper;

@Component
public class InMemorySessionRegistry implements EventBroadcaster, PresenceStore {

    private static final Logger log = LoggerFactory.getLogger(InMemorySessionRegistry.class);
    private static final int SEND_TIME_LIMIT_MS = 5_000;
    private static final int BUFFER_SIZE_LIMIT_BYTES = 64 * 1024;
    private static final long TYPING_THROTTLE_MILLIS = 3_000;
    private static final long DEFAULT_OFFLINE_GRACE_MILLIS = 5_000;

    private final ObjectMapper objectMapper;
    private final long offlineGraceMillis;
    private final ConcurrentHashMap<UUID, Map<String, WebSocketSession>> userSessions = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, ScheduledFuture<?>> pendingOfflineTasks = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> typingTimestamps = new ConcurrentHashMap<>();
    private final ScheduledExecutorService presenceScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "presence-grace-timer");
        t.setDaemon(true);
        return t;
    });

    @Autowired
    public InMemorySessionRegistry(ObjectMapper objectMapper) {
        this(objectMapper, DEFAULT_OFFLINE_GRACE_MILLIS);
    }

    InMemorySessionRegistry(ObjectMapper objectMapper, long offlineGraceMillis) {
        this.objectMapper = objectMapper;
        this.offlineGraceMillis = offlineGraceMillis;
    }

    @PreDestroy
    void shutdown() {
        presenceScheduler.shutdownNow();
    }

    public boolean register(UUID userId, WebSocketSession session) {
        WebSocketSession safeSession = new ConcurrentWebSocketSessionDecorator(
                session, SEND_TIME_LIMIT_MS, BUFFER_SIZE_LIMIT_BYTES);

        // Cancel any pending offline timer (e.g. user refreshed the browser tab)
        ScheduledFuture<?> pending = pendingOfflineTasks.remove(userId);
        boolean wasInGracePeriod = pending != null && pending.cancel(false);

        boolean[] hadNoSessions = {false};
        userSessions.compute(userId, (k, existing) -> {
            if (existing == null || existing.isEmpty()) {
                hadNoSessions[0] = true;
                existing = new ConcurrentHashMap<>();
            }
            existing.put(session.getId(), safeSession);
            return existing;
        });

        // Only report newly ONLINE if the user wasn't already kept online by the grace period
        return hadNoSessions[0] && !wasInGracePeriod;
    }

    public boolean unregister(UUID userId, WebSocketSession session) {
        boolean[] wentOffline = {false};
        userSessions.computeIfPresent(userId, (k, existing) -> {
            existing.remove(session.getId());
            if (existing.isEmpty()) {
                wentOffline[0] = true;
                return null;
            }
            return existing;
        });
        return wentOffline[0];
    }

    public void scheduleOffline(UUID userId, Runnable onConfirmedOffline) {
        ScheduledFuture<?> existing = pendingOfflineTasks.remove(userId);
        if (existing != null) {
            existing.cancel(false);
        }
        ScheduledFuture<?> future = presenceScheduler.schedule(() -> {
            pendingOfflineTasks.remove(userId);
            if (!hasActiveSessions(userId)) {
                try {
                    onConfirmedOffline.run();
                } catch (Exception ex) {
                    log.debug("Error running offline presence callback for {}: {}", userId, ex.getMessage());
                }
            }
        }, offlineGraceMillis, TimeUnit.MILLISECONDS);
        pendingOfflineTasks.put(userId, future);
    }

    public boolean allowTyping(UUID channelId, UUID userId) {
        String key = channelId + ":" + userId;
        long now = Instant.now().toEpochMilli();
        boolean[] allowed = {false};
        typingTimestamps.compute(key, (k, last) -> {
            if (last == null || (now - last) >= TYPING_THROTTLE_MILLIS) {
                allowed[0] = true;
                return now;
            }
            return last;
        });
        return allowed[0];
    }

    public void sendToSession(WebSocketSession session, Object event) {
        if (!session.isOpen()) {
            return;
        }
        try {
            String json = objectMapper.writeValueAsString(event);
            session.sendMessage(new TextMessage(json));
        } catch (IOException ex) {
            log.debug("Failed to send WS message to session {}: {}", session.getId(), ex.getMessage());
        }
    }

    @Override
    public void sendToUser(UUID userId, Object event) {
        Map<String, WebSocketSession> sessions = userSessions.get(userId);
        if (sessions == null || sessions.isEmpty()) {
            return;
        }
        TextMessage payload = serialize(event);
        if (payload == null) {
            return;
        }
        for (WebSocketSession session : sessions.values()) {
            sendRaw(session, payload);
        }
    }

    public void sendToUserExceptSession(UUID userId, String excludeSessionId, Object event) {
        Map<String, WebSocketSession> sessions = userSessions.get(userId);
        if (sessions == null || sessions.isEmpty()) {
            return;
        }
        TextMessage payload = serialize(event);
        if (payload == null) {
            return;
        }
        for (Map.Entry<String, WebSocketSession> entry : sessions.entrySet()) {
            if (!entry.getKey().equals(excludeSessionId)) {
                sendRaw(entry.getValue(), payload);
            }
        }
    }

    @Override
    public void sendToUsers(Collection<UUID> userIds, Object event) {
        if (userIds == null || userIds.isEmpty()) {
            return;
        }
        TextMessage payload = serialize(event);
        if (payload == null) {
            return;
        }
        for (UUID userId : userIds) {
            Map<String, WebSocketSession> sessions = userSessions.get(userId);
            if (sessions != null) {
                for (WebSocketSession session : sessions.values()) {
                    sendRaw(session, payload);
                }
            }
        }
    }

    @Override
    public boolean isOnline(UUID userId) {
        return hasActiveSessions(userId) || pendingOfflineTasks.containsKey(userId);
    }

    @Override
    public Set<UUID> getOnlineUsers(Collection<UUID> userIds) {
        Set<UUID> online = new HashSet<>();
        for (UUID uid : userIds) {
            if (isOnline(uid)) {
                online.add(uid);
            }
        }
        return online;
    }

    private boolean hasActiveSessions(UUID userId) {
        Map<String, WebSocketSession> sessions = userSessions.get(userId);
        return sessions != null && !sessions.isEmpty();
    }

    private TextMessage serialize(Object event) {
        try {
            return new TextMessage(objectMapper.writeValueAsString(event));
        } catch (Exception ex) {
            log.warn("Failed to serialize WS event: {}", ex.getMessage());
            return null;
        }
    }

    private void sendRaw(WebSocketSession session, TextMessage payload) {
        if (!session.isOpen()) {
            return;
        }
        try {
            session.sendMessage(payload);
        } catch (IOException ex) {
            log.debug("Failed to send WS message to session {}: {}", session.getId(), ex.getMessage());
        }
    }
}
