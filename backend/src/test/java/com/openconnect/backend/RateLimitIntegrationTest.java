package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;

import com.openconnect.backend.auth.dto.AuthResponse;
import com.openconnect.backend.auth.dto.LoginRequest;
import com.openconnect.backend.auth.dto.RegisterRequest;
import com.openconnect.backend.auth.dto.WsTicketResponse;
import com.openconnect.backend.auth.security.AuthRateLimitFilter;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.dto.ChannelSummaryResponse;
import com.openconnect.backend.channel.dto.CreateChannelRequest;
import com.openconnect.backend.common.ratelimit.RateLimiterService;
import com.openconnect.backend.realtime.handler.ChatWebSocketHandler;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.TestPropertySource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestPropertySource(properties = "app.rate-limit.enabled=true")
class RateLimitIntegrationTest {

    @LocalServerPort
    private int port;

    @Autowired
    private RateLimiterService rateLimiterService;

    @Autowired
    private ObjectMapper objectMapper;

    @AfterEach
    void cleanup() {
        rateLimiterService.clearAll();
    }

    private RestClient client() {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port)
                .defaultStatusHandler(status -> true, (req, res) -> {})
                .build();
    }

    @Test
    void loginEndpointReturns429WithRetryAfterWhenBurstExceeded() {
        String fakeIp = "10.200.1." + (1 + (int) (Math.random() * 200));
        long limit = AuthRateLimitFilter.LOGIN_RULE.capacity();

        for (int i = 0; i < limit; i++) {
            ResponseEntity<String> res = client().post()
                    .uri("/api/v1/auth/login")
                    .header("X-Forwarded-For", fakeIp)
                    .body(new LoginRequest("nonexistent_" + i, "wrongpass", "dev-1"))
                    .retrieve()
                    .toEntity(String.class);
            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        }

        ResponseEntity<String> blocked = client().post()
                .uri("/api/v1/auth/login")
                .header("X-Forwarded-For", fakeIp)
                .body(new LoginRequest("nonexistent_last", "wrongpass", "dev-1"))
                .retrieve()
                .toEntity(String.class);

        assertThat(blocked.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(blocked.getHeaders().getFirst("Retry-After")).isNotNull();
        assertThat(blocked.getBody()).contains("RATE_LIMITED");
    }

    @Test
    void registerEndpointReturns429WhenBurstExceeded() {
        String fakeIp = "10.200.2." + (1 + (int) (Math.random() * 200));
        long limit = AuthRateLimitFilter.REGISTER_RULE.capacity();

        for (int i = 0; i < limit; i++) {
            String suffix = UUID.randomUUID().toString().substring(0, 8);
            ResponseEntity<String> res = client().post()
                    .uri("/api/v1/auth/register")
                    .header("X-Forwarded-For", fakeIp)
                    .body(new RegisterRequest("rl_" + suffix, "rl_" + suffix + "@example.com", "Pass1234!", "RL", "dev"))
                    .retrieve()
                    .toEntity(String.class);
            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        }

        String extra = UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<String> blocked = client().post()
                .uri("/api/v1/auth/register")
                .header("X-Forwarded-For", fakeIp)
                .body(new RegisterRequest("rl_" + extra, "rl_" + extra + "@example.com", "Pass1234!", "RL", "dev"))
                .retrieve()
                .toEntity(String.class);

        assertThat(blocked.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(blocked.getHeaders().getFirst("Retry-After")).isNotNull();
        assertThat(blocked.getBody()).contains("RATE_LIMITED");
    }

    @Test
    void wsChatFloodReturnsRateLimitedErrorWhilePingStillWorks() throws Exception {
        String fakeIp = "10.200.3." + (1 + (int) (Math.random() * 200));
        String suffix = UUID.randomUUID().toString().substring(0, 8);

        AuthResponse auth = client().post()
                .uri("/api/v1/auth/register")
                .header("X-Forwarded-For", fakeIp)
                .body(new RegisterRequest("wsrl_" + suffix, "wsrl_" + suffix + "@example.com", "Pass1234!", "WS RL", "dev"))
                .retrieve()
                .body(AuthResponse.class);
        assertThat(auth).isNotNull();

        ChannelSummaryResponse ch = client().post()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.accessToken())
                .body(new CreateChannelRequest(ChannelType.PUBLIC, "rl-chan-" + suffix, "desc", List.of()))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(ch).isNotNull();

        WsTicketResponse ticket = client().post()
                .uri("/api/v1/auth/ws-ticket")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.accessToken())
                .retrieve()
                .body(WsTicketResponse.class);
        assertThat(ticket).isNotNull();

        BlockingQueue<JsonNode> frames = new LinkedBlockingQueue<>();
        StandardWebSocketClient wsClient = new StandardWebSocketClient();
        WebSocketSession session = wsClient.execute(
                new TextWebSocketHandler() {
                    @Override
                    protected void handleTextMessage(WebSocketSession s, TextMessage message) throws Exception {
                        frames.add(objectMapper.readTree(message.getPayload()));
                    }
                },
                null,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + ticket.ticket())
        ).get(5, TimeUnit.SECONDS);

        try {
            long burst = ChatWebSocketHandler.WS_CHAT_RULE.capacity();
            // Send burst + 3 rapid messages
            for (int i = 0; i < burst + 3; i++) {
                String payload = "{\"type\":\"msg.send\",\"channelId\":\"" + ch.id()
                        + "\",\"clientMsgId\":\"" + UUID.randomUUID()
                        + "\",\"body\":\"spam " + i + "\"}";
                session.sendMessage(new TextMessage(payload));
            }

            boolean sawRateLimited = false;
            long deadline = System.currentTimeMillis() + 5_000;
            while (System.currentTimeMillis() < deadline) {
                JsonNode frame = frames.poll(200, TimeUnit.MILLISECONDS);
                if (frame == null) continue;
                if ("error".equals(frame.path("type").asString())
                        && "RATE_LIMITED".equals(frame.path("code").asString())) {
                    sawRateLimited = true;
                    break;
                }
            }
            assertThat(sawRateLimited).isTrue();

            // Ping should still work even when chat bucket is exhausted
            session.sendMessage(new TextMessage("{\"type\":\"ping\"}"));
            boolean sawPong = false;
            deadline = System.currentTimeMillis() + 3_000;
            while (System.currentTimeMillis() < deadline) {
                JsonNode frame = frames.poll(200, TimeUnit.MILLISECONDS);
                if (frame == null) continue;
                if ("pong".equals(frame.path("type").asString())) {
                    sawPong = true;
                    break;
                }
            }
            assertThat(sawPong).isTrue();
        } finally {
            session.close();
        }
    }
}
