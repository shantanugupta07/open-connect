package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import com.openconnect.backend.auth.AuthDtos.WsTicketResponse;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateChannelRequest;
import com.openconnect.backend.channel.ChannelDtos.CreateDmRequest;
import com.openconnect.backend.channel.ChannelType;
import com.openconnect.backend.message.MessageDtos.MessagePageResponse;
import com.openconnect.backend.message.MessageDtos.MessageResponse;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.web.client.RestClient;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class Phase2IntegrationTest {

    @LocalServerPort
    private int port;

    @Autowired
    private ObjectMapper objectMapper;

    private RestClient client() {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port)
                .build();
    }

    private AuthResponse registerUser(String prefix) {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String username = prefix + "_" + suffix;
        return client().post()
                .uri("/api/v1/auth/register")
                .body(new RegisterRequest(username, username + "@example.com", "StrongPass123!", prefix, "test"))
                .retrieve()
                .body(AuthResponse.class);
    }

    private WsTicketResponse getWsTicket(String accessToken) {
        return client().post()
                .uri("/api/v1/auth/ws-ticket")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .retrieve()
                .body(WsTicketResponse.class);
    }

    @Test
    void fullMessagingAndRealtimeFlow() throws Exception {
        AuthResponse alice = registerUser("alice");
        AuthResponse bob = registerUser("bob");
        AuthResponse charlie = registerUser("charlie");

        // 1. Duplicate-free DM creation
        ChannelSummaryResponse dm1 = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateDmRequest(bob.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);

        ChannelSummaryResponse dm2 = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                .body(new CreateDmRequest(alice.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);

        assertThat(dm1).isNotNull();
        assertThat(dm2).isNotNull();
        assertThat(dm1.id()).isEqualTo(dm2.id());
        assertThat(dm1.type()).isEqualTo(ChannelType.DM);

        // 2. Public channel create + join
        ChannelSummaryResponse pub = client().post()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateChannelRequest(ChannelType.PUBLIC, "general-" + UUID.randomUUID().toString().substring(0, 6), "General chat", null))
                .retrieve()
                .body(ChannelSummaryResponse.class);

        assertThat(pub).isNotNull();

        client().post()
                .uri("/api/v1/channels/" + pub.id() + "/join")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                .retrieve()
                .body(ChannelSummaryResponse.class);

        // 3. WebSocket one-time ticket handshake + real-time fan-out
        StandardWebSocketClient wsClient = new StandardWebSocketClient();
        WsTicketResponse aliceTicket = getWsTicket(alice.accessToken());
        WsTicketResponse bobTicket = getWsTicket(bob.accessToken());

        BlockingQueue<JsonNode> aliceInbox = new LinkedBlockingQueue<>();
        BlockingQueue<JsonNode> bobInbox = new LinkedBlockingQueue<>();

        WebSocketHttpHeaders headers = new WebSocketHttpHeaders();
        headers.setOrigin("http://localhost:5173");

        WebSocketSession aliceWs = wsClient.execute(new QueueHandler(aliceInbox, objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + aliceTicket.ticket())).get(5, TimeUnit.SECONDS);

        // Reusing the same ticket must fail
        assertThatThrownBy(() -> wsClient.execute(new QueueHandler(new LinkedBlockingQueue<>(), objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + aliceTicket.ticket())).get(5, TimeUnit.SECONDS))
                .isInstanceOf(Exception.class);

        WebSocketSession bobWs = wsClient.execute(new QueueHandler(bobInbox, objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + bobTicket.ticket())).get(5, TimeUnit.SECONDS);

        try {
            // Send message from Alice to DM
            UUID clientMsgId = UUID.randomUUID();
            String uniqueWord = "quantum" + UUID.randomUUID().toString().substring(0, 6);
            String sendFrame = objectMapper.writeValueAsString(Map.of(
                    "type", "msg.send",
                    "clientMsgId", clientMsgId.toString(),
                    "channelId", dm1.id().toString(),
                    "body", "Hello Bob about " + uniqueWord + " architecture!"
            ));
            aliceWs.sendMessage(new TextMessage(sendFrame));

            JsonNode ack = pollForType(aliceInbox, "msg.ack");
            assertThat(ack).isNotNull();
            assertThat(ack.get("clientMsgId").asString()).isEqualTo(clientMsgId.toString());
            UUID serverMsgId = UUID.fromString(ack.get("messageId").asString());

            JsonNode bobMsg = pollForType(bobInbox, "msg.new");
            assertThat(bobMsg).isNotNull();
            assertThat(bobMsg.get("message").get("id").asString()).isEqualTo(serverMsgId.toString());

            // Idempotency: re-sending same clientMsgId returns exact same serverMsgId
            aliceWs.sendMessage(new TextMessage(sendFrame));
            JsonNode ack2 = pollForType(aliceInbox, "msg.ack");
            assertThat(ack2).isNotNull();
            assertThat(ack2.get("messageId").asString()).isEqualTo(serverMsgId.toString());

            // Send a second message for cursor pagination & delta sync
            UUID clientMsgId2 = UUID.randomUUID();
            aliceWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "msg.send",
                    "clientMsgId", clientMsgId2.toString(),
                    "channelId", dm1.id().toString(),
                    "body", "Second message for pagination"
            ))));
            JsonNode ackSecond = pollForType(aliceInbox, "msg.ack");
            UUID secondMsgId = UUID.fromString(ackSecond.get("messageId").asString());

            // 4. Cursor pagination (before) & delta sync (after)
            MessagePageResponse pageBefore = client().get()
                    .uri("/api/v1/channels/" + dm1.id() + "/messages?before=" + secondMsgId + "&limit=10")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                    .retrieve()
                    .body(MessagePageResponse.class);
            assertThat(pageBefore).isNotNull();
            assertThat(pageBefore.items()).extracting(MessageResponse::id).containsExactly(serverMsgId);

            MessagePageResponse pageAfter = client().get()
                    .uri("/api/v1/channels/" + dm1.id() + "/messages?after=" + serverMsgId + "&limit=10")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                    .retrieve()
                    .body(MessagePageResponse.class);
            assertThat(pageAfter).isNotNull();
            assertThat(pageAfter.items()).extracting(MessageResponse::id).containsExactly(secondMsgId);

            // 5. PostgreSQL Full-Text Search (authorized for Bob, hidden from Charlie)
            List<MessageResponse> bobSearch = client().get()
                    .uri("/api/v1/search?q=" + uniqueWord)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            assertThat(bobSearch).hasSize(1);
            assertThat(bobSearch.getFirst().id()).isEqualTo(serverMsgId);

            List<MessageResponse> charlieSearch = client().get()
                    .uri("/api/v1/search?q=" + uniqueWord)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + charlie.accessToken())
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            assertThat(charlieSearch).isEmpty();
        } finally {
            aliceWs.close();
            bobWs.close();
        }
    }

    private static JsonNode pollForType(BlockingQueue<JsonNode> queue, String expectedType) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5_000;
        while (System.currentTimeMillis() < deadline) {
            JsonNode node = queue.poll(500, TimeUnit.MILLISECONDS);
            if (node != null && expectedType.equals(node.path("type").asString())) {
                return node;
            }
        }
        return null;
    }

    private static class QueueHandler extends TextWebSocketHandler {
        private final BlockingQueue<JsonNode> queue;
        private final ObjectMapper mapper;

        QueueHandler(BlockingQueue<JsonNode> queue, ObjectMapper mapper) {
            this.queue = queue;
            this.mapper = mapper;
        }

        @Override
        protected void handleTextMessage(WebSocketSession session, TextMessage message) {
            queue.offer(mapper.readTree(message.getPayload()));
        }
    }
}
