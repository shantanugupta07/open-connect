package com.openconnect.backend.message.dto;

import java.util.List;
import java.util.UUID;

public record ReactionUpdateResult(
        UUID messageId,
        UUID channelId,
        List<ReactionSummary> reactions
) {}
