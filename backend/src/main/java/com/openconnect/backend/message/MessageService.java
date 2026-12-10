package com.openconnect.backend.message;

import com.openconnect.backend.attachment.AttachmentDtos.AttachmentResponse;
import com.openconnect.backend.attachment.AttachmentService;
import com.openconnect.backend.channel.ChannelMember;
import com.openconnect.backend.channel.ChannelRepository;
import com.openconnect.backend.channel.ChannelRole;
import com.openconnect.backend.channel.ChannelService;
import com.openconnect.backend.config.ApiException;
import com.openconnect.backend.message.MessageDtos.MessagePageResponse;
import com.openconnect.backend.message.MessageDtos.MessageResponse;
import com.openconnect.backend.message.MessageDtos.ReactionSummary;
import com.openconnect.backend.message.MessageDtos.ReactionUpdateResult;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MessageService {

    private static final int MAX_BODY_LENGTH = 8_000;
    private static final int MAX_PAGE_SIZE = 100;

    private final MessageRepository messageRepository;
    private final MessageReactionRepository reactionRepository;
    private final ChannelService channelService;
    private final ChannelRepository channelRepository;
    private final AttachmentService attachmentService;

    public MessageService(
            MessageRepository messageRepository,
            MessageReactionRepository reactionRepository,
            ChannelService channelService,
            ChannelRepository channelRepository,
            AttachmentService attachmentService
    ) {
        this.messageRepository = messageRepository;
        this.reactionRepository = reactionRepository;
        this.channelService = channelService;
        this.channelRepository = channelRepository;
        this.attachmentService = attachmentService;
    }

    @Transactional
    public MessageResponse sendMessage(
            UUID senderId,
            UUID channelId,
            UUID clientMsgId,
            UUID threadRootId,
            String body,
            List<UUID> attachmentIds
    ) {
        channelService.requireMember(channelId, senderId);

        if (clientMsgId == null) {
            throw ApiException.badRequest("MISSING_CLIENT_MSG_ID", "clientMsgId is required");
        }
        String trimmedBody = body != null ? body.trim() : "";
        boolean hasAttachments = attachmentIds != null && !attachmentIds.isEmpty();
        if (trimmedBody.isEmpty() && !hasAttachments) {
            throw ApiException.badRequest("EMPTY_MESSAGE", "Message must have text body or at least one attachment");
        }
        if (trimmedBody.length() > MAX_BODY_LENGTH) {
            throw ApiException.badRequest("MESSAGE_TOO_LONG", "Message body exceeds " + MAX_BODY_LENGTH + " characters");
        }

        Optional<Message> existing = messageRepository.findBySenderIdAndClientMsgId(senderId, clientMsgId);
        if (existing.isPresent()) {
            return hydrateSingle(existing.get());
        }

        if (threadRootId != null) {
            Message root = messageRepository.findById(threadRootId)
                    .orElseThrow(() -> ApiException.notFound("THREAD_ROOT_NOT_FOUND", "Thread root message not found"));
            if (!root.getChannelId().equals(channelId)) {
                throw ApiException.badRequest("INVALID_THREAD_ROOT", "Thread root does not belong to this channel");
            }
        }

        Message message = new Message();
        message.setChannelId(channelId);
        message.setSenderId(senderId);
        message.setClientMsgId(clientMsgId);
        message.setThreadRootId(threadRootId);
        message.setBody(trimmedBody.isEmpty() ? null : trimmedBody);

        try {
            Message saved = messageRepository.saveAndFlush(message);
            List<AttachmentResponse> linked = hasAttachments
                    ? attachmentService.attachToMessage(senderId, saved.getId(), attachmentIds)
                    : List.of();

            channelRepository.findById(channelId).ifPresent(c -> {
                c.setUpdatedAt(saved.getCreatedAt());
                channelRepository.save(c);
            });
            channelService.restoreMembersOnNewMessage(channelId);
            return MessageResponse.from(saved, linked, List.of());
        } catch (DataIntegrityViolationException ex) {
            return messageRepository.findBySenderIdAndClientMsgId(senderId, clientMsgId)
                    .map(this::hydrateSingle)
                    .orElseThrow(() -> ex);
        }
    }

    @Transactional
    public MessageResponse editMessage(UUID userId, UUID messageId, String newBody) {
        Message message = messageRepository.findById(messageId)
                .orElseThrow(() -> ApiException.notFound("MESSAGE_NOT_FOUND", "Message not found"));

        if (message.isDeleted()) {
            throw ApiException.badRequest("MESSAGE_DELETED", "Cannot edit a deleted message");
        }
        if (!message.getSenderId().equals(userId)) {
            throw ApiException.forbidden("NOT_SENDER", "You can only edit your own messages");
        }

        String trimmed = newBody != null ? newBody.trim() : "";
        if (trimmed.isEmpty() || trimmed.length() > MAX_BODY_LENGTH) {
            throw ApiException.badRequest("INVALID_BODY", "Message body must be between 1 and " + MAX_BODY_LENGTH + " characters");
        }

        message.setBody(trimmed);
        message.setEditedAt(Instant.now());
        return hydrateSingle(messageRepository.save(message));
    }

    @Transactional
    public MessageResponse deleteMessage(UUID userId, UUID messageId) {
        Message message = messageRepository.findById(messageId)
                .orElseThrow(() -> ApiException.notFound("MESSAGE_NOT_FOUND", "Message not found"));

        if (message.isDeleted()) {
            return MessageResponse.from(message);
        }

        ChannelMember membership = channelService.requireMember(message.getChannelId(), userId);
        boolean isSender = message.getSenderId().equals(userId);
        boolean isPrivileged = membership.getRole() == ChannelRole.OWNER || membership.getRole() == ChannelRole.ADMIN;
        if (!isSender && !isPrivileged) {
            throw ApiException.forbidden("CANNOT_DELETE", "You do not have permission to delete this message");
        }

        message.setDeletedAt(Instant.now());
        message.setBody(null);
        return MessageResponse.from(messageRepository.save(message));
    }

    @Transactional
    public ReactionUpdateResult toggleReaction(UUID userId, UUID messageId, String rawEmoji) {
        Message message = messageRepository.findById(messageId)
                .orElseThrow(() -> ApiException.notFound("MESSAGE_NOT_FOUND", "Message not found"));
        if (message.isDeleted()) {
            throw ApiException.badRequest("MESSAGE_DELETED", "Cannot react to a deleted message");
        }
        channelService.requireMember(message.getChannelId(), userId);

        String emoji = rawEmoji != null ? rawEmoji.trim() : "";
        if (emoji.isEmpty() || emoji.length() > 16) {
            throw ApiException.badRequest("INVALID_EMOJI", "Emoji must be between 1 and 16 characters");
        }

        MessageReactionId id = new MessageReactionId(messageId, userId, emoji);
        if (reactionRepository.existsById(id)) {
            reactionRepository.deleteById(id);
        } else {
            reactionRepository.save(new MessageReaction(messageId, userId, emoji));
        }

        List<MessageReaction> all = reactionRepository.findByIdMessageIdOrderByCreatedAtAsc(messageId);
        return new ReactionUpdateResult(messageId, message.getChannelId(), groupReactions(all));
    }

    @Transactional(readOnly = true)
    public MessagePageResponse getMessages(UUID userId, UUID channelId, UUID before, UUID after, int requestedLimit) {
        ChannelMember membership = channelService.requireMember(channelId, userId);

        if (before != null && after != null) {
            throw ApiException.badRequest("CONFLICTING_CURSORS", "Specify either 'before' or 'after', not both");
        }

        int limit = Math.max(1, Math.min(requestedLimit, MAX_PAGE_SIZE));
        PageRequest page = PageRequest.of(0, limit + 1);
        UUID clearedBeforeId = membership.getClearedBeforeId();

        List<Message> rows;
        if (after != null) {
            UUID effectiveAfter = (clearedBeforeId != null && clearedBeforeId.compareTo(after) > 0)
                    ? clearedBeforeId
                    : after;
            rows = messageRepository.findAfter(channelId, effectiveAfter, page);
        } else if (before != null) {
            rows = clearedBeforeId != null
                    ? messageRepository.findBeforeAfterCutoff(channelId, before, clearedBeforeId, page)
                    : messageRepository.findBefore(channelId, before, page);
        } else {
            rows = clearedBeforeId != null
                    ? messageRepository.findLatestAfterCutoff(channelId, clearedBeforeId, page)
                    : messageRepository.findLatest(channelId, page);
        }

        boolean hasMore = rows.size() > limit;
        List<Message> slice = hasMore ? rows.subList(0, limit) : rows;
        UUID nextCursor = slice.isEmpty() ? null : slice.getLast().getId();

        return new MessagePageResponse(hydrateBatch(slice), hasMore, nextCursor);
    }

    @Transactional(readOnly = true)
    public List<MessageResponse> search(UUID userId, String query, UUID channelId, int requestedLimit) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        if (channelId != null) {
            channelService.requireMember(channelId, userId);
        }
        int limit = Math.max(1, Math.min(requestedLimit, 50));
        return hydrateBatch(messageRepository.searchFullText(userId, channelId, query.trim(), limit));
    }

    private MessageResponse hydrateSingle(Message message) {
        Map<UUID, List<AttachmentResponse>> attMap = attachmentService.findByMessageIds(List.of(message.getId()));
        List<MessageReaction> reactions = reactionRepository.findByIdMessageIdOrderByCreatedAtAsc(message.getId());
        return MessageResponse.from(
                message,
                attMap.getOrDefault(message.getId(), List.of()),
                groupReactions(reactions)
        );
    }

    private List<MessageResponse> hydrateBatch(List<Message> messages) {
        if (messages.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = messages.stream().map(Message::getId).toList();
        Map<UUID, List<AttachmentResponse>> attachmentsByMsg = attachmentService.findByMessageIds(ids);
        Map<UUID, List<MessageReaction>> reactionsByMsg = new LinkedHashMap<>();
        for (MessageReaction r : reactionRepository.findByIdMessageIdInOrderByCreatedAtAsc(ids)) {
            reactionsByMsg.computeIfAbsent(r.getId().getMessageId(), k -> new ArrayList<>()).add(r);
        }
        return messages.stream()
                .map(m -> MessageResponse.from(
                        m,
                        attachmentsByMsg.getOrDefault(m.getId(), List.of()),
                        groupReactions(reactionsByMsg.getOrDefault(m.getId(), List.of()))
                ))
                .toList();
    }

    private static List<ReactionSummary> groupReactions(List<MessageReaction> reactions) {
        if (reactions.isEmpty()) {
            return List.of();
        }
        Map<String, List<UUID>> byEmoji = new LinkedHashMap<>();
        for (MessageReaction r : reactions) {
            byEmoji.computeIfAbsent(r.getId().getEmoji(), k -> new ArrayList<>()).add(r.getId().getUserId());
        }
        List<ReactionSummary> summaries = new ArrayList<>(byEmoji.size());
        for (var entry : byEmoji.entrySet()) {
            summaries.add(new ReactionSummary(entry.getKey(), entry.getValue().size(), entry.getValue()));
        }
        return summaries;
    }
}
