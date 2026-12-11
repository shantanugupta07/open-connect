package com.openconnect.backend.attachment.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

public record PresignUploadRequest(
        @NotBlank @Size(max = 255) String filename,
        @NotBlank @Size(max = 128) String mimeType,
        @Positive int sizeBytes,
        @NotBlank @Pattern(regexp = "^[a-fA-F0-9]{64}$", message = "sha256 must be a 64-character hex string") String sha256
) {}
