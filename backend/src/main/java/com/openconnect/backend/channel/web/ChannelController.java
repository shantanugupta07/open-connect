package com.openconnect.backend.channel.web;

import com.openconnect.backend.auth.domain.AuthenticatedUser;
import com.openconnect.backend.channel.dto.AddMembersRequest;
import com.openconnect.backend.channel.dto.ChannelSummaryResponse;
import com.openconnect.backend.channel.dto.CreateChannelRequest;
import com.openconnect.backend.channel.dto.CreateDmRequest;
import com.openconnect.backend.channel.dto.MemberResponse;
import com.openconnect.backend.channel.service.ChannelMembershipService;
import com.openconnect.backend.channel.service.ChannelService;
import com.openconnect.backend.channel.service.DirectMessageService;
import com.openconnect.backend.realtime.protocol.GroupCallEvents.ActiveRoomSummary;
import com.openconnect.backend.realtime.registry.InMemoryGroupCallRegistry;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/channels")
@RequiredArgsConstructor
public class ChannelController {

    private final ChannelService channelService;
    private final DirectMessageService directMessageService;
    private final ChannelMembershipService membershipService;
    private final InMemoryGroupCallRegistry groupCallRegistry;

    @GetMapping
    public List<ChannelSummaryResponse> listChannels(@AuthenticationPrincipal AuthenticatedUser user) {
        return channelService.listUserChannels(user.id());
    }

    @GetMapping("/active-calls")
    public List<ActiveRoomSummary> listActiveCalls(@AuthenticationPrincipal AuthenticatedUser user) {
        List<UUID> channelIds = channelService.listUserChannels(user.id()).stream()
                .map(ChannelSummaryResponse::id)
                .toList();
        return groupCallRegistry.listActiveRooms(channelIds);
    }

    @GetMapping("/public")
    public List<ChannelSummaryResponse> listPublicChannels() {
        return channelService.listPublicChannels();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ChannelSummaryResponse createChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody CreateChannelRequest request
    ) {
        return channelService.createChannel(user.id(), request);
    }

    @PostMapping("/dm")
    public ChannelSummaryResponse getOrCreateDm(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody CreateDmRequest request
    ) {
        return directMessageService.getOrCreateDm(user.id(), request.targetUserId());
    }

    @PostMapping("/{channelId}/join")
    public ChannelSummaryResponse joinPublicChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        return channelService.joinPublicChannel(user.id(), channelId);
    }

    @GetMapping("/{channelId}/members")
    public List<MemberResponse> listMembers(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        return membershipService.listMembers(user.id(), channelId);
    }

    @PostMapping("/{channelId}/members")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void addMembers(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId,
            @Valid @RequestBody AddMembersRequest request
    ) {
        membershipService.addMembers(user.id(), channelId, request.userIds());
    }

    @DeleteMapping("/{channelId}/members/{targetUserId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId,
            @PathVariable UUID targetUserId
    ) {
        membershipService.removeMember(user.id(), channelId, targetUserId);
    }

    @PostMapping("/{channelId}/archive")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void archiveChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        directMessageService.archiveChannel(user.id(), channelId);
    }

    @PostMapping("/{channelId}/unarchive")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unarchiveChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        directMessageService.unarchiveChannel(user.id(), channelId);
    }

    @DeleteMapping("/{channelId}/dm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteDm(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        directMessageService.deleteDmForUser(user.id(), channelId);
    }
}
