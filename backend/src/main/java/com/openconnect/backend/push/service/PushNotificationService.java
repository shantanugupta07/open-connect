package com.openconnect.backend.push.service;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.push.domain.DevicePushToken;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.interfaces.ECPrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Asynchronous remote push dispatcher supporting APNs (HTTP/2 .p8 JWT) and FCM (HTTP v1).
 * Gracefully no-ops when provider credentials are not configured in local dev.
 */
@Service
public class PushNotificationService {

    private static final Logger log = LoggerFactory.getLogger(PushNotificationService.class);

    private final PushTokenService pushTokenService;
    private final UserRepository userRepository;
    private final ObjectMapper objectMapper;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final HttpClient httpClient = HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_2)
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    private final String apnsKeyPath;
    private final String apnsKeyId;
    private final String apnsTeamId;
    private final String apnsBundleId;
    private final boolean apnsSandbox;
    private final String fcmProjectId;
    private final String fcmAccessToken;

    private volatile String cachedApnsJwt;
    private volatile Instant cachedApnsJwtExpiry = Instant.EPOCH;

    public PushNotificationService(
            PushTokenService pushTokenService,
            UserRepository userRepository,
            ObjectMapper objectMapper,
            @Value("${app.push.apns-key-path:}") String apnsKeyPath,
            @Value("${app.push.apns-key-id:}") String apnsKeyId,
            @Value("${app.push.apns-team-id:}") String apnsTeamId,
            @Value("${app.push.apns-bundle-id:com.openconnect.mobile}") String apnsBundleId,
            @Value("${app.push.apns-sandbox:true}") boolean apnsSandbox,
            @Value("${app.push.fcm-project-id:}") String fcmProjectId,
            @Value("${app.push.fcm-access-token:}") String fcmAccessToken
    ) {
        this.pushTokenService = pushTokenService;
        this.userRepository = userRepository;
        this.objectMapper = objectMapper;
        this.apnsKeyPath = apnsKeyPath;
        this.apnsKeyId = apnsKeyId;
        this.apnsTeamId = apnsTeamId;
        this.apnsBundleId = apnsBundleId;
        this.apnsSandbox = apnsSandbox;
        this.fcmProjectId = fcmProjectId;
        this.fcmAccessToken = fcmAccessToken;
    }

    public void notifyNewMessage(
            Collection<UUID> recipientUserIds,
            UUID senderId,
            UUID channelId,
            String body
    ) {
        List<UUID> targets = recipientUserIds.stream()
                .filter(id -> !id.equals(senderId))
                .toList();
        if (targets.isEmpty()) {
            return;
        }
        executor.execute(() -> {
            try {
                List<DevicePushToken> tokens = pushTokenService.findTokensForUsers(targets);
                if (tokens.isEmpty()) {
                    return;
                }
                String senderName = userRepository.findById(senderId)
                        .map(User::getDisplayName)
                        .orElse("Open-Connect");
                String preview = (body == null || body.isBlank()) ? "Sent an attachment" : body;
                if (preview.length() > 140) {
                    preview = preview.substring(0, 137) + "...";
                }
                dispatchToTokens(tokens, senderName, preview, Map.of(
                        "type", "msg.new",
                        "channelId", channelId.toString()
                ));
            } catch (Exception ex) {
                log.debug("[PUSH] Failed dispatching message push: {}", ex.getMessage());
            }
        });
    }

    public void notifyIncomingCall(
            UUID calleeId,
            String callerName,
            UUID channelId,
            String mediaType
    ) {
        executor.execute(() -> {
            try {
                List<DevicePushToken> tokens = pushTokenService.findTokensForUsers(List.of(calleeId));
                if (tokens.isEmpty()) {
                    return;
                }
                String title = "VIDEO".equalsIgnoreCase(mediaType)
                        ? "Incoming Video Call"
                        : "Incoming Voice Call";
                dispatchToTokens(tokens, title, callerName + " is calling...", Map.of(
                        "type", "call.incoming",
                        "channelId", channelId.toString(),
                        "mediaType", mediaType
                ));
            } catch (Exception ex) {
                log.debug("[PUSH] Failed dispatching call push: {}", ex.getMessage());
            }
        });
    }

    private void dispatchToTokens(
            List<DevicePushToken> tokens,
            String title,
            String body,
            Map<String, String> data
    ) {
        for (DevicePushToken deviceToken : tokens) {
            if ("FCM".equals(deviceToken.getTokenType())) {
                sendFcm(deviceToken.getToken(), title, body, data);
            } else if ("APNS".equals(deviceToken.getTokenType()) || "APNS_VOIP".equals(deviceToken.getTokenType())) {
                sendApns(deviceToken.getToken(), title, body, data);
            }
        }
    }

    private void sendFcm(String token, String title, String body, Map<String, String> data) {
        if (fcmProjectId.isBlank() || fcmAccessToken.isBlank()) {
            log.debug("[PUSH] FCM not configured; skipping push for token prefix={}", prefix(token));
            return;
        }
        try {
            String url = "https://fcm.googleapis.com/v1/projects/" + fcmProjectId + "/messages:send";
            Map<String, Object> payload = Map.of(
                    "message", Map.of(
                            "token", token,
                            "notification", Map.of("title", title, "body", body),
                            "data", data
                    )
            );
            String json = objectMapper.writeValueAsString(payload);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .header("Authorization", "Bearer " + fcmAccessToken)
                    .header("Content-Type", "application/json")
                    .timeout(Duration.ofSeconds(8))
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 404 || (response.statusCode() == 400 && response.body().contains("UNREGISTERED"))) {
                pushTokenService.deleteStaleToken(token);
            } else if (response.statusCode() >= 400) {
                log.warn("[PUSH] FCM error status={} body={}", response.statusCode(), response.body());
            }
        } catch (Exception ex) {
            log.warn("[PUSH] FCM send failed: {}", ex.getMessage());
        }
    }

    private void sendApns(String token, String title, String body, Map<String, String> data) {
        if (apnsKeyPath.isBlank() || apnsKeyId.isBlank() || apnsTeamId.isBlank()) {
            log.debug("[PUSH] APNs not configured; skipping push for token prefix={}", prefix(token));
            return;
        }
        try {
            String jwt = getOrCreateApnsJwt();
            String host = apnsSandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
            String url = host + "/3/device/" + token;
            Map<String, Object> aps = Map.of(
                    "alert", Map.of("title", title, "body", body),
                    "sound", "default"
            );
            Map<String, Object> payload = Map.of("aps", aps, "data", data);
            String json = objectMapper.writeValueAsString(payload);

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .header("authorization", "bearer " + jwt)
                    .header("apns-topic", apnsBundleId)
                    .header("apns-push-type", "alert")
                    .header("content-type", "application/json")
                    .timeout(Duration.ofSeconds(8))
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 410 || (response.statusCode() == 400 && response.body().contains("BadDeviceToken"))) {
                pushTokenService.deleteStaleToken(token);
            } else if (response.statusCode() >= 400) {
                log.warn("[PUSH] APNs error status={} body={}", response.statusCode(), response.body());
            }
        } catch (Exception ex) {
            log.warn("[PUSH] APNs send failed: {}", ex.getMessage());
        }
    }

    private synchronized String getOrCreateApnsJwt() throws Exception {
        if (cachedApnsJwt != null && Instant.now().isBefore(cachedApnsJwtExpiry)) {
            return cachedApnsJwt;
        }
        String pem = Files.readString(Path.of(apnsKeyPath))
                .replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", "")
                .replaceAll("\\s+", "");
        byte[] keyBytes = Base64.getDecoder().decode(pem);
        ECPrivateKey privateKey = (ECPrivateKey) KeyFactory.getInstance("EC")
                .generatePrivate(new PKCS8EncodedKeySpec(keyBytes));

        Instant now = Instant.now();
        cachedApnsJwt = JWT.create()
                .withKeyId(apnsKeyId)
                .withIssuer(apnsTeamId)
                .withIssuedAt(Date.from(now))
                .sign(Algorithm.ECDSA256(null, privateKey));
        cachedApnsJwtExpiry = now.plusSeconds(45 * 60);
        return cachedApnsJwt;
    }

    private static String prefix(String token) {
        return token.length() > 8 ? token.substring(0, 8) : token;
    }
}
