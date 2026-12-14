package com.openconnect.backend.attachment.dto;

import com.openconnect.backend.attachment.domain.Attachment;
import com.openconnect.backend.attachment.domain.AttachmentStatus;
import java.time.Instant;
import java.util.UUID;

public record AttachmentResponse(
        UUID id,
        String filename,
        String mimeType,
        int sizeBytes,
        String sha256,
        AttachmentStatus status,
        Instant createdAt
) {
    public static AttachmentResponse from(Attachment a) {
        return new AttachmentResponse(
                a.getId(),
                a.getFilename(),
                a.getMimeType(),
                a.getSizeBytes(),
                a.getSha256(),
                a.getStatus(),
                a.getCreatedAt()
        );
    }
}
