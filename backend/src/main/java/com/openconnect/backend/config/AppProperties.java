package com.openconnect.backend.config;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app")
public record AppProperties(
        Jwt jwt,
        Ws ws,
        Cors cors,
        Minio minio,
        RateLimit rateLimit
) {
    public record Jwt(
            String secret,
            String issuer,
            long accessTokenTtlMinutes,
            long refreshTokenTtlDays
    ) {}

    public record Ws(
            long ticketTtlSeconds
    ) {}

    public record Cors(
            List<String> allowedOrigins
    ) {}

    public record Minio(
            String endpoint,
            String accessKey,
            String secretKey,
            String bucket,
            long maxFileSizeBytes
    ) {}

    public record RateLimit(
            boolean enabled
    ) {}
}
