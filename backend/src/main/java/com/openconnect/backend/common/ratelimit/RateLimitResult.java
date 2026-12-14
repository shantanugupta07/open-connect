package com.openconnect.backend.common.ratelimit;

public record RateLimitResult(boolean allowed, long remainingTokens, long retryAfterSeconds) {

    public static RateLimitResult allow(long remainingTokens) {
        return new RateLimitResult(true, Math.max(0, remainingTokens), 0);
    }

    public static RateLimitResult reject(long retryAfterSeconds) {
        return new RateLimitResult(false, 0, Math.max(1, retryAfterSeconds));
    }
}
