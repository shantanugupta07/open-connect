package com.openconnect.backend.auth.service;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.dto.UserSummaryResponse;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.realtime.registry.PresenceStore;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class UserSearchService {

    private final UserRepository userRepository;
    private final PresenceStore presenceStore;

    @Transactional(readOnly = true)
    public List<UserSummaryResponse> searchUsers(String query) {
        String q = query == null ? "" : query.trim();
        if (q.isEmpty()) {
            return List.of();
        }
        List<User> users = userRepository
                .findTop20ByUsernameContainingIgnoreCaseOrDisplayNameContainingIgnoreCaseOrderByUsernameAsc(q, q);
        Set<UUID> online = presenceStore.getOnlineUsers(users.stream().map(User::getId).toList());
        return users.stream()
                .map(u -> new UserSummaryResponse(
                        u.getId(), u.getUsername(), u.getDisplayName(), u.getAvatarKey(), online.contains(u.getId())))
                .toList();
    }
}
