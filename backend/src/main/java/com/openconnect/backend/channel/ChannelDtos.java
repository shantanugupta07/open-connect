package com.openconnect.backend.channel;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class ChannelDtos {

    private ChannelDtos() {}

    public record CreateChannelRequest(
            @NotNull ChannelType type,
            @NotBlank @Size(min = 1, max = 100) String name,
            @Size(max = 500) String description,
            List<UUID> memberIds
    ) {}

    public record CreateDmRequest(
            @NotNull UUID targetUserId
    ) {}

    public record AddMembersRequest(
            @NotEmpty List<UUID> userIds
    ) {}

    public record ChannelSummaryResponse(
            UUID id,
            ChannelType type,
            String name,
            String description,
            UUID createdBy,
            long unreadCount,
            boolean archived,
            UserSummaryResponse dmPeer,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record MemberResponse(
            UUID userId,
            String username,
            String displayName,
            String avatarKey,
            ChannelRole role,
            boolean online,
            Instant joinedAt
    ) {}

    public record UserSummaryResponse(
            UUID id,
            String username,
            String displayName,
            String avatarKey,
            boolean online
    ) {}
}
