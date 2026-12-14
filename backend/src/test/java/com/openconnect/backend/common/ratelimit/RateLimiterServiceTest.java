package com.openconnect.backend.common.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class RateLimiterServiceTest {

    @Test
    void allowsBurstThenRejectsAndRefillsOverTime() {
        AtomicLong clock = new AtomicLong(1_000_000_000L);
        RateLimiterService limiter = new RateLimiterService(
                clock::get,
                true,
                1_000,
                Duration.ofMinutes(15).toNanos(),
                false
        );
        RateLimitRule rule = new RateLimitRule(3, 3, Duration.ofSeconds(30)); // 1 token per 10s

        assertThat(limiter.tryConsume("login", "1.2.3.4", rule).allowed()).isTrue();
        assertThat(limiter.tryConsume("login", "1.2.3.4", rule).allowed()).isTrue();
        assertThat(limiter.tryConsume("login", "1.2.3.4", rule).allowed()).isTrue();

        RateLimitResult blocked = limiter.tryConsume("login", "1.2.3.4", rule);
        assertThat(blocked.allowed()).isFalse();
        assertThat(blocked.remainingTokens()).isEqualTo(0);
        assertThat(blocked.retryAfterSeconds()).isBetween(9L, 11L);

        // Other IP is unaffected
        assertThat(limiter.tryConsume("login", "5.6.7.8", rule).allowed()).isTrue();

        // Advance clock by 10 seconds -> 1 token refilled
        clock.addAndGet(Duration.ofSeconds(10).toNanos());
        assertThat(limiter.tryConsume("login", "1.2.3.4", rule).allowed()).isTrue();
        assertThat(limiter.tryConsume("login", "1.2.3.4", rule).allowed()).isFalse();
    }

    @Test
    void evictsIdleBucketsAndRespectsMaxCapacity() {
        AtomicLong clock = new AtomicLong(10_000_000_000L);
        RateLimiterService limiter = new RateLimiterService(
                clock::get,
                true,
                2,
                Duration.ofMinutes(5).toNanos(),
                false
        );
        RateLimitRule rule = new RateLimitRule(5, 5, Duration.ofMinutes(1));

        assertThat(limiter.tryConsume("s", "k1", rule).allowed()).isTrue();
        assertThat(limiter.tryConsume("s", "k2", rule).allowed()).isTrue();
        // Max capacity reached -> new key rejected safely
        assertThat(limiter.tryConsume("s", "k3", rule).allowed()).isFalse();

        // Advance past idle TTL -> eviction frees room
        clock.addAndGet(Duration.ofMinutes(6).toNanos());
        assertThat(limiter.evictIdleBuckets()).isEqualTo(2);
        assertThat(limiter.bucketCount()).isZero();
        assertThat(limiter.tryConsume("s", "k3", rule).allowed()).isTrue();
    }
}
