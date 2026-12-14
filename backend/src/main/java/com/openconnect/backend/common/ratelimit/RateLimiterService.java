package com.openconnect.backend.common.ratelimit;

import com.openconnect.backend.config.AppProperties;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * In-memory, bounded-heap Token Bucket rate limiter (zero external dependencies).
 */
@Service
public class RateLimiterService {

    private static final Logger log = LoggerFactory.getLogger(RateLimiterService.class);
    private static final int DEFAULT_MAX_BUCKETS = 50_000;
    private static final long DEFAULT_IDLE_TTL_NANOS = Duration.ofMinutes(15).toNanos();

    private final ConcurrentHashMap<String, TokenBucket> buckets = new ConcurrentHashMap<>();
    private final LongSupplier nanoClock;
    private final boolean enabled;
    private final int maxBuckets;
    private final long idleTtlNanos;
    private final ScheduledExecutorService cleaner;

    @Autowired
    public RateLimiterService(AppProperties appProperties) {
        this(
                System::nanoTime,
                appProperties.rateLimit() == null || appProperties.rateLimit().enabled(),
                DEFAULT_MAX_BUCKETS,
                DEFAULT_IDLE_TTL_NANOS,
                true
        );
    }

    public RateLimiterService(
            LongSupplier nanoClock,
            boolean enabled,
            int maxBuckets,
            long idleTtlNanos,
            boolean startCleaner
    ) {
        this.nanoClock = nanoClock;
        this.enabled = enabled;
        this.maxBuckets = maxBuckets;
        this.idleTtlNanos = idleTtlNanos;
        if (startCleaner) {
            this.cleaner = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "rate-limit-cleaner");
                t.setDaemon(true);
                return t;
            });
            this.cleaner.scheduleAtFixedRate(this::evictIdleBuckets, 5, 5, TimeUnit.MINUTES);
        } else {
            this.cleaner = null;
        }
    }

    public boolean isEnabled() {
        return enabled;
    }

    public RateLimitResult tryConsume(String scope, String key, RateLimitRule rule) {
        if (!enabled) {
            return RateLimitResult.allow(rule.capacity());
        }
        String bucketKey = scope + ":" + key;
        long now = nanoClock.getAsLong();

        TokenBucket bucket = buckets.get(bucketKey);
        if (bucket == null) {
            if (buckets.size() >= maxBuckets) {
                evictIdleBuckets();
                if (buckets.size() >= maxBuckets) {
                    // Safety valve: shed load instead of allowing unbounded heap growth
                    log.warn("[RATE_LIMIT] Bucket map reached cap ({}), rejecting new key in scope={}", maxBuckets, scope);
                    return RateLimitResult.reject(5);
                }
            }
            bucket = buckets.computeIfAbsent(bucketKey, k -> new TokenBucket(rule, now));
        }

        return bucket.tryConsume(now);
    }

    public void remove(String scope, String key) {
        buckets.remove(scope + ":" + key);
    }

    public int evictIdleBuckets() {
        long cutoff = nanoClock.getAsLong() - idleTtlNanos;
        int removed = 0;
        for (var entry : buckets.entrySet()) {
            if (entry.getValue().lastAccessNanos() < cutoff) {
                if (buckets.remove(entry.getKey(), entry.getValue())) {
                    removed++;
                }
            }
        }
        return removed;
    }

    public int bucketCount() {
        return buckets.size();
    }

    public void clearAll() {
        buckets.clear();
    }

    @PreDestroy
    public void shutdown() {
        if (cleaner != null) {
            cleaner.shutdownNow();
        }
    }
}
