package com.openconnect.backend.attachment.web;

import com.openconnect.backend.attachment.dto.AttachmentResponse;
import com.openconnect.backend.attachment.dto.DownloadUrlResponse;
import com.openconnect.backend.attachment.dto.PresignUploadRequest;
import com.openconnect.backend.attachment.dto.PresignUploadResponse;
import com.openconnect.backend.attachment.service.AttachmentService;
import com.openconnect.backend.auth.domain.AuthenticatedUser;
import jakarta.validation.Valid;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/attachments")
@RequiredArgsConstructor
public class AttachmentController {

    private final AttachmentService attachmentService;

    @PostMapping("/presign")
    @ResponseStatus(HttpStatus.CREATED)
    public PresignUploadResponse presignUpload(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody PresignUploadRequest request
    ) {
        return attachmentService.presignUpload(user.id(), request);
    }

    @PostMapping("/{attachmentId}/complete")
    public AttachmentResponse completeUpload(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID attachmentId
    ) {
        return attachmentService.completeUpload(user.id(), attachmentId);
    }

    @GetMapping("/{attachmentId}/download")
    public DownloadUrlResponse getDownloadUrl(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID attachmentId
    ) {
        return attachmentService.getDownloadUrl(user.id(), attachmentId);
    }
}
