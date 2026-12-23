package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;

import com.openconnect.backend.auth.dto.AuthResponse;
import com.openconnect.backend.auth.dto.RegisterRequest;
import com.openconnect.backend.auth.dto.WsTicketResponse;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.dto.ChannelSummaryResponse;
import com.openconnect.backend.channel.dto.CreateChannelRequest;
import com.openconnect.backend.channel.dto.CreateDmRequest;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.ActiveRoomSummary;
import java.net.URI;
import java.util.List;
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
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class GroupCallSignalingTest {

    @LocalServerPort
    private int port;

    @Autowired
    private ObjectMapper objectMapper;

    private RestClient client() {
        return RestClient.builder().baseUrl("http://localhost:" + port).build();
    }

    private AuthResponse register(String prefix) {
        String s = UUID.randomUUID().toString().substring(0, 8);
        return client().post()
                .uri("/api/v1/auth/register")
                .body(new RegisterRequest(prefix + "_" + s, prefix + "_" + s + "@example.com", "Pass1234!", prefix, "dev"))
                .retrieve()
                .body(AuthResponse.class);
    }

    private record WsConn(WebSocketSession session, BlockingQueue<JsonNode> frames) implements AutoCloseable {
        JsonNode awaitType(String expectedType) throws InterruptedException {
            long deadline = System.currentTimeMillis() + 5_000;
            while (System.currentTimeMillis() < deadline) {
                JsonNode frame = frames.poll(200, TimeUnit.MILLISECONDS);
                if (frame != null && expectedType.equals(frame.path("type").asString())) {
                    return frame;
                }
            }
            throw new AssertionError("Timed out waiting for WS event type: " + expectedType);
        }

        @Override
        public void close() throws Exception {
            if (session.isOpen()) session.close();
        }
    }

    private WsConn connectWs(String accessToken) throws Exception {
        WsTicketResponse ticket = client().post()
                .uri("/api/v1/auth/ws-ticket")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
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
        return new WsConn(session, frames);
    }

    @Test
    void groupCallJoinRelayActiveSnapshotAndDisconnectCleanup() throws Exception {
        AuthResponse a = register("gca");
        AuthResponse b = register("gcb");
        assertThat(a).isNotNull();
        assertThat(b).isNotNull();

        ChannelSummaryResponse group = client().post()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + a.accessToken())
                .body(new CreateChannelRequest(
                        ChannelType.GROUP,
                        "Design Sync",
                        "Weekly",
                        List.of(b.user().id())
                ))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(group).isNotNull();

        try (WsConn wsA = connectWs(a.accessToken()); WsConn wsB = connectWs(b.accessToken())) {
            // A joins group call
            wsA.session().sendMessage(new TextMessage(
                    "{\"type\":\"room.join\",\"channelId\":\"" + group.id() + "\",\"mediaType\":\"VIDEO\"}"));
            JsonNode stateA = wsA.awaitType("room.state");
            assertThat(stateA.path("participants").size()).isEqualTo(1);

            // B receives room.active with count=1
            JsonNode active1 = wsB.awaitType("room.active");
            assertThat(active1.path("participantCount").asInt()).isEqualTo(1);

            // REST active-calls snapshot matches
            List<ActiveRoomSummary> activeCalls = client().get()
                    .uri("/api/v1/channels/active-calls")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + b.accessToken())
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            assertThat(activeCalls).anyMatch(r -> r.channelId().equals(group.id()) && r.participantCount() == 1);

            // B joins group call -> A gets room.participant.joined, B gets room.state with 2 participants
            wsB.session().sendMessage(new TextMessage(
                    "{\"type\":\"room.join\",\"channelId\":\"" + group.id() + "\",\"mediaType\":\"VIDEO\"}"));
            JsonNode stateB = wsB.awaitType("room.state");
            assertThat(stateB.path("participants").size()).isEqualTo(2);

            JsonNode joinedForA = wsA.awaitType("room.participant.joined");
            assertThat(joinedForA.path("participant").path("userId").asString())
                    .isEqualTo(b.user().id().toString());

            // Targeted offer relay B -> A
            wsB.session().sendMessage(new TextMessage(
                    "{\"type\":\"room.offer\",\"channelId\":\"" + group.id()
                            + "\",\"targetUserId\":\"" + a.user().id()
                            + "\",\"sdp\":{\"type\":\"offer\",\"sdp\":\"v=0\"}}"));
            JsonNode offerForA = wsA.awaitType("room.offer");
            assertThat(offerForA.path("fromUserId").asString()).isEqualTo(b.user().id().toString());

            // Disconnect B -> A receives room.participant.left
            wsB.close();
            JsonNode leftForA = wsA.awaitType("room.participant.left");
            assertThat(leftForA.path("userId").asString()).isEqualTo(b.user().id().toString());
        }
    }

    @Test
    void dmCallEscalationCreatesGroupChannelAndInvitesThirdUser() throws Exception {
        AuthResponse a = register("esca");
        AuthResponse b = register("escb");
        AuthResponse c = register("escc");
        assertThat(a).isNotNull();
        assertThat(b).isNotNull();
        assertThat(c).isNotNull();

        ChannelSummaryResponse dm = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + a.accessToken())
                .body(new CreateDmRequest(b.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(dm).isNotNull();

        try (
                WsConn wsA = connectWs(a.accessToken());
                WsConn wsB = connectWs(b.accessToken());
                WsConn wsC = connectWs(c.accessToken())
        ) {
            // 1. Start and accept 1-on-1 DM video call between A & B
            wsA.session().sendMessage(new TextMessage(
                    "{\"type\":\"call.invite\",\"channelId\":\"" + dm.id() + "\",\"mediaType\":\"VIDEO\"}"));
            JsonNode ringing = wsA.awaitType("call.ringing");
            String callId = ringing.path("callId").asString();
            wsB.awaitType("call.incoming");

            wsB.session().sendMessage(new TextMessage(
                    "{\"type\":\"call.accept\",\"callId\":\"" + callId + "\"}"));
            wsA.awaitType("call.accepted");

            // 2. A escalates the 1-on-1 call by adding C
            wsA.session().sendMessage(new TextMessage(
                    "{\"type\":\"call.escalate\",\"callId\":\"" + callId
                            + "\",\"inviteUserId\":\"" + c.user().id()
                            + "\",\"mediaType\":\"VIDEO\"}"));

            // Both A and B receive call.escalated with the newly created GROUP channel
            JsonNode escalatedA = wsA.awaitType("call.escalated");
            JsonNode escalatedB = wsB.awaitType("call.escalated");
            String newChannelId = escalatedA.path("newChannelId").asString();
            assertThat(newChannelId).isNotBlank().isNotEqualTo(dm.id().toString());
            assertThat(escalatedB.path("newChannelId").asString()).isEqualTo(newChannelId);

            // C receives room.invite for the newly created GROUP channel
            JsonNode inviteC = wsC.awaitType("room.invite");
            assertThat(inviteC.path("channelId").asString()).isEqualTo(newChannelId);
            assertThat(inviteC.path("inviter").path("id").asString()).isEqualTo(a.user().id().toString());

            // All 3 users can now join the new GROUP channel's call room
            wsA.session().sendMessage(new TextMessage(
                    "{\"type\":\"room.join\",\"channelId\":\"" + newChannelId + "\",\"mediaType\":\"VIDEO\"}"));
            wsA.awaitType("room.state");
            wsB.session().sendMessage(new TextMessage(
                    "{\"type\":\"room.join\",\"channelId\":\"" + newChannelId + "\",\"mediaType\":\"VIDEO\"}"));
            wsB.awaitType("room.state");
            wsC.session().sendMessage(new TextMessage(
                    "{\"type\":\"room.join\",\"channelId\":\"" + newChannelId + "\",\"mediaType\":\"VIDEO\"}"));
            JsonNode stateC = wsC.awaitType("room.state");
            assertThat(stateC.path("participants").size()).isEqualTo(3);
        }
    }
}
