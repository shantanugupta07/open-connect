package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.openconnect.backend.attachment.AttachmentDtos.AttachmentResponse;
import com.openconnect.backend.attachment.AttachmentDtos.DownloadUrlResponse;
import com.openconnect.backend.attachment.AttachmentDtos.PresignUploadRequest;
import com.openconnect.backend.attachment.AttachmentDtos.PresignUploadResponse;
import com.openconnect.backend.attachment.AttachmentRepository;
import com.openconnect.backend.attachment.AttachmentStatus;
import com.openconnect.backend.attachment.StorageClient;
import com.openconnect.backend.attachment.StorageClient.StoredObjectInfo;
import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import com.openconnect.backend.auth.AuthDtos.WsTicketResponse;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateDmRequest;
import com.openconnect.backend.message.MessageDtos.MessagePageResponse;
import java.net.URI;
import java.nio.charset.StandardCharsets;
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
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class Phase3AttachmentTest {

    private static final String DUMMY_SHA256 = "a".repeat(64);

    @LocalServerPort
    private int port;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private AttachmentRepository attachmentRepository;

    @MockitoBean
    private StorageClient storageClient;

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

    @Test
    void enforces5MbLimitBlockedMimesAndMagicBytes() {
        AuthResponse user = registerUser("validator");

        // 1. Over 5 MB rejected
        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/attachments/presign")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + user.accessToken())
                .body(new PresignUploadRequest("huge.pdf", "application/pdf", 5_242_881, DUMMY_SHA256))
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.BadRequest.class);

        // 2. Disallowed MIME (SVG / HTML) rejected
        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/attachments/presign")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + user.accessToken())
                .body(new PresignUploadRequest("xss.svg", "image/svg+xml", 1024, DUMMY_SHA256))
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.BadRequest.class);

        // 3. Spoofed ELF binary disguised as PDF is purged on /complete
        when(storageClient.presignUpload(anyString(), anyInt()))
                .thenReturn("http://localhost:9000/presigned-put");
        PresignUploadResponse presign = client().post()
                .uri("/api/v1/attachments/presign")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + user.accessToken())
                .body(new PresignUploadRequest("fake.pdf", "application/pdf", 1024, DUMMY_SHA256))
                .retrieve()
                .body(PresignUploadResponse.class);
        assertThat(presign).isNotNull();

        byte[] elfHeader = new byte[] {0x7F, 'E', 'L', 'F', 2, 1, 1, 0};
        when(storageClient.statAndReadHeader(anyString(), anyInt()))
                .thenReturn(new StoredObjectInfo(1024, elfHeader));

        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/attachments/" + presign.attachmentId() + "/complete")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + user.accessToken())
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.BadRequest.class);

        verify(storageClient).deleteObject(anyString());
        assertThat(attachmentRepository.findById(presign.attachmentId())).isEmpty();
    }

    @Test
    void endToEndAttachmentUploadMessageDeliveryAndAuthorization() throws Exception {
        AuthResponse alice = registerUser("att_alice");
        AuthResponse bob = registerUser("att_bob");
        AuthResponse charlie = registerUser("att_charlie");

        ChannelSummaryResponse dm = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateDmRequest(bob.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(dm).isNotNull();

        when(storageClient.presignUpload(anyString(), anyInt()))
                .thenReturn("http://localhost:9000/presigned-put");
        when(storageClient.statAndReadHeader(anyString(), anyInt()))
                .thenReturn(new StoredObjectInfo(2048, "%PDF-1.7\n...".getBytes(StandardCharsets.US_ASCII)));
        when(storageClient.presignDownload(anyString(), anyString(), anyInt()))
                .thenReturn("http://localhost:9000/presigned-get");

        // 1. Presign + complete valid PDF
        PresignUploadResponse presign = client().post()
                .uri("/api/v1/attachments/presign")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new PresignUploadRequest("report.pdf", "application/pdf", 2048, DUMMY_SHA256))
                .retrieve()
                .body(PresignUploadResponse.class);
        assertThat(presign).isNotNull();

        AttachmentResponse completed = client().post()
                .uri("/api/v1/attachments/" + presign.attachmentId() + "/complete")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .body(AttachmentResponse.class);
        assertThat(completed).isNotNull();
        assertThat(completed.status()).isEqualTo(AttachmentStatus.READY);

        // 2. Send attachment-only message via WebSocket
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

        BlockingQueue<JsonNode> bobInbox = new LinkedBlockingQueue<>();
        StandardWebSocketClient wsClient = new StandardWebSocketClient();
        WebSocketHttpHeaders headers = new WebSocketHttpHeaders();
        headers.setOrigin("http://localhost:5173");

        WebSocketSession aliceWs = wsClient.execute(new QueueHandler(new LinkedBlockingQueue<>(), objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + aliceTicket.ticket())).get(5, TimeUnit.SECONDS);
        WebSocketSession bobWs = wsClient.execute(new QueueHandler(bobInbox, objectMapper), headers,
                URI.create("ws://localhost:" + port + "/ws?ticket=" + bobTicket.ticket())).get(5, TimeUnit.SECONDS);

        try {
            String frame = objectMapper.writeValueAsString(Map.of(
                    "type", "msg.send",
                    "clientMsgId", UUID.randomUUID().toString(),
                    "channelId", dm.id().toString(),
                    "body", "",
                    "attachmentIds", List.of(presign.attachmentId().toString())
            ));
            aliceWs.sendMessage(new TextMessage(frame));

            JsonNode bobMsg = pollForType(bobInbox, "msg.new");
            assertThat(bobMsg).isNotNull();
            JsonNode attachments = bobMsg.get("message").get("attachments");
            assertThat(attachments.size()).isEqualTo(1);
            assertThat(attachments.get(0).get("filename").asString()).isEqualTo("report.pdf");
            assertThat(attachments.get(0).get("status").asString()).isEqualTo("ATTACHED");

            // 3. History endpoint hydrates attachments
            MessagePageResponse history = client().get()
                    .uri("/api/v1/channels/" + dm.id() + "/messages?limit=10")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                    .retrieve()
                    .body(MessagePageResponse.class);
            assertThat(history).isNotNull();
            assertThat(history.items().getFirst().attachments()).hasSize(1);

            // 4. Channel member (Bob) can download; non-member (Charlie) gets 403
            DownloadUrlResponse download = client().get()
                    .uri("/api/v1/attachments/" + presign.attachmentId() + "/download")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                    .retrieve()
                    .body(DownloadUrlResponse.class);
            assertThat(download).isNotNull();
            assertThat(download.downloadUrl()).isEqualTo("http://localhost:9000/presigned-get");

            assertThatThrownBy(() -> client().get()
                    .uri("/api/v1/attachments/" + presign.attachmentId() + "/download")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + charlie.accessToken())
                    .retrieve()
                    .toBodilessEntity())
                    .isInstanceOf(HttpClientErrorException.Forbidden.class);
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
