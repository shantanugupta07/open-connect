package com.openconnect.backend.message.domain;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

@Entity
@Table(name = "message_reactions")
@Getter
@Setter
@NoArgsConstructor
public class MessageReaction {

    @EmbeddedId
    private MessageReactionId id;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    public MessageReaction(UUID messageId, UUID userId, String emoji) {
        this.id = new MessageReactionId(messageId, userId, emoji);
    }

    @PrePersist
    void onCreate() {
        this.createdAt = Instant.now();
    }
}
