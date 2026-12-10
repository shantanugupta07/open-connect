package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;

import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateChannelRequest;
import com.openconnect.backend.channel.ChannelDtos.CreateDmRequest;
import com.openconnect.backend.channel.ChannelDtos.MemberResponse;
import com.openconnect.backend.channel.ChannelRole;
import com.openconnect.backend.channel.ChannelType;
import com.openconnect.backend.message.MessageDtos.MessagePageResponse;
import com.openconnect.backend.message.MessageService;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.web.client.RestClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ChannelLifecycleTest {

    @LocalServerPort
    private int port;

    @Autowired
    private MessageService messageService;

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
    void archiveDeleteDmPerUserAndOwnerHandoffOnLeave() {
        AuthResponse alice = register("lc_alice");
        AuthResponse bob = register("lc_bob");

        // 1. Create DM and send a message
        ChannelSummaryResponse dm = client().post()
                .uri("/api/v1/channels/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateDmRequest(bob.user().id()))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(dm).isNotNull();

        messageService.sendMessage(alice.user().id(), dm.id(), UUID.randomUUID(), null, "Old message before delete", List.of());

        // 2. Alice archives DM
        client().post()
                .uri("/api/v1/channels/" + dm.id() + "/archive")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .toBodilessEntity();

        List<ChannelSummaryResponse> aliceChannels = client().get()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        assertThat(aliceChannels).anyMatch(c -> c.id().equals(dm.id()) && c.archived());

        // 3. Alice deletes DM (per-user clear + hide)
        client().delete()
                .uri("/api/v1/channels/" + dm.id() + "/dm")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .toBodilessEntity();

        aliceChannels = client().get()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        assertThat(aliceChannels).noneMatch(c -> c.id().equals(dm.id()));

        // Bob still sees the DM and the old message intact
        MessagePageResponse bobHistory = client().get()
                .uri("/api/v1/channels/" + dm.id() + "/messages?limit=10")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                .retrieve()
                .body(MessagePageResponse.class);
        assertThat(bobHistory).isNotNull();
        assertThat(bobHistory.items()).hasSize(1);

        // 4. Bob sends a new message -> DM reappears for Alice with ONLY the new message
        messageService.sendMessage(bob.user().id(), dm.id(), UUID.randomUUID(), null, "Fresh message after delete", List.of());

        aliceChannels = client().get()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        assertThat(aliceChannels).anyMatch(c -> c.id().equals(dm.id()) && !c.archived());

        MessagePageResponse aliceHistory = client().get()
                .uri("/api/v1/channels/" + dm.id() + "/messages?limit=10")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .body(MessagePageResponse.class);
        assertThat(aliceHistory).isNotNull();
        assertThat(aliceHistory.items()).hasSize(1);
        assertThat(aliceHistory.items().getFirst().body()).isEqualTo("Fresh message after delete");

        // 5. Private channel Owner leaves -> Bob is promoted to OWNER
        ChannelSummaryResponse priv = client().post()
                .uri("/api/v1/channels")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .body(new CreateChannelRequest(ChannelType.PRIVATE, "secret-" + UUID.randomUUID().toString().substring(0, 6), null, List.of(bob.user().id())))
                .retrieve()
                .body(ChannelSummaryResponse.class);
        assertThat(priv).isNotNull();

        client().delete()
                .uri("/api/v1/channels/" + priv.id() + "/members/" + alice.user().id())
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                .retrieve()
                .toBodilessEntity();

        List<MemberResponse> remaining = client().get()
                .uri("/api/v1/channels/" + priv.id() + "/members")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken())
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        assertThat(remaining).hasSize(1);
        assertThat(remaining.getFirst().userId()).isEqualTo(bob.user().id());
        assertThat(remaining.getFirst().role()).isEqualTo(ChannelRole.OWNER);
    }
}
