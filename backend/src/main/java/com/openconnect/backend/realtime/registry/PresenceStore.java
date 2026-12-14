package com.openconnect.backend.realtime.registry;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;

public interface PresenceStore {
    boolean isOnline(UUID userId);
    Set<UUID> getOnlineUsers(Collection<UUID> userIds);
}
