package com.openconnect.backend.realtime.registry;

import java.util.Collection;
import java.util.UUID;

public interface EventBroadcaster {
    void sendToUser(UUID userId, Object event);
    void sendToUsers(Collection<UUID> userIds, Object event);
}
