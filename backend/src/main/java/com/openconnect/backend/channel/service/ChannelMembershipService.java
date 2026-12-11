package com.openconnect.backend.channel.service;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelMember;
import com.openconnect.backend.channel.domain.ChannelRole;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.dto.MemberResponse;
import com.openconnect.backend.channel.repository.ChannelMemberRepository;
import com.openconnect.backend.channel.repository.ChannelRepository;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.realtime.protocol.ChatEvents.ChannelSyncEvent;
import com.openconnect.backend.realtime.registry.EventBroadcaster;
import com.openconnect.backend.realtime.registry.PresenceStore;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class ChannelMembershipService {

    private final ChannelRepository channelRepository;
    private final ChannelMemberRepository memberRepository;
    private final UserRepository userRepository;
    private final PresenceStore presenceStore;
    private final EventBroadcaster eventBroadcaster;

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
                .filter(Objects::nonNull)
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

    @Transactional
    public void restoreMembersOnNewMessage(UUID channelId) {
        int restored = memberRepository.restoreAllForChannel(channelId);
        if (restored > 0) {
            List<UUID> members = memberRepository.findUserIdsByChannelId(channelId);
            eventBroadcaster.sendToUsers(members, ChannelSyncEvent.of(channelId, "ADDED"));
        }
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
}
