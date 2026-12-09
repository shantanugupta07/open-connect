package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;

import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import com.openconnect.backend.auth.AuthDtos.WsTicketResponse;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateDmRequest;
import com.openconnect.backend.message.MessageDtos.MessagePageResponse;
import java.net.URI;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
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
class ReactionIntegrationTest {

    @LocalServerPort
    private int port;

    @Autowired
    private ObjectMapper objectMapper;

    private RestClient client() {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port)
                .build();
    }

    private AuthResponse register(String prefix) {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String username = prefix + "_" + suffix;
        return client().post()
                .uri("/api/v1/auth/register")
                .body(new RegisterRequest(username, username + "@example.com", "StrongPass123!", prefix, "test"))
                .retrieve()
                .body(AuthResponse.class);
    }

    @Test
    void togglesEmojiReactionsInRealTimeAndPersistsInHistory() throws Exception {
        AuthResponse alice = register("rx_alice");
        AuthResponse bob = register("rx_bob");

        ChannelSummaryResponse dm = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateDmRequest(bob.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(dm).isNotNull();

        WsTicketResponse aliceTicket = client().post()
                .uri("/api/v1/auth/ws-ticket")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .body(WsTicketResponse.class);
        WsTicketResponse bobTicket = client().post()
                .uri("/api/v1/auth/ws-ticket")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                .retrieve()
                .body(WsTicketResponse.class);

        BlockingQueue<JsonNode> aliceInbox = new LinkedBlockingQueue<>();
        BlockingQueue<JsonNode> bobInbox = new LinkedBlockingQueue<>();
        StandardWebSocketClient wsClient = new StandardWebSocketClient();
        WebSocketHttpHeaders headers = new WebSocketHttpHeaders();
        headers.setOrigin("http://localhost:5173");

        WebSocketSession aliceWs = wsClient.execute(new QueueHandler(aliceInbox, objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + aliceTicket.ticket())).get(5, TimeUnit.SECONDS);
        WebSocketSession bobWs = wsClient.execute(new QueueHandler(bobInbox, objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + bobTicket.ticket())).get(5, TimeUnit.SECONDS);

        try {
            // Alice sends a message mentioning Bob
            aliceWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "msg.send",
                    "clientMsgId", UUID.randomUUID().toString(),
                    "channelId", dm.id().toString(),
                    "body", "Hey @" + bob.user().username() + " check this out!"
            ))));

            JsonNode ack = pollForType(aliceInbox, "msg.ack");
            assertThat(ack).isNotNull();
            UUID msgId = UUID.fromString(ack.get("messageId").asString());

            // Bob reacts with 👍
            bobWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "reaction.toggle",
                    "messageId", msgId.toString(),
                    "emoji", "👍"
            ))));

            JsonNode rxEvent = pollForType(aliceInbox, "reaction.updated");
            assertThat(rxEvent).isNotNull();
            assertThat(rxEvent.get("reactions").size()).isEqualTo(1);
            assertThat(rxEvent.get("reactions").get(0).get("emoji").asString()).isEqualTo("👍");
            assertThat(rxEvent.get("reactions").get(0).get("count").asInt()).isEqualTo(1);

            // History hydrates reaction
            MessagePageResponse page = client().get()
                    .uri("/api/v1/channels/" + dm.id() + "/messages?limit=5")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                    .retrieve()
                    .body(MessagePageResponse.class);
            assertThat(page).isNotNull();
            assertThat(page.items().getFirst().reactions()).hasSize(1);

            // Bob toggles 👍 off
            bobWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "reaction.toggle",
                    "messageId", msgId.toString(),
                    "emoji", "👍"
            ))));

            JsonNode rxCleared = pollForType(aliceInbox, "reaction.updated");
            assertThat(rxCleared).isNotNull();
            assertThat(rxCleared.get("reactions").size()).isEqualTo(0);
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
