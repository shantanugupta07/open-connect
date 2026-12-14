package com.openconnect.backend.attachment.repository;

import com.openconnect.backend.attachment.domain.Attachment;
import com.openconnect.backend.attachment.domain.AttachmentStatus;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AttachmentRepository extends JpaRepository<Attachment, UUID> {

    List<Attachment> findByMessageIdInOrderByIdAsc(Collection<UUID> messageIds);

    List<Attachment> findByIdInAndUploaderId(Collection<UUID> ids, UUID uploaderId);

    List<Attachment> findByStatusInAndCreatedAtBefore(Collection<AttachmentStatus> statuses, Instant cutoff);
}
