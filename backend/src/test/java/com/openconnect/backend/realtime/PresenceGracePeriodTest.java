package com.openconnect.backend.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.openconnect.backend.realtime.registry.InMemorySessionRegistry;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.ObjectMapper;

class PresenceGracePeriodTest {

    @Test
    void quickReconnectCancelsOfflineBlink() throws Exception {
        InMemorySessionRegistry registry = new InMemorySessionRegistry(new ObjectMapper(), 250);
        try {
            UUID userId = UUID.randomUUID();
            WebSocketSession s1 = mock(WebSocketSession.class);
            when(s1.getId()).thenReturn("sess-1");
            WebSocketSession s2 = mock(WebSocketSession.class);
            when(s2.getId()).thenReturn("sess-2");

            assertThat(registry.register(userId, s1)).isTrue();
            assertThat(registry.isOnline(userId)).isTrue();

            AtomicInteger offlineBroadcasts = new AtomicInteger(0);
            assertThat(registry.unregister(userId, s1)).isTrue();
            registry.scheduleOffline(userId, offlineBroadcasts::incrementAndGet);

            // Still appears online during grace window
            assertThat(registry.isOnline(userId)).isTrue();

            // User reconnects within grace window (page refresh)
            boolean becameOnlineAgain = registry.register(userId, s2);
            assertThat(becameOnlineAgain).isFalse();

            Thread.sleep(350);
            assertThat(offlineBroadcasts.get()).isZero();
            assertThat(registry.isOnline(userId)).isTrue();
        } finally {
            registry.shutdown();
        }
    }

    @Test
    void prolongedDisconnectBroadcastsOfflineAfterGraceWindow() throws Exception {
        InMemorySessionRegistry registry = new InMemorySessionRegistry(new ObjectMapper(), 150);
        try {
            UUID userId = UUID.randomUUID();
            WebSocketSession s1 = mock(WebSocketSession.class);
            when(s1.getId()).thenReturn("sess-1");

            registry.register(userId, s1);
            registry.unregister(userId, s1);

            CountDownLatch latch = new CountDownLatch(1);
            registry.scheduleOffline(userId, latch::countDown);

            assertThat(latch.await(1, TimeUnit.SECONDS)).isTrue();
            assertThat(registry.isOnline(userId)).isFalse();
        } finally {
            registry.shutdown();
        }
    }
}
