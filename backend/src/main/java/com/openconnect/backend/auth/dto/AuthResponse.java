package com.openconnect.backend.auth.dto;

public record AuthResponse(
        String accessToken,
        long expiresInSeconds,
        String refreshToken,
        UserResponse user
) {}
