package com.openconnect.backend.channel.domain;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

@Entity
@Table(name = "channel_members")
@Getter
@Setter
@NoArgsConstructor
public class ChannelMember {

    @EmbeddedId
    private ChannelMemberId id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private ChannelRole role = ChannelRole.MEMBER;

    @Column(name = "last_read_message_id")
    private UUID lastReadMessageId;

    @Column(name = "archived_at")
    private Instant archivedAt;

    @Column(name = "cleared_before_id")
    private UUID clearedBeforeId;

    @Column(nullable = false)
    private boolean hidden = false;

    @Column(name = "joined_at", nullable = false, updatable = false)
    private Instant joinedAt;

    public ChannelMember(UUID channelId, UUID userId, ChannelRole role) {
        this.id = new ChannelMemberId(channelId, userId);
        this.role = role;
    }

    @PrePersist
    void onCreate() {
        this.joinedAt = Instant.now();
    }
}
