package com.openconnect.backend.auth.security;

import com.openconnect.backend.config.AppProperties;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class WsTicketService {

    private record TicketEntry(UUID userId, Instant expiresAt) {}

    private final ConcurrentHashMap<String, TicketEntry> tickets = new ConcurrentHashMap<>();
    private final SecureRandom secureRandom = new SecureRandom();
    private final long ticketTtlSeconds;

    public WsTicketService(AppProperties properties) {
        this.ticketTtlSeconds = properties.ws().ticketTtlSeconds();
    }

    public String issueTicket(UUID userId) {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        String ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        tickets.put(ticket, new TicketEntry(userId, Instant.now().plusSeconds(ticketTtlSeconds)));
        return ticket;
    }

    public Optional<UUID> consumeTicket(String ticket) {
        if (ticket == null || ticket.isBlank()) {
            return Optional.empty();
        }
        TicketEntry entry = tickets.remove(ticket);
        if (entry == null || Instant.now().isAfter(entry.expiresAt())) {
            return Optional.empty();
        }
        return Optional.of(entry.userId());
    }

    public long getTicketTtlSeconds() {
        return ticketTtlSeconds;
    }

    @Scheduled(fixedDelay = 60_000)
    void purgeExpiredTickets() {
        Instant now = Instant.now();
        tickets.entrySet().removeIf(e -> now.isAfter(e.getValue().expiresAt()));
    }
}
