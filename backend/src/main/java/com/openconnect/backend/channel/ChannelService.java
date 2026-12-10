package com.openconnect.backend.channel;

import com.openconnect.backend.auth.User;
import com.openconnect.backend.auth.UserRepository;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateChannelRequest;
import com.openconnect.backend.channel.ChannelDtos.MemberResponse;
import com.openconnect.backend.channel.ChannelDtos.UserSummaryResponse;
import com.openconnect.backend.config.ApiException;
import com.openconnect.backend.realtime.EventBroadcaster;
import com.openconnect.backend.realtime.PresenceStore;
import com.openconnect.backend.realtime.WsProtocol.ChannelSyncEvent;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ChannelService {

    private final ChannelRepository channelRepository;
    private final ChannelMemberRepository memberRepository;
    private final UserRepository userRepository;
    private final PresenceStore presenceStore;
    private final EventBroadcaster eventBroadcaster;

    public ChannelService(
            ChannelRepository channelRepository,
            ChannelMemberRepository memberRepository,
            UserRepository userRepository,
            PresenceStore presenceStore,
            EventBroadcaster eventBroadcaster
    ) {
        this.channelRepository = channelRepository;
        this.memberRepository = memberRepository;
        this.userRepository = userRepository;
        this.presenceStore = presenceStore;
        this.eventBroadcaster = eventBroadcaster;
    }

    @Transactional(readOnly = true)
    public List<ChannelSummaryResponse> listUserChannels(UUID userId) {
        List<Channel> channels = channelRepository.findAllForUser(userId);
        Map<UUID, Long> unreadMap = new HashMap<>();
        for (var row : memberRepository.countUnreadsForUser(userId)) {
            unreadMap.put(row.getChannelId(), row.getUnreadCount());
        }
        Map<UUID, ChannelMember> membershipByChannel = memberRepository.findByIdUserIdAndHiddenFalse(userId).stream()
                .collect(Collectors.toMap(m -> m.getId().getChannelId(), Function.identity()));

        // Batch-resolve DM peer users from dmPairKey ("uuidA:uuidB")
        Map<UUID, UUID> dmPeerIdByChannel = new HashMap<>();
        for (Channel c : channels) {
            if (c.getType() == ChannelType.DM && c.getDmPairKey() != null) {
                UUID peerId = extractDmPeerId(c.getDmPairKey(), userId);
                if (peerId != null) {
                    dmPeerIdByChannel.put(c.getId(), peerId);
                }
            }
        }
        Map<UUID, User> peerUsers = dmPeerIdByChannel.isEmpty()
                ? Map.of()
                : userRepository.findAllById(dmPeerIdByChannel.values()).stream()
                        .collect(Collectors.toMap(User::getId, Function.identity()));
        Set<UUID> onlinePeers = dmPeerIdByChannel.isEmpty()
                ? Set.of()
                : presenceStore.getOnlineUsers(dmPeerIdByChannel.values());

        return channels.stream()
                .map(c -> {
                    UUID peerId = dmPeerIdByChannel.get(c.getId());
                    User peer = peerId != null ? peerUsers.get(peerId) : null;
                    UserSummaryResponse dmPeer = peer != null
                            ? new UserSummaryResponse(
                                    peer.getId(),
                                    peer.getUsername(),
                                    peer.getDisplayName(),
                                    peer.getAvatarKey(),
                                    onlinePeers.contains(peer.getId()))
                            : null;
                    ChannelMember mem = membershipByChannel.get(c.getId());
                    boolean archived = mem != null && mem.getArchivedAt() != null;
                    return toSummary(c, unreadMap.getOrDefault(c.getId(), 0L), archived, dmPeer);
                })
                .toList();
    }

    @Transactional(readOnly = true)
    public List<ChannelSummaryResponse> listPublicChannels() {
        return channelRepository.findByTypeOrderByNameAsc(ChannelType.PUBLIC).stream()
                .map(c -> toSummary(c, 0L, false, null))
                .toList();
    }

    @Transactional
    public ChannelSummaryResponse createChannel(UUID creatorId, CreateChannelRequest request) {
        if (request.type() == ChannelType.DM) {
            throw ApiException.badRequest("USE_DM_ENDPOINT", "Use POST /api/v1/channels/dm to create direct messages");
        }

        Channel channel = new Channel();
        channel.setType(request.type());
        channel.setName(request.name().trim());
        channel.setDescription(request.description() != null ? request.description().trim() : null);
        channel.setCreatedBy(creatorId);
        channel = channelRepository.save(channel);

        memberRepository.save(new ChannelMember(channel.getId(), creatorId, ChannelRole.OWNER));

        if (request.memberIds() != null && !request.memberIds().isEmpty()) {
            Set<UUID> toAdd = new HashSet<>(request.memberIds());
            toAdd.remove(creatorId);
            Set<UUID> added = new HashSet<>();
            for (UUID uid : toAdd) {
                if (userRepository.existsById(uid)) {
                    memberRepository.save(new ChannelMember(channel.getId(), uid, ChannelRole.MEMBER));
                    added.add(uid);
                }
            }
            if (!added.isEmpty()) {
                eventBroadcaster.sendToUsers(added, ChannelSyncEvent.of(channel.getId(), "ADDED"));
            }
        }

        return toSummary(channel, 0L, false, null);
    }

    @Transactional
    public ChannelSummaryResponse getOrCreateDm(UUID userId, UUID targetUserId) {
        if (userId.equals(targetUserId)) {
            throw ApiException.badRequest("INVALID_DM_TARGET", "Cannot create a DM with yourself");
        }
        User targetUser = userRepository.findById(targetUserId)
                .orElseThrow(() -> ApiException.notFound("USER_NOT_FOUND", "Target user not found"));

        String pairKey = buildDmPairKey(userId, targetUserId);
        Channel channel = channelRepository.findByDmPairKey(pairKey).orElseGet(() -> {
            Channel created = new Channel();
            created.setType(ChannelType.DM);
            created.setDmPairKey(pairKey);
            created.setCreatedBy(userId);
            Channel saved = channelRepository.save(created);
            memberRepository.save(new ChannelMember(saved.getId(), userId, ChannelRole.MEMBER));
            memberRepository.save(new ChannelMember(saved.getId(), targetUserId, ChannelRole.MEMBER));
            return saved;
        });

        // If user previously archived or deleted this DM, bring it back cleanly
        memberRepository.findByIdChannelIdAndIdUserId(channel.getId(), userId).ifPresent(m -> {
            if (m.isHidden() || m.getArchivedAt() != null) {
                m.setHidden(false);
                m.setArchivedAt(null);
                memberRepository.save(m);
            }
        });

        UserSummaryResponse dmPeer = new UserSummaryResponse(
                targetUser.getId(),
                targetUser.getUsername(),
                targetUser.getDisplayName(),
                targetUser.getAvatarKey(),
                presenceStore.isOnline(targetUser.getId())
        );
        return toSummary(channel, 0L, false, dmPeer);
    }

    @Transactional
    public ChannelSummaryResponse joinPublicChannel(UUID userId, UUID channelId) {
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() != ChannelType.PUBLIC) {
            throw ApiException.forbidden("CHANNEL_NOT_PUBLIC", "Cannot self-join a non-public channel");
        }
        if (!memberRepository.existsByIdChannelIdAndIdUserId(channelId, userId)) {
            memberRepository.save(new ChannelMember(channelId, userId, ChannelRole.MEMBER));
            List<UUID> allMembers = memberRepository.findUserIdsByChannelId(channelId);
            eventBroadcaster.sendToUsers(allMembers, ChannelSyncEvent.of(channelId, "ADDED"));
        }
        return toSummary(channel, 0L, false, null);
    }

    @Transactional
    public void archiveChannel(UUID userId, UUID channelId) {
        ChannelMember member = requireMember(channelId, userId);
        member.setArchivedAt(Instant.now());
        member.setHidden(false);
        memberRepository.save(member);
    }

    @Transactional
    public void unarchiveChannel(UUID userId, UUID channelId) {
        ChannelMember member = requireMember(channelId, userId);
        member.setArchivedAt(null);
        member.setHidden(false);
        memberRepository.save(member);
    }

    @Transactional
    public void deleteDmForUser(UUID userId, UUID channelId) {
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() != ChannelType.DM) {
            throw ApiException.badRequest("NOT_A_DM", "Use leave channel for non-DM channels");
        }
        ChannelMember member = requireMember(channelId, userId);
        UUID cutoff = maxUuidV7Now();
        member.setClearedBeforeId(cutoff);
        member.setLastReadMessageId(cutoff);
        member.setHidden(true);
        member.setArchivedAt(null);
        memberRepository.save(member);
    }

    private static UUID maxUuidV7Now() {
        long ms = System.currentTimeMillis();
        long msb = (ms << 16) | 0x7FFFL;
        long lsb = 0xBFFFFFFFFFFFFFFFL;
        return new UUID(msb, lsb);
    }

    @Transactional
    public void restoreMembersOnNewMessage(UUID channelId) {
        int restored = memberRepository.restoreAllForChannel(channelId);
        if (restored > 0) {
            List<UUID> members = memberRepository.findUserIdsByChannelId(channelId);
            eventBroadcaster.sendToUsers(members, ChannelSyncEvent.of(channelId, "ADDED"));
        }
    }

    @Transactional(readOnly = true)
    public List<MemberResponse> listMembers(UUID requesterId, UUID channelId) {
        requireMember(channelId, requesterId);
        List<ChannelMember> members = memberRepository.findByIdChannelId(channelId);
        List<UUID> userIds = members.stream().map(m -> m.getId().getUserId()).toList();
        Map<UUID, User> users = userRepository.findAllById(userIds).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));
        Set<UUID> onlineIds = presenceStore.getOnlineUsers(userIds);

        return members.stream()
                .map(m -> {
                    User u = users.get(m.getId().getUserId());
                    if (u == null) return null;
                    return new MemberResponse(
                            u.getId(),
                            u.getUsername(),
                            u.getDisplayName(),
                            u.getAvatarKey(),
                            m.getRole(),
                            onlineIds.contains(u.getId()),
                            m.getJoinedAt()
                    );
                })
                .filter(java.util.Objects::nonNull)
                .toList();
    }

    @Transactional
    public void addMembers(UUID requesterId, UUID channelId, List<UUID> userIds) {
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() == ChannelType.DM) {
            throw ApiException.badRequest("DM_IMMUTABLE", "Cannot add members to a direct message");
        }

        ChannelMember requester = requireMember(channelId, requesterId);
        if (channel.getType() == ChannelType.PRIVATE && requester.getRole() == ChannelRole.MEMBER) {
            throw ApiException.forbidden("INSUFFICIENT_ROLE", "Only channel owners or admins can add members");
        }

        Set<UUID> added = new HashSet<>();
        for (UUID uid : new HashSet<>(userIds)) {
            if (!memberRepository.existsByIdChannelIdAndIdUserId(channelId, uid) && userRepository.existsById(uid)) {
                memberRepository.save(new ChannelMember(channelId, uid, ChannelRole.MEMBER));
                added.add(uid);
            }
        }
        if (!added.isEmpty()) {
            List<UUID> allMembers = memberRepository.findUserIdsByChannelId(channelId);
            eventBroadcaster.sendToUsers(allMembers, ChannelSyncEvent.of(channelId, "ADDED"));
        }
    }

    @Transactional
    public void removeMember(UUID requesterId, UUID channelId, UUID targetUserId) {
        Channel channel = channelRepository.findById(channelId)
                .orElseThrow(() -> ApiException.notFound("CHANNEL_NOT_FOUND", "Channel not found"));
        if (channel.getType() == ChannelType.DM) {
            throw ApiException.badRequest("DM_IMMUTABLE", "Use DELETE /api/v1/channels/{id}/dm to remove a direct message");
        }

        ChannelMember requester = requireMember(channelId, requesterId);
        if (!requesterId.equals(targetUserId) && requester.getRole() == ChannelRole.MEMBER) {
            throw ApiException.forbidden("INSUFFICIENT_ROLE", "Only channel owners or admins can remove other members");
        }

        ChannelMember target = memberRepository.findByIdChannelIdAndIdUserId(channelId, targetUserId)
                .orElseThrow(() -> ApiException.notFound("MEMBER_NOT_FOUND", "User is not a member of this channel"));
        boolean removedWasOwner = target.getRole() == ChannelRole.OWNER;
        memberRepository.delete(target);
        memberRepository.flush();

        List<ChannelMember> remaining = memberRepository.findByIdChannelIdOrderByJoinedAtAsc(channelId);
        if (remaining.isEmpty()) {
            if (channel.getType() == ChannelType.PRIVATE || channel.getType() == ChannelType.GROUP) {
                channelRepository.delete(channel);
            }
            eventBroadcaster.sendToUser(targetUserId, ChannelSyncEvent.of(channelId, "REMOVED"));
            return;
        }

        // Automatic Owner handoff if the last OWNER left
        if (removedWasOwner && remaining.stream().noneMatch(m -> m.getRole() == ChannelRole.OWNER)) {
            ChannelMember successor = remaining.stream()
                    .filter(m -> m.getRole() == ChannelRole.ADMIN)
                    .findFirst()
                    .orElse(remaining.getFirst());
            successor.setRole(ChannelRole.OWNER);
            memberRepository.save(successor);
        }

        Set<UUID> notify = remaining.stream()
                .map(m -> m.getId().getUserId())
                .collect(Collectors.toSet());
        notify.add(targetUserId);
        eventBroadcaster.sendToUsers(notify, ChannelSyncEvent.of(channelId, "REMOVED"));
    }

    @Transactional
    public void markRead(UUID userId, UUID channelId, UUID lastReadMessageId) {
        requireMember(channelId, userId);
        memberRepository.updateLastReadMonotonic(channelId, userId, lastReadMessageId);
    }

    @Transactional(readOnly = true)
    public List<UserSummaryResponse> searchUsers(String query) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        String trimmed = query.trim();
        List<User> users = userRepository
                .findTop20ByUsernameContainingIgnoreCaseOrDisplayNameContainingIgnoreCaseOrderByUsernameAsc(trimmed, trimmed);
        Set<UUID> onlineIds = presenceStore.getOnlineUsers(users.stream().map(User::getId).toList());
        return users.stream()
                .map(u -> new UserSummaryResponse(
                        u.getId(),
                        u.getUsername(),
                        u.getDisplayName(),
                        u.getAvatarKey(),
                        onlineIds.contains(u.getId())
                ))
                .toList();
    }

    public ChannelMember requireMember(UUID channelId, UUID userId) {
        return memberRepository.findByIdChannelIdAndIdUserId(channelId, userId)
                .orElseThrow(() -> ApiException.forbidden("NOT_A_MEMBER", "You are not a member of this channel"));
    }

    public List<UUID> getMemberUserIds(UUID channelId) {
        return memberRepository.findUserIdsByChannelId(channelId);
    }

    public Set<UUID> getPeerUserIds(UUID userId) {
        return memberRepository.findPeerUserIds(userId);
    }

    private static String buildDmPairKey(UUID a, UUID b) {
        String sa = a.toString();
        String sb = b.toString();
        return sa.compareTo(sb) <= 0 ? sa + ":" + sb : sb + ":" + sa;
    }

    private static UUID extractDmPeerId(String dmPairKey, UUID currentUserId) {
        String[] parts = dmPairKey.split(":");
        if (parts.length != 2) {
            return null;
        }
        try {
            UUID first = UUID.fromString(parts[0]);
            UUID second = UUID.fromString(parts[1]);
            return first.equals(currentUserId) ? second : first;
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static ChannelSummaryResponse toSummary(
            Channel channel,
            long unreadCount,
            boolean archived,
            UserSummaryResponse dmPeer
    ) {
        String resolvedName = (channel.getType() == ChannelType.DM && dmPeer != null)
                ? dmPeer.displayName()
                : channel.getName();
        return new ChannelSummaryResponse(
                channel.getId(),
                channel.getType(),
                resolvedName,
                channel.getDescription(),
                channel.getCreatedBy(),
                unreadCount,
                archived,
                dmPeer,
                channel.getCreatedAt(),
                channel.getUpdatedAt()
        );
    }
}
