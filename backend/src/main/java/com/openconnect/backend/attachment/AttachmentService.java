package com.openconnect.backend.attachment;

import com.openconnect.backend.attachment.AttachmentDtos.AttachmentResponse;
import com.openconnect.backend.attachment.AttachmentDtos.DownloadUrlResponse;
import com.openconnect.backend.attachment.AttachmentDtos.PresignUploadRequest;
import com.openconnect.backend.attachment.AttachmentDtos.PresignUploadResponse;
import com.openconnect.backend.channel.ChannelService;
import com.openconnect.backend.config.ApiException;
import com.openconnect.backend.message.Message;
import com.openconnect.backend.message.MessageRepository;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AttachmentService {

    private static final Logger log = LoggerFactory.getLogger(AttachmentService.class);
    private static final int PRESIGN_TTL_SECONDS = 300;
    private static final int MAX_HEADER_INSPECT_BYTES = 512;
    private static final int MAX_ATTACHMENTS_PER_MESSAGE = 5;
    private static final DateTimeFormatter KEY_DATE_FMT = DateTimeFormatter.ofPattern("yyyy/MM").withZone(ZoneOffset.UTC);

    private final AttachmentRepository attachmentRepository;
    private final StorageClient storageClient;
    private final FileValidator fileValidator;
    private final MessageRepository messageRepository;
    private final ChannelService channelService;

    public AttachmentService(
            AttachmentRepository attachmentRepository,
            StorageClient storageClient,
            FileValidator fileValidator,
            MessageRepository messageRepository,
            ChannelService channelService
    ) {
        this.attachmentRepository = attachmentRepository;
        this.storageClient = storageClient;
        this.fileValidator = fileValidator;
        this.messageRepository = messageRepository;
        this.channelService = channelService;
    }

    @Transactional
    public PresignUploadResponse presignUpload(UUID uploaderId, PresignUploadRequest request) {
        fileValidator.validateSize(request.sizeBytes());
        String mimeType = fileValidator.validateAndNormalizeMime(request.mimeType());
        String filename = fileValidator.sanitizeFilename(request.filename());

        Attachment attachment = new Attachment();
        attachment.setUploaderId(uploaderId);
        attachment.setFilename(filename);
        attachment.setMimeType(mimeType);
        attachment.setSizeBytes(request.sizeBytes());
        attachment.setSha256(request.sha256().toLowerCase());
        attachment.setStatus(AttachmentStatus.PENDING);
        // Temporary unique placeholder until UUIDv7 ID is generated on save
        String keyPrefix = KEY_DATE_FMT.format(Instant.now());
        attachment.setStorageKey(keyPrefix + "/" + UUID.randomUUID());

        attachment = attachmentRepository.save(attachment);
        String uploadUrl = storageClient.presignUpload(attachment.getStorageKey(), PRESIGN_TTL_SECONDS);

        return new PresignUploadResponse(attachment.getId(), uploadUrl, PRESIGN_TTL_SECONDS);
    }

    @Transactional(noRollbackFor = ApiException.class)
    public AttachmentResponse completeUpload(UUID uploaderId, UUID attachmentId) {
        Attachment attachment = attachmentRepository.findById(attachmentId)
                .orElseThrow(() -> ApiException.notFound("ATTACHMENT_NOT_FOUND", "Attachment not found"));

        if (!attachment.getUploaderId().equals(uploaderId)) {
            throw ApiException.forbidden("NOT_UPLOADER", "You can only finalize your own uploads");
        }
        if (attachment.getStatus() == AttachmentStatus.READY || attachment.getStatus() == AttachmentStatus.ATTACHED) {
            return AttachmentResponse.from(attachment);
        }

        StorageClient.StoredObjectInfo info = storageClient.statAndReadHeader(
                attachment.getStorageKey(), MAX_HEADER_INSPECT_BYTES);

        try {
            fileValidator.validateSize(info.sizeBytes());
            fileValidator.validateMagicBytes(attachment.getMimeType(), info.headerBytes());
        } catch (ApiException ex) {
            // Immediately purge rejected/tampered object from storage & DB
            storageClient.deleteObject(attachment.getStorageKey());
            attachmentRepository.delete(attachment);
            throw ex;
        }

        attachment.setSizeBytes((int) info.sizeBytes());
        attachment.setStatus(AttachmentStatus.READY);
        attachment = attachmentRepository.save(attachment);
        return AttachmentResponse.from(attachment);
    }

    @Transactional(readOnly = true)
    public DownloadUrlResponse getDownloadUrl(UUID requesterId, UUID attachmentId) {
        Attachment attachment = attachmentRepository.findById(attachmentId)
                .orElseThrow(() -> ApiException.notFound("ATTACHMENT_NOT_FOUND", "Attachment not found"));

        if (attachment.getStatus() != AttachmentStatus.ATTACHED || attachment.getMessageId() == null) {
            if (!attachment.getUploaderId().equals(requesterId)) {
                throw ApiException.forbidden("ATTACHMENT_NOT_ACCESSIBLE", "Attachment is not available");
            }
        } else {
            Message message = messageRepository.findById(attachment.getMessageId())
                    .orElseThrow(() -> ApiException.notFound("MESSAGE_NOT_FOUND", "Associated message not found"));
            if (message.isDeleted()) {
                throw ApiException.notFound("MESSAGE_DELETED", "Associated message has been deleted");
            }
            channelService.requireMember(message.getChannelId(), requesterId);
        }

        String downloadUrl = storageClient.presignDownload(
                attachment.getStorageKey(), attachment.getFilename(), PRESIGN_TTL_SECONDS);
        return new DownloadUrlResponse(attachment.getId(), attachment.getFilename(), downloadUrl, PRESIGN_TTL_SECONDS);
    }

    @Transactional
    public List<AttachmentResponse> attachToMessage(UUID uploaderId, UUID messageId, List<UUID> attachmentIds) {
        if (attachmentIds == null || attachmentIds.isEmpty()) {
            return List.of();
        }
        LinkedHashSet<UUID> uniqueIds = new LinkedHashSet<>(attachmentIds);
        if (uniqueIds.size() > MAX_ATTACHMENTS_PER_MESSAGE) {
            throw ApiException.badRequest("TOO_MANY_ATTACHMENTS",
                    "A message may contain at most " + MAX_ATTACHMENTS_PER_MESSAGE + " attachments");
        }

        List<Attachment> found = attachmentRepository.findByIdInAndUploaderId(uniqueIds, uploaderId);
        if (found.size() != uniqueIds.size()) {
            throw ApiException.badRequest("INVALID_ATTACHMENTS",
                    "One or more attachments do not exist or do not belong to you");
        }

        List<Attachment> toSave = new ArrayList<>(found.size());
        for (Attachment att : found) {
            if (att.getStatus() == AttachmentStatus.ATTACHED && messageId.equals(att.getMessageId())) {
                toSave.add(att);
                continue;
            }
            if (att.getStatus() != AttachmentStatus.READY) {
                throw ApiException.badRequest("ATTACHMENT_NOT_READY",
                        "Attachment " + att.getId() + " is not ready to be sent");
            }
            att.setMessageId(messageId);
            att.setStatus(AttachmentStatus.ATTACHED);
            toSave.add(att);
        }

        return attachmentRepository.saveAll(toSave).stream()
                .map(AttachmentResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public Map<UUID, List<AttachmentResponse>> findByMessageIds(Collection<UUID> messageIds) {
        if (messageIds == null || messageIds.isEmpty()) {
            return Map.of();
        }
        return attachmentRepository.findByMessageIdInOrderByIdAsc(messageIds).stream()
                .collect(Collectors.groupingBy(
                        Attachment::getMessageId,
                        Collectors.mapping(AttachmentResponse::from, Collectors.toList())
                ));
    }

    @Scheduled(fixedDelay = 3_600_000)
    @Transactional
    public void cleanupOrphans() {
        Instant cutoff = Instant.now().minus(2, ChronoUnit.HOURS);
        List<Attachment> orphans = attachmentRepository.findByStatusInAndCreatedAtBefore(
                List.of(AttachmentStatus.PENDING, AttachmentStatus.READY), cutoff);
        if (orphans.isEmpty()) {
            return;
        }
        for (Attachment orphan : orphans) {
            storageClient.deleteObject(orphan.getStorageKey());
        }
        attachmentRepository.deleteAll(orphans);
        log.info("Cleaned up {} orphaned attachment(s)", orphans.size());
    }
}
