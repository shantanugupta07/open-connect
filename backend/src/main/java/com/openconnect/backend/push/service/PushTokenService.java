package com.openconnect.backend.push.service;

import com.openconnect.backend.push.domain.DevicePushToken;
import com.openconnect.backend.push.repository.DevicePushTokenRepository;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class PushTokenService {

    private final DevicePushTokenRepository tokenRepository;

    @Transactional
    public void registerToken(
            UUID userId,
            String platform,
            String tokenType,
            String token,
            String deviceInfo
    ) {
        String trimmed = token.trim();
        DevicePushToken entity = tokenRepository.findByToken(trimmed).orElseGet(DevicePushToken::new);
        entity.setUserId(userId);
        entity.setPlatform(platform);
        entity.setTokenType(tokenType);
        entity.setToken(trimmed);
        entity.setDeviceInfo(deviceInfo);
        tokenRepository.save(entity);
    }

    @Transactional
    public void unregisterToken(UUID userId, String token) {
        tokenRepository.deleteByUserIdAndToken(userId, token.trim());
    }

    @Transactional
    public void deleteStaleToken(String token) {
        tokenRepository.deleteByToken(token);
    }

    @Transactional(readOnly = true)
    public List<DevicePushToken> findTokensForUsers(Collection<UUID> userIds) {
        if (userIds == null || userIds.isEmpty()) {
            return List.of();
        }
        return tokenRepository.findByUserIdIn(userIds);
    }
}
