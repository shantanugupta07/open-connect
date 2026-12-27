package com.openconnect.backend.push.repository;

import com.openconnect.backend.push.domain.DevicePushToken;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DevicePushTokenRepository extends JpaRepository<DevicePushToken, UUID> {

    Optional<DevicePushToken> findByToken(String token);

    List<DevicePushToken> findByUserIdIn(Collection<UUID> userIds);

    void deleteByToken(String token);

    void deleteByUserIdAndToken(UUID userId, String token);
}
