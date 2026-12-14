package com.openconnect.backend.realtime.handler;

import com.openconnect.backend.common.exception.ApiException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

final class WsJsonSupport {

    private WsJsonSupport() {}

    static String textOrNull(JsonNode root, String field) {
        JsonNode node = root.get(field);
        return (node == null || node.isNull()) ? null : node.asString();
    }

    static UUID uuidOrNull(JsonNode root, String field) {
        String raw = textOrNull(root, field);
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException ex) {
            throw ApiException.badRequest("INVALID_UUID", "Invalid UUID for field '" + field + "'");
        }
    }

    static UUID requireUuid(JsonNode root, String field) {
        UUID value = uuidOrNull(root, field);
        if (value == null) {
            throw ApiException.badRequest("MISSING_FIELD", "Field '" + field + "' is required");
        }
        return value;
    }

    static List<UUID> uuidListOrEmpty(JsonNode root, String field) {
        JsonNode node = root.get(field);
        if (node == null || node.isNull()) {
            return List.of();
        }
        if (!node.isArray()) {
            throw ApiException.badRequest("INVALID_FIELD", "Field '" + field + "' must be an array of UUIDs");
        }
        List<UUID> result = new ArrayList<>();
        for (JsonNode item : node) {
            if (!item.isNull()) {
                try {
                    result.add(UUID.fromString(item.asString()));
                } catch (IllegalArgumentException ex) {
                    throw ApiException.badRequest("INVALID_UUID", "Invalid UUID in '" + field + "'");
                }
            }
        }
        return result;
    }

    /**
     * Rewrites obfuscated Chromium/Edge WebRTC mDNS ".local" host candidates to the sender's
     * real non-loopback LAN IP observed on the WebSocket handshake so LAN peers can connect
     * even when multicast mDNS (UDP 5353) is blocked between Windows PCs.
     */
    static JsonNode resolveMdnsIceCandidate(JsonNode candidate, String clientIp) {
        if (candidate == null || !candidate.isObject() || isLoopbackOrBlank(clientIp)) {
            return candidate;
        }
        JsonNode lineNode = candidate.get("candidate");
        if (lineNode == null || lineNode.isNull()) {
            return candidate;
        }
        String line = lineNode.asString("");
        if (!line.contains(".local")) {
            return candidate;
        }
        String[] parts = line.split("\\s+");
        if (parts.length < 8) {
            return candidate;
        }
        String host = parts[4];
        if (!host.endsWith(".local") && !host.endsWith(".local.")) {
            return candidate;
        }
        parts[4] = clientIp;
        String rewritten = String.join(" ", parts);
        ObjectNode copy = ((ObjectNode) candidate).deepCopy();
        copy.put("candidate", rewritten);
        return copy;
    }

    static String summarizeIce(String candidateLine) {
        if (candidateLine == null || candidateLine.isBlank()) {
            return "<empty/end-of-candidates>";
        }
        String[] parts = candidateLine.split("\\s+");
        if (parts.length >= 8) {
            return parts[2] + " " + parts[4] + ":" + parts[5] + " typ=" + parts[7];
        }
        return candidateLine;
    }

    private static boolean isLoopbackOrBlank(String ip) {
        if (ip == null || ip.isBlank()) {
            return true;
        }
        return "127.0.0.1".equals(ip) || "::1".equals(ip) || "0:0:0:0:0:0:0:1".equals(ip);
    }
}
