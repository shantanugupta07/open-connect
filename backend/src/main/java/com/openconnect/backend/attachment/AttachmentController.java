package com.openconnect.backend.attachment;

import com.openconnect.backend.attachment.AttachmentDtos.AttachmentResponse;
import com.openconnect.backend.attachment.AttachmentDtos.DownloadUrlResponse;
import com.openconnect.backend.attachment.AttachmentDtos.PresignUploadRequest;
import com.openconnect.backend.attachment.AttachmentDtos.PresignUploadResponse;
import com.openconnect.backend.auth.AuthenticatedUser;
import jakarta.validation.Valid;
import java.util.UUID;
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
public class AttachmentController {

    private final AttachmentService attachmentService;

    public AttachmentController(AttachmentService attachmentService) {
        this.attachmentService = attachmentService;
    }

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
