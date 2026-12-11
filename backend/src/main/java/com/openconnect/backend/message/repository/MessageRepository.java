package com.openconnect.backend.message.repository;

import com.openconnect.backend.message.domain.Message;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface MessageRepository extends JpaRepository<Message, UUID> {

    Optional<Message> findBySenderIdAndClientMsgId(UUID senderId, UUID clientMsgId);

    @Query("""
            SELECT m FROM Message m
            WHERE m.channelId = :channelId AND m.deletedAt IS NULL
            ORDER BY m.id DESC
            """)
    List<Message> findLatest(UUID channelId, Pageable pageable);

    @Query("""
            SELECT m FROM Message m
            WHERE m.channelId = :channelId AND m.deletedAt IS NULL AND m.id > :cutoffId
            ORDER BY m.id DESC
            """)
    List<Message> findLatestAfterCutoff(UUID channelId, UUID cutoffId, Pageable pageable);

    @Query("""
            SELECT m FROM Message m
            WHERE m.channelId = :channelId AND m.deletedAt IS NULL AND m.id < :beforeId
            ORDER BY m.id DESC
            """)
    List<Message> findBefore(UUID channelId, UUID beforeId, Pageable pageable);

    @Query("""
            SELECT m FROM Message m
            WHERE m.channelId = :channelId AND m.deletedAt IS NULL AND m.id < :beforeId AND m.id > :cutoffId
            ORDER BY m.id DESC
            """)
    List<Message> findBeforeAfterCutoff(UUID channelId, UUID beforeId, UUID cutoffId, Pageable pageable);

    @Query("""
            SELECT m FROM Message m
            WHERE m.channelId = :channelId AND m.deletedAt IS NULL AND m.id > :afterId
            ORDER BY m.id ASC
            """)
    List<Message> findAfter(UUID channelId, UUID afterId, Pageable pageable);

    @Query(value = """
            SELECT m.*
            FROM messages m
            JOIN channel_members cm
              ON cm.channel_id = m.channel_id AND cm.user_id = :userId
            WHERE m.deleted_at IS NULL
              AND cm.hidden = FALSE
              AND (cm.cleared_before_id IS NULL OR m.id > cm.cleared_before_id)
              AND (CAST(:channelId AS uuid) IS NULL OR m.channel_id = CAST(:channelId AS uuid))
              AND m.search_vector @@ websearch_to_tsquery('english', :query)
            ORDER BY ts_rank(m.search_vector, websearch_to_tsquery('english', :query)) DESC, m.id DESC
            LIMIT :limit
            """, nativeQuery = true)
    List<Message> searchFullText(UUID userId, UUID channelId, String query, int limit);
}
