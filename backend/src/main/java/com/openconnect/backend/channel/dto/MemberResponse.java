package com.openconnect.backend.channel.dto;

import com.openconnect.backend.channel.domain.ChannelRole;
import java.time.Instant;
import java.util.UUID;

public record MemberResponse(
        UUID userId,
        String username,
        String displayName,
        String avatarKey,
        ChannelRole role,
        boolean online,
        Instant joinedAt
) {}
