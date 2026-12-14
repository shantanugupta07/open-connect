package com.openconnect.backend.channel.repository;

import com.openconnect.backend.channel.domain.ChannelMember;
import com.openconnect.backend.channel.domain.ChannelMemberId;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface ChannelMemberRepository extends JpaRepository<ChannelMember, ChannelMemberId> {

    boolean existsByIdChannelIdAndIdUserId(UUID channelId, UUID userId);

    Optional<ChannelMember> findByIdChannelIdAndIdUserId(UUID channelId, UUID userId);

    List<ChannelMember> findByIdChannelId(UUID channelId);

    List<ChannelMember> findByIdChannelIdOrderByJoinedAtAsc(UUID channelId);

    List<ChannelMember> findByIdUserIdAndHiddenFalse(UUID userId);

    @Query("SELECT cm.id.userId FROM ChannelMember cm WHERE cm.id.channelId = :channelId")
    List<UUID> findUserIdsByChannelId(UUID channelId);

    @Query("""
            SELECT DISTINCT cm2.id.userId FROM ChannelMember cm1
            JOIN ChannelMember cm2 ON cm1.id.channelId = cm2.id.channelId
            WHERE cm1.id.userId = :userId AND cm2.id.userId <> :userId
            """)
    Set<UUID> findPeerUserIds(UUID userId);

    @Query(value = """
            SELECT cm.channel_id AS channelId, COUNT(m.id) AS unreadCount
            FROM channel_members cm
            LEFT JOIN messages m
              ON m.channel_id = cm.channel_id
             AND m.deleted_at IS NULL
             AND m.sender_id <> cm.user_id
             AND (cm.last_read_message_id IS NULL OR m.id > cm.last_read_message_id)
             AND (cm.cleared_before_id IS NULL OR m.id > cm.cleared_before_id)
            WHERE cm.user_id = :userId AND cm.hidden = FALSE
            GROUP BY cm.channel_id
            """, nativeQuery = true)
    List<UnreadCountProjection> countUnreadsForUser(UUID userId);

    @Modifying
    @Query(value = """
            UPDATE channel_members
            SET last_read_message_id = :messageId
            WHERE channel_id = :channelId
              AND user_id = :userId
              AND (last_read_message_id IS NULL OR last_read_message_id < :messageId)
            """, nativeQuery = true)
    int updateLastReadMonotonic(UUID channelId, UUID userId, UUID messageId);

    @Modifying
    @Query(value = """
            UPDATE channel_members
            SET archived_at = NULL, hidden = FALSE
            WHERE channel_id = :channelId
              AND (archived_at IS NOT NULL OR hidden = TRUE)
            """, nativeQuery = true)
    int restoreAllForChannel(UUID channelId);

    interface UnreadCountProjection {
        UUID getChannelId();
        long getUnreadCount();
    }
}
