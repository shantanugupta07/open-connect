package com.openconnect.backend.common.ratelimit;

import java.time.Duration;

/**
 * Token bucket policy: allows bursts up to {@code capacity} and refills
 * {@code refillTokens} over each {@code refillPeriod}.
 */
public record RateLimitRule(long capacity, long refillTokens, Duration refillPeriod) {

    public RateLimitRule {
        if (capacity <= 0) {
            throw new IllegalArgumentException("capacity must be > 0");
        }
        if (refillTokens <= 0) {
            throw new IllegalArgumentException("refillTokens must be > 0");
        }
        if (refillPeriod == null || refillPeriod.isZero() || refillPeriod.isNegative()) {
            throw new IllegalArgumentException("refillPeriod must be positive");
        }
    }

    public double refillTokensPerNano() {
        return (double) refillTokens / (double) refillPeriod.toNanos();
    }
}
