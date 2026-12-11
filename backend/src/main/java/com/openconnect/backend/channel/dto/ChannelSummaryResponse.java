package com.openconnect.backend.channel.dto;

import com.openconnect.backend.auth.dto.UserSummaryResponse;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelType;
import java.time.Instant;
import java.util.UUID;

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
) {
    public static ChannelSummaryResponse from(
            Channel channel,
            long unreadCount,
            boolean archived,
            UserSummaryResponse dmPeer
    ) {
        String resolvedName = (channel.getType() == ChannelType.DM && dmPeer != null)
                ? dmPeer.displayName()
                : channel.getName();
        return new ChannelSummaryResponse(
                channel.getId(),
                channel.getType(),
                resolvedName,
                channel.getDescription(),
                channel.getCreatedBy(),
                unreadCount,
                archived,
                dmPeer,
                channel.getCreatedAt(),
                channel.getUpdatedAt()
        );
    }
}
