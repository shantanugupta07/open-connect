package com.openconnect.backend.common.util;

import java.util.UUID;

/**
 * Utility helpers for time-ordered UUIDv7 identifiers (RFC 9562).
 */
public final class UuidV7 {

    private UuidV7() {
    }

    /**
     * Returns the upper-bound UUIDv7 for the current instant (plus 1 ms),
     * guaranteed to sort strictly after all UUIDv7 rows created up to now.
     */
    public static UUID maxNow() {
        long ms = System.currentTimeMillis() + 1L;
        long msb = (ms << 16) | 0x7FFFL;
        long lsb = 0xBFFFFFFFFFFFFFFFL;
        return new UUID(msb, lsb);
    }
}
