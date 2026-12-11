package com.openconnect.backend.message.repository;

import com.openconnect.backend.message.domain.MessageReaction;
import com.openconnect.backend.message.domain.MessageReactionId;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MessageReactionRepository extends JpaRepository<MessageReaction, MessageReactionId> {
    List<MessageReaction> findByIdMessageIdOrderByCreatedAtAsc(UUID messageId);
    List<MessageReaction> findByIdMessageIdInOrderByCreatedAtAsc(Collection<UUID> messageIds);
}
