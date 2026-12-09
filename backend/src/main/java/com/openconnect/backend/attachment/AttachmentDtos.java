package com.openconnect.backend.attachment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

public final class AttachmentDtos {

    private AttachmentDtos() {}

    public record PresignUploadRequest(
            @NotBlank @Size(max = 255) String filename,
            @NotBlank @Size(max = 128) String mimeType,
            @Positive int sizeBytes,
            @NotBlank @Pattern(regexp = "^[a-fA-F0-9]{64}$", message = "sha256 must be a 64-character hex string") String sha256
    ) {}

    public record PresignUploadResponse(
            UUID attachmentId,
            String uploadUrl,
            int expiresInSeconds
    ) {}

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

    public record DownloadUrlResponse(
            UUID attachmentId,
            String filename,
            String downloadUrl,
            int expiresInSeconds
    ) {}
}
