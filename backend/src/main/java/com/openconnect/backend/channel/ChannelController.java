package com.openconnect.backend.channel;

import com.openconnect.backend.auth.AuthenticatedUser;
import com.openconnect.backend.channel.ChannelDtos.AddMembersRequest;
import com.openconnect.backend.channel.ChannelDtos.ChannelSummaryResponse;
import com.openconnect.backend.channel.ChannelDtos.CreateChannelRequest;
import com.openconnect.backend.channel.ChannelDtos.CreateDmRequest;
import com.openconnect.backend.channel.ChannelDtos.MemberResponse;
import com.openconnect.backend.channel.ChannelDtos.UserSummaryResponse;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class ChannelController {

    private final ChannelService channelService;

    public ChannelController(ChannelService channelService) {
        this.channelService = channelService;
    }

    @GetMapping("/channels")
    public List<ChannelSummaryResponse> listChannels(@AuthenticationPrincipal AuthenticatedUser user) {
        return channelService.listUserChannels(user.id());
    }

    @GetMapping("/channels/public")
    public List<ChannelSummaryResponse> listPublicChannels() {
        return channelService.listPublicChannels();
    }

    @PostMapping("/channels")
    @ResponseStatus(HttpStatus.CREATED)
    public ChannelSummaryResponse createChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody CreateChannelRequest request
    ) {
        return channelService.createChannel(user.id(), request);
    }

    @PostMapping("/channels/dm")
    public ChannelSummaryResponse getOrCreateDm(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody CreateDmRequest request
    ) {
        return channelService.getOrCreateDm(user.id(), request.targetUserId());
    }

    @PostMapping("/channels/{channelId}/join")
    public ChannelSummaryResponse joinPublicChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        return channelService.joinPublicChannel(user.id(), channelId);
    }

    @GetMapping("/channels/{channelId}/members")
    public List<MemberResponse> listMembers(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        return channelService.listMembers(user.id(), channelId);
    }

    @PostMapping("/channels/{channelId}/members")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void addMembers(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId,
            @Valid @RequestBody AddMembersRequest request
    ) {
        channelService.addMembers(user.id(), channelId, request.userIds());
    }

    @DeleteMapping("/channels/{channelId}/members/{targetUserId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId,
            @PathVariable UUID targetUserId
    ) {
        channelService.removeMember(user.id(), channelId, targetUserId);
    }

    @PostMapping("/channels/{channelId}/archive")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void archiveChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        channelService.archiveChannel(user.id(), channelId);
    }

    @PostMapping("/channels/{channelId}/unarchive")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unarchiveChannel(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        channelService.unarchiveChannel(user.id(), channelId);
    }

    @DeleteMapping("/channels/{channelId}/dm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteDm(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId
    ) {
        channelService.deleteDmForUser(user.id(), channelId);
    }

    @GetMapping("/users/search")
    public List<UserSummaryResponse> searchUsers(@RequestParam("q") String query) {
        return channelService.searchUsers(query);
    }
}
