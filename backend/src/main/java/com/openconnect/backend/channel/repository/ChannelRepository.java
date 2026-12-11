package com.openconnect.backend.channel.repository;

import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ChannelRepository extends JpaRepository<Channel, UUID> {

    Optional<Channel> findByDmPairKey(String dmPairKey);

    List<Channel> findByTypeOrderByNameAsc(ChannelType type);

    @Query("""
            SELECT c FROM Channel c
            JOIN ChannelMember cm ON cm.id.channelId = c.id
            WHERE cm.id.userId = :userId AND cm.hidden = false
            ORDER BY c.updatedAt DESC
            """)
    List<Channel> findAllForUser(UUID userId);
}
