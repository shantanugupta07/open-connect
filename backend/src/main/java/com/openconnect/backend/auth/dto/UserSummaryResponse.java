package com.openconnect.backend.auth.dto;

import java.util.UUID;

public record UserSummaryResponse(
        UUID id,
        String username,
        String displayName,
        String avatarKey,
        boolean online
) {}
