package com.openconnect.backend.common.util;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.server.ServerHttpRequest;

/**
 * Resolves the real client IP address from servlet or WebSocket handshake requests,
 * respecting X-Forwarded-For (first hop) and normalizing IPv6-mapped IPv4 addresses.
 */
public final class ClientIpResolver {

    private ClientIpResolver() {}

    public static String resolve(HttpServletRequest request) {
        String xff = request.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String first = xff.split(",")[0].trim();
            if (!first.isEmpty()) {
                return stripIpv6MappedPrefix(first);
            }
        }
        String remoteAddr = request.getRemoteAddr();
        return remoteAddr != null ? stripIpv6MappedPrefix(remoteAddr) : "unknown";
    }

    public static String resolve(ServerHttpRequest request) {
        String xff = request.getHeaders().getFirst("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String first = xff.split(",")[0].trim();
            if (!first.isEmpty()) {
                return stripIpv6MappedPrefix(first);
            }
        }
        if (request.getRemoteAddress() != null && request.getRemoteAddress().getAddress() != null) {
            return stripIpv6MappedPrefix(request.getRemoteAddress().getAddress().getHostAddress());
        }
        return null;
    }

    public static String stripIpv6MappedPrefix(String ip) {
        if (ip.startsWith("::ffff:") || ip.startsWith("::FFFF:")) {
            return ip.substring(7);
        }
        return ip;
    }
}
