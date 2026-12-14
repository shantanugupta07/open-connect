package com.openconnect.backend.channel.service;

import com.openconnect.backend.auth.domain.User;
import com.openconnect.backend.auth.dto.UserSummaryResponse;
import com.openconnect.backend.auth.repository.UserRepository;
import com.openconnect.backend.channel.domain.Channel;
import com.openconnect.backend.channel.domain.ChannelMember;
import com.openconnect.backend.channel.domain.ChannelRole;
import com.openconnect.backend.channel.domain.ChannelType;
import com.openconnect.backend.channel.dto.ChannelSummaryResponse;
import com.openconnect.backend.channel.repository.ChannelMemberRepository;
import com.openconnect.backend.channel.repository.ChannelRepository;
import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.common.util.UuidV7;
import com.openconnect.backend.realtime.registry.PresenceStore;
import java.time.Instant;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class DirectMessageService {

    private final ChannelRepository channelRepository;
    private final ChannelMemberRepository memberRepository;
    private final UserRepository userRepository;
    private final PresenceStore presenceStore;
    private final ChannelMembershipService membershipService;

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
        return ChannelSummaryResponse.from(channel, 0L, false, dmPeer);
    }

    @Transactional
    public void archiveChannel(UUID userId, UUID channelId) {
        ChannelMember member = membershipService.requireMember(channelId, userId);
        member.setArchivedAt(Instant.now());
        member.setHidden(false);
        memberRepository.save(member);
    }

    @Transactional
    public void unarchiveChannel(UUID userId, UUID channelId) {
        ChannelMember member = membershipService.requireMember(channelId, userId);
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
        ChannelMember member = membershipService.requireMember(channelId, userId);
        UUID cutoff = UuidV7.maxNow();
        member.setClearedBeforeId(cutoff);
        member.setLastReadMessageId(cutoff);
        member.setHidden(true);
        member.setArchivedAt(null);
        memberRepository.save(member);
    }

    public static String buildDmPairKey(UUID a, UUID b) {
        String sa = a.toString();
        String sb = b.toString();
        return sa.compareTo(sb) <= 0 ? sa + ":" + sb : sb + ":" + sa;
    }

    public static UUID extractDmPeerId(String dmPairKey, UUID currentUserId) {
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
}
