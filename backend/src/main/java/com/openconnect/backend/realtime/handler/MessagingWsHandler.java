package com.openconnect.backend.realtime.handler;

import static com.openconnect.backend.realtime.handler.WsJsonSupport.requireUuid;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.textOrNull;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.uuidListOrEmpty;
import static com.openconnect.backend.realtime.handler.WsJsonSupport.uuidOrNull;

import com.openconnect.backend.channel.service.ChannelMembershipService;
import com.openconnect.backend.message.dto.MessageResponse;
import com.openconnect.backend.message.dto.ReactionUpdateResult;
import com.openconnect.backend.message.service.MessageService;
import com.openconnect.backend.push.service.PushNotificationService;
import com.openconnect.backend.realtime.protocol.ChatEvents.MsgAckEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.MsgDeletedEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.MsgNewEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.MsgUpdatedEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.ReactionUpdatedEvent;
import com.openconnect.backend.realtime.protocol.ChatEvents.TypingEvent;
import com.openconnect.backend.realtime.registry.InMemorySessionRegistry;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.JsonNode;

@Component
@RequiredArgsConstructor
public class MessagingWsHandler {

    private final InMemorySessionRegistry sessionRegistry;
    private final MessageService messageService;
    private final ChannelMembershipService membershipService;
    private final PushNotificationService pushNotificationService;

    public void handleSend(WebSocketSession session, UUID userId, JsonNode root, UUID clientMsgId) {
        UUID channelId = requireUuid(root, "channelId");
        UUID threadRootId = uuidOrNull(root, "threadRootId");
        String body = textOrNull(root, "body");
        List<UUID> attachmentIds = uuidListOrEmpty(root, "attachmentIds");

        MessageResponse saved = messageService.sendMessage(userId, channelId, clientMsgId, threadRootId, body, attachmentIds);
        sessionRegistry.sendToSession(session, MsgAckEvent.of(saved));

        List<UUID> members = membershipService.getMemberUserIds(channelId);
        sessionRegistry.sendToUsers(members, MsgNewEvent.of(saved));
        pushNotificationService.notifyNewMessage(members, userId, channelId, saved.body());
    }

    public void handleEdit(UUID userId, JsonNode root) {
        UUID messageId = requireUuid(root, "messageId");
        String body = textOrNull(root, "body");

        MessageResponse updated = messageService.editMessage(userId, messageId, body);
        List<UUID> members = membershipService.getMemberUserIds(updated.channelId());
        sessionRegistry.sendToUsers(members, MsgUpdatedEvent.of(updated));
    }

    public void handleDelete(UUID userId, JsonNode root) {
        UUID messageId = requireUuid(root, "messageId");

        MessageResponse deleted = messageService.deleteMessage(userId, messageId);
        List<UUID> members = membershipService.getMemberUserIds(deleted.channelId());
        sessionRegistry.sendToUsers(members, MsgDeletedEvent.of(deleted.id(), deleted.channelId()));
    }

    public void handleReactionToggle(UUID userId, JsonNode root) {
        UUID messageId = requireUuid(root, "messageId");
        String emoji = textOrNull(root, "emoji");

        ReactionUpdateResult result = messageService.toggleReaction(userId, messageId, emoji);
        List<UUID> members = membershipService.getMemberUserIds(result.channelId());
        sessionRegistry.sendToUsers(
                members,
                ReactionUpdatedEvent.of(result.messageId(), result.channelId(), result.reactions())
        );
    }

    public void handleReadAck(UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        UUID lastReadMessageId = requireUuid(root, "lastReadMessageId");
        membershipService.markRead(userId, channelId, lastReadMessageId);
    }

    public void handleTyping(UUID userId, JsonNode root) {
        UUID channelId = requireUuid(root, "channelId");
        membershipService.requireMember(channelId, userId);
        if (!sessionRegistry.allowTyping(channelId, userId)) {
            return;
        }
        List<UUID> recipients = membershipService.getMemberUserIds(channelId).stream()
                .filter(id -> !id.equals(userId))
                .toList();
        sessionRegistry.sendToUsers(recipients, TypingEvent.of(channelId, userId, Instant.now().plusSeconds(4)));
    }
}
