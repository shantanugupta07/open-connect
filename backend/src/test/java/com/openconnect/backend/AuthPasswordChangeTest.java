package com.openconnect.backend;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.openconnect.backend.auth.AuthDtos.AuthResponse;
import com.openconnect.backend.auth.AuthDtos.ChangePasswordRequest;
import com.openconnect.backend.auth.AuthDtos.LoginRequest;
import com.openconnect.backend.auth.AuthDtos.RefreshRequest;
import com.openconnect.backend.auth.AuthDtos.RegisterRequest;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpHeaders;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AuthPasswordChangeTest {

    @LocalServerPort
    private int port;

    private RestClient client() {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port)
                .build();
    }

    @Test
    void changePasswordValidatesOldPasswordRevokesSessionsAndUpdatesCredentials() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String username = "pwduser_" + suffix;

        AuthResponse initial = client().post()
                .uri("/api/v1/auth/register")
                .body(new RegisterRequest(username, username + "@example.com", "OldPass123!", "Pwd User", "device-1"))
                .retrieve()
                .body(AuthResponse.class);
        assertThat(initial).isNotNull();

        // 1. Wrong current password -> 400 Bad Request
        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/auth/password")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + initial.accessToken())
                .body(new ChangePasswordRequest("WrongPass!", "NewPass456!", "device-1"))
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.BadRequest.class);

        // 2. Same password -> 400 Bad Request
        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/auth/password")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + initial.accessToken())
                .body(new ChangePasswordRequest("OldPass123!", "OldPass123!", "device-1"))
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.BadRequest.class);

        // 3. Valid change -> 200 OK with rotated tokens
        AuthResponse updated = client().post()
                .uri("/api/v1/auth/password")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + initial.accessToken())
                .body(new ChangePasswordRequest("OldPass123!", "NewPass456!", "device-1"))
                .retrieve()
                .body(AuthResponse.class);
        assertThat(updated).isNotNull();
        assertThat(updated.refreshToken()).isNotEqualTo(initial.refreshToken());

        // 4. Old refresh token is revoked -> 401
        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/auth/refresh")
                .body(new RefreshRequest(initial.refreshToken(), "device-1"))
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.Unauthorized.class);

        // 5. Old password fails login -> 401
        assertThatThrownBy(() -> client().post()
                .uri("/api/v1/auth/login")
                .body(new LoginRequest(username, "OldPass123!", "device-2"))
                .retrieve()
                .toBodilessEntity())
                .isInstanceOf(HttpClientErrorException.Unauthorized.class);

        // 6. New password succeeds login -> 200
        AuthResponse relogin = client().post()
                .uri("/api/v1/auth/login")
                .body(new LoginRequest(username, "NewPass456!", "device-2"))
                .retrieve()
                .body(AuthResponse.class);
        assertThat(relogin).isNotNull();
        assertThat(relogin.user().username()).isEqualTo(username);
    }
}
