package com.openconnect.backend.channel.dto;

import com.openconnect.backend.channel.domain.ChannelType;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

public record CreateChannelRequest(
        @NotNull ChannelType type,
        @NotBlank @Size(min = 1, max = 100) String name,
        @Size(max = 500) String description,
        List<UUID> memberIds
) {}
