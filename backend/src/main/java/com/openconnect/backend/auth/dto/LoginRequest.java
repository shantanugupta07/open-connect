package com.openconnect.backend.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record LoginRequest(
        @NotBlank String identifier,
        @NotBlank String password,
        @Size(max = 255) String deviceInfo
) {}
