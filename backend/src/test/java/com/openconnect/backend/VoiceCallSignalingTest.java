package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;

import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import com.openconnect.backend.auth.AuthDtos.WsTicketResponse;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateDmRequest;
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
class VoiceCallSignalingTest {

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

    private WebSocketSession connectWs(String accessToken, BlockingQueue<JsonNode> inbox) throws Exception {
        WsTicketResponse ticket = client().post()
                .uri("/api/v1/auth/ws-ticket")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .retrieve()
                .body(WsTicketResponse.class);
        WebSocketHttpHeaders headers = new WebSocketHttpHeaders();
        headers.setOrigin("http://localhost:5173");
        return new StandardWebSocketClient()
                .execute(new QueueHandler(inbox, objectMapper), headers,
                        URI.create("ws://localhost:" + port + "/ws?ticket=" + ticket.ticket()))
                .get(5, TimeUnit.SECONDS);
    }

    @Test
    void fullDmVoiceCallSignalingAndBusyCleanup() throws Exception {
        AuthResponse alice = register("vc_alice");
        AuthResponse bob = register("vc_bob");
        AuthResponse charlie = register("vc_charlie");

        ChannelSummaryResponse dmAB = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateDmRequest(bob.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        ChannelSummaryResponse dmCB = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + charlie.accessToken())
                .body(new CreateDmRequest(bob.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);

        BlockingQueue<JsonNode> aliceInbox = new LinkedBlockingQueue<>();
        BlockingQueue<JsonNode> bobInbox = new LinkedBlockingQueue<>();
        BlockingQueue<JsonNode> charlieInbox = new LinkedBlockingQueue<>();

        WebSocketSession aliceWs = connectWs(alice.accessToken(), aliceInbox);
        WebSocketSession bobWs = connectWs(bob.accessToken(), bobInbox);
        WebSocketSession charlieWs = connectWs(charlie.accessToken(), charlieInbox);

        try {
            // 1. Alice invites Bob to a VIDEO call
            aliceWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.invite",
                    "channelId", dmAB.id().toString(),
                    "mediaType", "VIDEO"
            ))));

            JsonNode ringing = pollForType(aliceInbox, "call.ringing");
            JsonNode incoming = pollForType(bobInbox, "call.incoming");
            assertThat(ringing).isNotNull();
            assertThat(incoming).isNotNull();
            assertThat(incoming.get("mediaType").asString()).isEqualTo("VIDEO");
            String callId = ringing.get("callId").asString();
            assertThat(incoming.get("callId").asString()).isEqualTo(callId);

            // 2. Charlie tries calling Bob while Bob is ringing -> BUSY
            charlieWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.invite",
                    "channelId", dmCB.id().toString()
            ))));
            JsonNode busy = pollForType(charlieInbox, "call.ended");
            assertThat(busy).isNotNull();
            assertThat(busy.get("reason").asString()).isEqualTo("BUSY");

            // 3. Bob accepts -> Alice gets call.accepted
            bobWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.accept",
                    "callId", callId
            ))));
            JsonNode accepted = pollForType(aliceInbox, "call.accepted");
            assertThat(accepted).isNotNull();

            // 4. SDP offer / answer / ICE relay
            aliceWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.offer",
                    "callId", callId,
                    "sdp", Map.of("type", "offer", "sdp", "v=0...")
            ))));
            JsonNode offer = pollForType(bobInbox, "call.offer");
            assertThat(offer).isNotNull();
            assertThat(offer.get("sdp").get("type").asString()).isEqualTo("offer");

            bobWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.answer",
                    "callId", callId,
                    "sdp", Map.of("type", "answer", "sdp", "v=0...")
            ))));
            JsonNode answer = pollForType(aliceInbox, "call.answer");
            assertThat(answer).isNotNull();

            aliceWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.ice",
                    "callId", callId,
                    "candidate", Map.of("candidate", "candidate:1 1 UDP...")
            ))));
            JsonNode ice = pollForType(bobInbox, "call.ice");
            assertThat(ice).isNotNull();

            // 4b. Media state relay (screen sharing toggle)
            aliceWs.sendMessage(new TextMessage(objectMapper.writeValueAsString(Map.of(
                    "type", "call.media",
                    "callId", callId,
                    "videoEnabled", false,
                    "screenSharing", true
            ))));
            JsonNode media = pollForType(bobInbox, "call.media");
            assertThat(media).isNotNull();
            assertThat(media.get("screenSharing").asBoolean()).isTrue();

            // 5. Alice disconnects abruptly -> Bob receives PEER_DISCONNECTED
            aliceWs.close();
            JsonNode disconnected = pollForType(bobInbox, "call.ended");
            assertThat(disconnected).isNotNull();
            assertThat(disconnected.get("reason").asString()).isEqualTo("PEER_DISCONNECTED");
        } finally {
            if (aliceWs.isOpen()) aliceWs.close();
            if (bobWs.isOpen()) bobWs.close();
            if (charlieWs.isOpen()) charlieWs.close();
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
