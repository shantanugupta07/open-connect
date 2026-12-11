package com.openconnect.backend.attachment.dto;

import java.util.UUID;

public record PresignUploadResponse(
        UUID attachmentId,
        String uploadUrl,
        int expiresInSeconds
) {}
