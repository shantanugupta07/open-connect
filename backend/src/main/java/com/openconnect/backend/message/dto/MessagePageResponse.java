package com.openconnect.backend.message.dto;

import java.util.List;
import java.util.UUID;

public record MessagePageResponse(
        List<MessageResponse> items,
        boolean hasMore,
        UUID nextCursor
) {}
