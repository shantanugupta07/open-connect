package com.openconnect.backend.message;

import com.openconnect.backend.attachment.AttachmentDtos.AttachmentResponse;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class MessageDtos {

    private MessageDtos() {}

    public record MessageResponse(
            UUID id,
            UUID channelId,
            UUID senderId,
            UUID clientMsgId,
            UUID threadRootId,
            String body,
            List<AttachmentResponse> attachments,
            Instant editedAt,
            Instant createdAt
    ) {
        public static MessageResponse from(Message m) {
            return from(m, List.of());
        }

        public static MessageResponse from(Message m, List<AttachmentResponse> attachments) {
            return new MessageResponse(
                    m.getId(),
                    m.getChannelId(),
                    m.getSenderId(),
                    m.getClientMsgId(),
                    m.getThreadRootId(),
                    m.getBody(),
                    attachments != null ? attachments : List.of(),
                    m.getEditedAt(),
                    m.getCreatedAt()
            );
        }
    }

    public record MessagePageResponse(
            List<MessageResponse> items,
            boolean hasMore,
            UUID nextCursor
    ) {}
}
