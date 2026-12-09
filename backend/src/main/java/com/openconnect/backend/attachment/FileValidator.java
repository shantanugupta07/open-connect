package com.openconnect.backend.attachment;

import com.openconnect.backend.config.ApiException;
import com.openconnect.backend.config.AppProperties;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.springframework.stereotype.Component;

@Component
public class FileValidator {

    private static final Set<String> ALLOWED_MIME_TYPES = Set.of(
            // Documents
            "application/pdf",
            "text/plain",
            "text/csv",
            "text/markdown",
            "application/json",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/zip",
            // Images (no SVG to avoid script execution)
            "image/png",
            "image/jpeg",
            "image/webp",
            "image/gif"
    );

    private final long maxFileSizeBytes;

    public FileValidator(AppProperties properties) {
        this.maxFileSizeBytes = properties.minio().maxFileSizeBytes();
    }

    public void validateSize(long sizeBytes) {
        if (sizeBytes <= 0) {
            throw ApiException.badRequest("EMPTY_FILE", "File size must be greater than 0 bytes");
        }
        if (sizeBytes > maxFileSizeBytes) {
            throw ApiException.badRequest("FILE_TOO_LARGE",
                    "File size exceeds the maximum allowed limit of " + (maxFileSizeBytes / (1024 * 1024)) + " MB");
        }
    }

    public String validateAndNormalizeMime(String mimeType) {
        if (mimeType == null || mimeType.isBlank()) {
            throw ApiException.badRequest("INVALID_MIME_TYPE", "MIME type is required");
        }
        String normalized = mimeType.trim().toLowerCase();
        int semi = normalized.indexOf(';');
        if (semi > 0) {
            normalized = normalized.substring(0, semi).trim();
        }
        if (!ALLOWED_MIME_TYPES.contains(normalized)) {
            throw ApiException.badRequest("UNSUPPORTED_FILE_TYPE", "File type '" + normalized + "' is not allowed");
        }
        return normalized;
    }

    public String sanitizeFilename(String rawFilename) {
        if (rawFilename == null || rawFilename.isBlank()) {
            throw ApiException.badRequest("INVALID_FILENAME", "Filename is required");
        }
        // Strip path segments and control/quote characters
        String name = rawFilename.replace('\\', '/');
        int lastSlash = name.lastIndexOf('/');
        if (lastSlash >= 0) {
            name = name.substring(lastSlash + 1);
        }
        name = name.replaceAll("[\\p{Cntrl}\"'<>|:*?]", "_").trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) {
            throw ApiException.badRequest("INVALID_FILENAME", "Invalid filename");
        }
        return name.length() > 255 ? name.substring(0, 255) : name;
    }

    public void validateMagicBytes(String mimeType, byte[] header) {
        if (header == null || header.length == 0) {
            throw ApiException.badRequest("EMPTY_FILE", "Uploaded file is empty");
        }
        // Always reject executable binaries (ELF, Windows PE/MZ, Mach-O)
        if (startsWith(header, 0x7F, 'E', 'L', 'F')
                || startsWith(header, 'M', 'Z')
                || startsWith(header, 0xCF, 0xFA, 0xED, 0xFE)
                || startsWith(header, 0xFE, 0xED, 0xFA, 0xCF)) {
            throw ApiException.badRequest("EXECUTABLE_BLOCKED", "Executable files are not allowed");
        }

        boolean valid = switch (mimeType) {
            case "application/pdf" -> startsWithAscii(header, "%PDF-");
            case "image/png" -> startsWith(header, 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A);
            case "image/jpeg" -> startsWith(header, 0xFF, 0xD8, 0xFF);
            case "image/gif" -> startsWithAscii(header, "GIF87a") || startsWithAscii(header, "GIF89a");
            case "image/webp" -> header.length >= 12
                    && startsWithAscii(header, "RIFF")
                    && header[8] == 'W' && header[9] == 'E' && header[10] == 'B' && header[11] == 'P';
            case "application/zip",
                 "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                 "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                 "application/vnd.openxmlformats-officedocument.presentationml.presentation" ->
                    startsWith(header, 'P', 'K', 0x03, 0x04) || startsWith(header, 'P', 'K', 0x05, 0x06);
            case "application/msword",
                 "application/vnd.ms-excel",
                 "application/vnd.ms-powerpoint" ->
                    startsWith(header, 0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1);
            case "text/plain", "text/csv", "text/markdown", "application/json" -> !containsNullByte(header);
            default -> false;
        };

        if (!valid) {
            throw ApiException.badRequest("FILE_CONTENT_MISMATCH",
                    "Uploaded file content does not match declared type '" + mimeType + "'");
        }
    }

    private static boolean startsWith(byte[] data, int... magic) {
        if (data.length < magic.length) {
            return false;
        }
        for (int i = 0; i < magic.length; i++) {
            if ((data[i] & 0xFF) != magic[i]) {
                return false;
            }
        }
        return true;
    }

    private static boolean startsWithAscii(byte[] data, String prefix) {
        byte[] bytes = prefix.getBytes(StandardCharsets.US_ASCII);
        if (data.length < bytes.length) {
            return false;
        }
        for (int i = 0; i < bytes.length; i++) {
            if (data[i] != bytes[i]) {
                return false;
            }
        }
        return true;
    }

    private static boolean containsNullByte(byte[] data) {
        for (byte b : data) {
            if (b == 0) {
                return true;
            }
        }
        return false;
    }
}
