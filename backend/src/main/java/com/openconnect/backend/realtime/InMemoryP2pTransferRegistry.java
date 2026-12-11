package com.openconnect.backend.realtime;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

@Component
public class InMemoryP2pTransferRegistry {

    public static final class P2pTransfer {
        private final UUID transferId;
        private final UUID channelId;
        private final UUID senderId;
        private final UUID receiverId;
        private final String senderSessionId;
        private final String fileName;
        private final long fileSize;
        private final String mimeType;
        private volatile String receiverSessionId;
        private volatile boolean accepted;

        public P2pTransfer(
                UUID transferId,
                UUID channelId,
                UUID senderId,
                UUID receiverId,
                String senderSessionId,
                String fileName,
                long fileSize,
                String mimeType
        ) {
            this.transferId = transferId;
            this.channelId = channelId;
            this.senderId = senderId;
            this.receiverId = receiverId;
            this.senderSessionId = senderSessionId;
            this.fileName = fileName;
            this.fileSize = fileSize;
            this.mimeType = mimeType;
        }

        public UUID getTransferId() {
            return transferId;
        }

        public UUID getChannelId() {
            return channelId;
        }

        public UUID getSenderId() {
            return senderId;
        }

        public UUID getReceiverId() {
            return receiverId;
        }

        public String getSenderSessionId() {
            return senderSessionId;
        }

        public String getReceiverSessionId() {
            return receiverSessionId;
        }

        public String getFileName() {
            return fileName;
        }

        public long getFileSize() {
            return fileSize;
        }

        public String getMimeType() {
            return mimeType;
        }

        public boolean isAccepted() {
            return accepted;
        }

        public boolean involves(UUID userId) {
            return senderId.equals(userId) || receiverId.equals(userId);
        }

        public UUID otherParty(UUID userId) {
            return senderId.equals(userId) ? receiverId : senderId;
        }
    }

    private final ConcurrentHashMap<UUID, P2pTransfer> transfers = new ConcurrentHashMap<>();

    public P2pTransfer createTransfer(
            UUID transferId,
            UUID channelId,
            UUID senderId,
            UUID receiverId,
            String senderSessionId,
            String fileName,
            long fileSize,
            String mimeType
    ) {
        UUID id = transferId != null ? transferId : UUID.randomUUID();
        P2pTransfer transfer = new P2pTransfer(
                id, channelId, senderId, receiverId, senderSessionId, fileName, fileSize, mimeType
        );
        transfers.put(id, transfer);
        return transfer;
    }

    public Optional<P2pTransfer> getTransfer(UUID transferId) {
        return Optional.ofNullable(transfers.get(transferId));
    }

    public Optional<P2pTransfer> acceptTransfer(UUID transferId, UUID receiverId, String receiverSessionId) {
        P2pTransfer transfer = transfers.get(transferId);
        if (transfer == null || !transfer.getReceiverId().equals(receiverId)) {
            return Optional.empty();
        }
        synchronized (transfer) {
            if (transfer.accepted) {
                return Optional.empty();
            }
            transfer.accepted = true;
            transfer.receiverSessionId = receiverSessionId;
            return Optional.of(transfer);
        }
    }

    public Optional<P2pTransfer> endTransfer(UUID transferId, UUID userId) {
        P2pTransfer transfer = transfers.get(transferId);
        if (transfer == null || !transfer.involves(userId)) {
            return Optional.empty();
        }
        return Optional.ofNullable(transfers.remove(transferId));
    }

    public List<P2pTransfer> endTransfersForSession(String sessionId) {
        List<P2pTransfer> removed = new ArrayList<>();
        for (P2pTransfer transfer : transfers.values()) {
            boolean matchesSender = sessionId.equals(transfer.getSenderSessionId());
            boolean matchesReceiver = sessionId.equals(transfer.getReceiverSessionId());
            if (matchesSender || matchesReceiver) {
                P2pTransfer t = transfers.remove(transfer.getTransferId());
                if (t != null) {
                    removed.add(t);
                }
            }
        }
        return removed;
    }
}
