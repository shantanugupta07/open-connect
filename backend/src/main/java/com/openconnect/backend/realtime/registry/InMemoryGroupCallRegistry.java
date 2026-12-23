package com.openconnect.backend.realtime.registry;

import com.openconnect.backend.realtime.protocol.GroupCallEvents.ActiveRoomSummary;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.RoomParticipantInfo;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * In-memory registry of active multi-user call rooms (one room per channel, max 8 participants).
 */
@Component
public class InMemoryGroupCallRegistry {

    public static final int MAX_PARTICIPANTS = 8;

    public static final class Participant {
        private final UUID userId;
        private final String username;
        private final String displayName;
        private volatile String sessionId;
        private volatile boolean muted;
        private volatile boolean videoEnabled;
        private volatile boolean screenSharing;
        private final Instant joinedAt;

        public Participant(
                UUID userId,
                String username,
                String displayName,
                String sessionId,
                boolean muted,
                boolean videoEnabled,
                boolean screenSharing
        ) {
            this.userId = userId;
            this.username = username;
            this.displayName = displayName;
            this.sessionId = sessionId;
            this.muted = muted;
            this.videoEnabled = videoEnabled;
            this.screenSharing = screenSharing;
            this.joinedAt = Instant.now();
        }

        public UUID getUserId() { return userId; }
        public String getUsername() { return username; }
        public String getDisplayName() { return displayName; }
        public String getSessionId() { return sessionId; }
        public boolean isMuted() { return muted; }
        public boolean isVideoEnabled() { return videoEnabled; }
        public boolean isScreenSharing() { return screenSharing; }
        public Instant getJoinedAt() { return joinedAt; }

        public void setSessionId(String sessionId) { this.sessionId = sessionId; }
        public void updateMedia(boolean muted, boolean videoEnabled, boolean screenSharing) {
            this.muted = muted;
            this.videoEnabled = videoEnabled;
            this.screenSharing = screenSharing;
        }

        public RoomParticipantInfo toInfo() {
            return new RoomParticipantInfo(userId, username, displayName, muted, videoEnabled, screenSharing);
        }
    }

    public static final class GroupCallRoom {
        private final UUID roomId;
        private final UUID channelId;
        private volatile String mediaType;
        private final Instant createdAt;
        private final Map<UUID, Participant> participants = new LinkedHashMap<>();

        public GroupCallRoom(UUID roomId, UUID channelId, String mediaType) {
            this.roomId = roomId;
            this.channelId = channelId;
            this.mediaType = mediaType;
            this.createdAt = Instant.now();
        }

        public UUID getRoomId() { return roomId; }
        public UUID getChannelId() { return channelId; }
        public String getMediaType() { return mediaType; }
        public Instant getCreatedAt() { return createdAt; }

        public synchronized List<RoomParticipantInfo> snapshotParticipants() {
            return participants.values().stream().map(Participant::toInfo).toList();
        }

        public synchronized Set<UUID> participantUserIds() {
            return Set.copyOf(participants.keySet());
        }

        public synchronized int size() {
            return participants.size();
        }

        public synchronized boolean contains(UUID userId) {
            return participants.containsKey(userId);
        }

        public synchronized Optional<Participant> getParticipant(UUID userId) {
            return Optional.ofNullable(participants.get(userId));
        }

        public synchronized ActiveRoomSummary toSummary() {
            return new ActiveRoomSummary(channelId, roomId, participants.size(), mediaType);
        }
    }

    public record JoinOutcome(
            boolean joined,
            boolean roomFull,
            GroupCallRoom room,
            Participant participant,
            List<RoomParticipantInfo> allParticipants
    ) {}

    public record LeaveOutcome(
            UUID roomId,
            UUID channelId,
            String mediaType,
            int remainingCount,
            Set<UUID> remainingUserIds
    ) {}

    private final ConcurrentHashMap<UUID, GroupCallRoom> roomsByChannel = new ConcurrentHashMap<>();

    public synchronized GroupCallRoom ensureRoom(UUID channelId, String mediaType) {
        return roomsByChannel.computeIfAbsent(
                channelId,
                cid -> new GroupCallRoom(UUID.randomUUID(), cid, mediaType)
        );
    }

    public synchronized JoinOutcome joinRoom(
            UUID channelId,
            String mediaType,
            UUID userId,
            String username,
            String displayName,
            String sessionId,
            boolean muted,
            boolean videoEnabled
    ) {
        GroupCallRoom room = roomsByChannel.computeIfAbsent(
                channelId,
                cid -> new GroupCallRoom(UUID.randomUUID(), cid, mediaType)
        );

        synchronized (room) {
            Participant existing = room.participants.get(userId);
            if (existing != null) {
                existing.setSessionId(sessionId);
                existing.updateMedia(muted, videoEnabled, false);
                return new JoinOutcome(true, false, room, existing, room.snapshotParticipants());
            }

            if (room.participants.size() >= MAX_PARTICIPANTS) {
                return new JoinOutcome(false, true, room, null, room.snapshotParticipants());
            }

            if ("VIDEO".equalsIgnoreCase(mediaType)) {
                room.mediaType = "VIDEO";
            }

            Participant added = new Participant(
                    userId, username, displayName, sessionId, muted, videoEnabled, false);
            room.participants.put(userId, added);
            return new JoinOutcome(true, false, room, added, room.snapshotParticipants());
        }
    }

    public synchronized Optional<LeaveOutcome> leaveRoom(UUID channelId, UUID userId) {
        GroupCallRoom room = roomsByChannel.get(channelId);
        if (room == null) {
            return Optional.empty();
        }
        synchronized (room) {
            Participant removed = room.participants.remove(userId);
            if (removed == null) {
                return Optional.empty();
            }
            int remaining = room.participants.size();
            Set<UUID> remainingIds = Set.copyOf(room.participants.keySet());
            if (remaining == 0) {
                roomsByChannel.remove(channelId, room);
            }
            return Optional.of(new LeaveOutcome(
                    room.getRoomId(), channelId, room.getMediaType(), remaining, remainingIds));
        }
    }

    public synchronized Optional<GroupCallRoom> updateMedia(
            UUID channelId,
            UUID userId,
            boolean muted,
            boolean videoEnabled,
            boolean screenSharing
    ) {
        GroupCallRoom room = roomsByChannel.get(channelId);
        if (room == null) {
            return Optional.empty();
        }
        synchronized (room) {
            Participant p = room.participants.get(userId);
            if (p == null) {
                return Optional.empty();
            }
            p.updateMedia(muted, videoEnabled, screenSharing);
            if (videoEnabled || screenSharing) {
                room.mediaType = "VIDEO";
            }
            return Optional.of(room);
        }
    }

    public Optional<GroupCallRoom> getRoom(UUID channelId) {
        return Optional.ofNullable(roomsByChannel.get(channelId));
    }

    public List<ActiveRoomSummary> listActiveRooms(Collection<UUID> channelIds) {
        List<ActiveRoomSummary> out = new ArrayList<>();
        for (UUID cid : channelIds) {
            GroupCallRoom room = roomsByChannel.get(cid);
            if (room != null && room.size() > 0) {
                out.add(room.toSummary());
            }
        }
        return out;
    }

    public synchronized List<LeaveOutcome> removeSession(UUID userId, String sessionId) {
        List<LeaveOutcome> affected = new ArrayList<>();
        for (GroupCallRoom room : List.copyOf(roomsByChannel.values())) {
            synchronized (room) {
                Participant p = room.participants.get(userId);
                if (p != null && sessionId.equals(p.getSessionId())) {
                    room.participants.remove(userId);
                    int remaining = room.participants.size();
                    Set<UUID> remainingIds = Set.copyOf(room.participants.keySet());
                    if (remaining == 0) {
                        roomsByChannel.remove(room.getChannelId(), room);
                    }
                    affected.add(new LeaveOutcome(
                            room.getRoomId(), room.getChannelId(), room.getMediaType(), remaining, remainingIds));
                }
            }
        }
        return affected;
    }
}
