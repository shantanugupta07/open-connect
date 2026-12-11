package com.openconnect.backend.realtime.handler;

import com.openconnect.backend.common.exception.ApiException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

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
}
