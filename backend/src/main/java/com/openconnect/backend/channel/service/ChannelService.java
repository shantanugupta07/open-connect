package com.openconnect.backend.channel.service;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.dto.UserSummaryResponse;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelMember;
import com.openconnect.backend.channel.domain.ChannelRole;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.dto.ChannelSummaryResponse;
import com.openconnect.backend.channel.dto.CreateChannelRequest;
import com.openconnect.backend.channel.repository.ChannelMemberRepository;
import com.openconnect.backend.channel.repository.ChannelRepository;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.realtime.protocol.ChatEvents.ChannelSyncEvent;
import com.openconnect.backend.realtime.registry.EventBroadcaster;
import com.openconnect.backend.realtime.registry.PresenceStore;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class ChannelService {

    private final ChannelRepository channelRepository;
    private final ChannelMemberRepository memberRepository;
    private final UserRepository userRepository;
    private final PresenceStore presenceStore;
    private final EventBroadcaster eventBroadcaster;

    @Transactional(readOnly = true)
    public List<ChannelSummaryResponse> listUserChannels(UUID userId) {
        List<Channel> channels = channelRepository.findAllForUser(userId);
        Map<UUID, Long> unreadMap = new HashMap<>();
        for (var row : memberRepository.countUnreadsForUser(userId)) {
            unreadMap.put(row.getChannelId(), row.getUnreadCount());
        }
        Map<UUID, ChannelMember> membershipByChannel = memberRepository.findByIdUserIdAndHiddenFalse(userId).stream()
                .collect(Collectors.toMap(m -> m.getId().getChannelId(), Function.identity()));

        Map<UUID, UUID> dmPeerIdByChannel = new HashMap<>();
        for (Channel c : channels) {
            if (c.getType() == ChannelType.DM && c.getDmPairKey() != null) {
                UUID peerId = DirectMessageService.extractDmPeerId(c.getDmPairKey(), userId);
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
                    return ChannelSummaryResponse.from(c, unreadMap.getOrDefault(c.getId(), 0L), archived, dmPeer);
                })
                .toList();
    }

    @Transactional(readOnly = true)
    public List<ChannelSummaryResponse> listPublicChannels() {
        return channelRepository.findByTypeOrderByNameAsc(ChannelType.PUBLIC).stream()
                .map(c -> ChannelSummaryResponse.from(c, 0L, false, null))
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

        return ChannelSummaryResponse.from(channel, 0L, false, null);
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
        return ChannelSummaryResponse.from(channel, 0L, false, null);
    }
}
