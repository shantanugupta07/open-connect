package com.openconnect.backend.attachment.dto;

import java.util.UUID;

public record DownloadUrlResponse(
        UUID attachmentId,
        String filename,
        String downloadUrl,
        int expiresInSeconds
) {}
