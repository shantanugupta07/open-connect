package com.openconnect.backend.auth;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

public final class AuthDtos {

    private AuthDtos() {}

    public record RegisterRequest(
            @NotBlank
            @Size(min = 3, max = 50)
            @Pattern(regexp = "^[a-zA-Z0-9._-]+$", message = "Username may only contain letters, digits, '.', '_', '-'")
            String username,

            @NotBlank
            @Email
            @Size(max = 255)
            String email,

            @NotBlank
            @Size(min = 8, max = 128)
            String password,

            @NotBlank
            @Size(min = 1, max = 100)
            String displayName,

            @Size(max = 255)
            String deviceInfo
    ) {}

    public record LoginRequest(
            @NotBlank
            String identifier,

            @NotBlank
            String password,

            @Size(max = 255)
            String deviceInfo
    ) {}

    public record RefreshRequest(
            @NotBlank
            String refreshToken,

            @Size(max = 255)
            String deviceInfo
    ) {}

    public record LogoutRequest(
            @NotBlank
            String refreshToken
    ) {}

    public record ChangePasswordRequest(
            @NotBlank
            String currentPassword,

            @NotBlank
            @Size(min = 8, max = 128)
            String newPassword,

            @Size(max = 255)
            String deviceInfo
    ) {}

    public record UserResponse(
            UUID id,
            String username,
            String email,
            String displayName,
            String avatarKey,
            Instant createdAt
    ) {
        public static UserResponse from(User user) {
            return new UserResponse(
                    user.getId(),
                    user.getUsername(),
                    user.getEmail(),
                    user.getDisplayName(),
                    user.getAvatarKey(),
                    user.getCreatedAt()
            );
        }
    }

    public record AuthResponse(
            String accessToken,
            long expiresInSeconds,
            String refreshToken,
            UserResponse user
    ) {}

    public record WsTicketResponse(
            String ticket,
            long expiresInSeconds
    ) {}
}
