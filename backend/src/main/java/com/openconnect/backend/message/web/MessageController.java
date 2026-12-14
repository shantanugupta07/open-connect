package com.openconnect.backend.message.web;

import com.openconnect.backend.auth.domain.AuthenticatedUser;
import com.openconnect.backend.message.dto.MessagePageResponse;
import com.openconnect.backend.message.dto.MessageResponse;
import com.openconnect.backend.message.service.MessageService;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class MessageController {

    private final MessageService messageService;

    @GetMapping("/channels/{channelId}/messages")
    public MessagePageResponse getMessages(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID channelId,
            @RequestParam(required = false) UUID before,
            @RequestParam(required = false) UUID after,
            @RequestParam(defaultValue = "50") int limit
    ) {
        return messageService.getMessages(user.id(), channelId, before, after, limit);
    }

    @GetMapping("/search")
    public List<MessageResponse> searchMessages(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam("q") String query,
            @RequestParam(required = false) UUID channelId,
            @RequestParam(defaultValue = "25") int limit
    ) {
        return messageService.search(user.id(), query, channelId, limit);
    }
}
