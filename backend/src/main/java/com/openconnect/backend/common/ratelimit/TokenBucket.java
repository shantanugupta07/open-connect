package com.openconnect.backend.common.ratelimit;

/**
 * Lightweight thread-safe monotonic-clock token bucket.
 */
final class TokenBucket {

    private final long capacity;
    private final double refillTokensPerNano;
    private double tokens;
    private long lastRefillNanos;
    private volatile long lastAccessNanos;

    TokenBucket(RateLimitRule rule, long nowNanos) {
        this.capacity = rule.capacity();
        this.refillTokensPerNano = rule.refillTokensPerNano();
        this.tokens = rule.capacity();
        this.lastRefillNanos = nowNanos;
        this.lastAccessNanos = nowNanos;
    }

    synchronized RateLimitResult tryConsume(long nowNanos) {
        refill(nowNanos);
        this.lastAccessNanos = nowNanos;

        if (tokens >= 1.0) {
            tokens -= 1.0;
            return RateLimitResult.allow((long) Math.floor(tokens));
        }

        double deficit = 1.0 - tokens;
        double nanosUntilNextToken = deficit / refillTokensPerNano;
        long retryAfterSeconds = Math.max(1L, (long) Math.ceil(nanosUntilNextToken / 1_000_000_000.0));
        return RateLimitResult.reject(retryAfterSeconds);
    }

    long lastAccessNanos() {
        return lastAccessNanos;
    }

    private void refill(long nowNanos) {
        long elapsed = nowNanos - lastRefillNanos;
        if (elapsed <= 0) {
            return;
        }
        tokens = Math.min(capacity, tokens + (elapsed * refillTokensPerNano));
        lastRefillNanos = nowNanos;
    }
}
