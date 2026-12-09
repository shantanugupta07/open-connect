# Open-Connect — System Architecture

> **Scope:** Single-server, self-hosted, lightweight messaging application (text + document attachments up to **5 MB**, no voice/video in v1).
> **Stack:** Vite + TypeScript + Tauri v2 · Java 21+ (Spring Boot, Virtual Threads) · PostgreSQL 18 · MinIO · Caddy/Nginx.

---

## 1. High-Level Architecture

All components run on a single self-hosted server (via Docker Compose or systemd), keeping operational overhead minimal while maintaining clean boundaries if you ever scale out later.

```mermaid
flowchart LR
    subgraph Clients["Clients (Single Codebase)"]
        Desktop["Desktop App (Tauri v2 + Vite)"]
        Web["Web Browser (Vite SPA)"]
    end

    subgraph Server["Self-Hosted Server"]
        Proxy["Reverse Proxy (Caddy / Nginx)\nTLS, 5 MB Body Limit, Routing"]

        subgraph Backend["Spring Boot (Java 21+ Virtual Threads)"]
            REST["REST API\nAuth, Sync, Search, Presign"]
            WS["WebSocket Gateway\nReal-time Fan-out & Presence"]
            Mem["In-Memory Registry\nSessions, Typing, Rate Limits"]
            Jobs["Scheduled Jobs\nOrphan File & Token Cleanup"]
        end

        PG[("PostgreSQL 18\nUUIDv7, FTS, ACID Store")]
        MinIO[("MinIO (S3)\nDocs <= 5 MB")]
    end

    Desktop -- "HTTPS / WSS" --> Proxy
    Web -- "HTTPS / WSS" --> Proxy

    Proxy -- "/api/* & /ws" --> Backend
    Proxy -- "/storage/* (Presigned)" --> MinIO

    REST --> PG
    REST -- "Presign & Verify" --> MinIO
    WS --> PG
    WS <--> Mem
    Jobs --> PG
    Jobs --> MinIO
```

### Why This Beats Slack/Teams on Footprint
1. **Desktop Client (Tauri v2):** Uses the OS native webview instead of bundling Chromium. Target runtime RAM: **40–80 MB** (vs. 500 MB–1 GB+).
2. **Local-First Client Cache (IndexedDB):** Recent channels and messages live locally in the client. Opening the app or switching channels renders immediately from IndexedDB while a lightweight delta sync runs in the background.
3. **No Redis Required in v1:** With a single Spring Boot instance, in-memory `ConcurrentHashMap` registries handle active WebSocket sessions, online presence, and typing indicators with zero network hops.
   > **Tip:** Hide the in-memory session/presence registry behind Java interfaces (`EventBroadcaster`, `PresenceStore`). If you ever add a second backend node, you only swap those implementations to Redis Pub/Sub without touching business logic.

---

## 2. Database Design (PostgreSQL 18)

PostgreSQL 18 introduces **native `uuidv7()`**, which generates time-ordered UUIDs directly in the database. Using `UUIDv7` for `messages.id` gives globally unique IDs that sort chronologically—making cursor pagination (`WHERE id < :cursor`) fast and index-friendly without composite `(created_at, id)` keys.

### Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ REFRESH_TOKENS : "has"
    USERS ||--o{ CHANNEL_MEMBERS : "joins"
    CHANNELS ||--o{ CHANNEL_MEMBERS : "contains"
    CHANNELS ||--o{ MESSAGES : "has"
    USERS ||--o{ MESSAGES : "authors"
    MESSAGES ||--o{ MESSAGES : "thread_replies"
    MESSAGES ||--o{ ATTACHMENTS : "includes"
    USERS ||--o{ ATTACHMENTS : "uploads"

    USERS {
        uuid id PK
        text username UK
        text email UK
        text password_hash
        text display_name
        text avatar_key
        timestamptz created_at
    }

    CHANNELS {
        uuid id PK
        text type "DM | GROUP | PUBLIC | PRIVATE"
        text name
        text dm_pair_key UK "sorted user IDs for DMs"
        uuid created_by FK
        timestamptz created_at
    }

    CHANNEL_MEMBERS {
        uuid channel_id PK,FK
        uuid user_id PK,FK
        text role "OWNER | ADMIN | MEMBER"
        uuid last_read_message_id
        timestamptz joined_at
    }

    MESSAGES {
        uuid id PK "uuidv7()"
        uuid channel_id FK
        uuid sender_id FK
        uuid client_msg_id "idempotency key"
        uuid thread_root_id FK "nullable"
        text body
        tsvector search_vector "generated"
        timestamptz edited_at
        timestamptz deleted_at
        timestamptz created_at
    }

    ATTACHMENTS {
        uuid id PK "uuidv7()"
        uuid message_id FK "nullable while PENDING"
        uuid uploader_id FK
        text storage_key UK
        text filename
        text mime_type
        int size_bytes "CHECK <= 5242880"
        text sha256
        text status "PENDING | READY | ATTACHED"
        timestamptz created_at
    }
```

### Key Schema & Indexing Decisions

* **Idempotent Message Sends:** Unique index on `(sender_id, client_msg_id)` so network retries never create duplicate messages.
* **Fast Channel History (Cursor Pagination):** Composite B-Tree index on `messages (channel_id, id DESC)` where `deleted_at IS NULL`.
* **Built-in Full-Text Search:** Generated column on `messages`:
  ```sql
  search_vector tsvector GENERATED ALWAYS AS (
      to_tsvector('english', coalesce(body, ''))
  ) STORED
  ```
  Indexed with `GIN (search_vector)`. Instant search across channels without Elasticsearch.
* **Duplicate-Free DMs:** For `type = 'DM'`, store `dm_pair_key = LEAST(u1, u2) || ':' || GREATEST(u1, u2)` with a `UNIQUE` constraint so two users can never accidentally create duplicate DM threads.
* **Strict 5 MB DB Guardrail:** `CHECK (size_bytes > 0 AND size_bytes <= 5242880)` on `attachments`.
* **Migrations:** Managed via **Flyway** (`src/main/resources/db/migration/V1__init.sql`).

---

## 3. Real-Time Messaging Protocol (Raw WebSockets)

Using raw WebSockets with a compact JSON envelope (instead of STOMP) keeps both client and server overhead minimal.

### Connection & Authentication Flow
Never pass long-lived JWTs in WebSocket query strings (they leak into proxy/server logs). Instead, use a **one-time WS ticket**:
1. Client calls `POST /api/v1/auth/ws-ticket` (authenticated with `Authorization: Bearer <access_token>`).
2. Server generates a random 32-byte ticket, stores it in an in-memory map with a **30-second TTL** (single-use), and returns `{ "ticket": "..." }`.
3. Client connects to `wss://host/ws?ticket=...`. Server validates, immediately deletes the ticket, and registers the session.

### Message Send & Delivery Flow (Idempotent + Gapless)

```mermaid
sequenceDiagram
    participant C1 as Sender Client
    participant WS as Spring Boot WS Gateway
    participant PG as PostgreSQL 18
    participant C2 as Recipient Client

    C1->>C1: Render optimistic message (status: sending)
    C1->>WS: { type: "msg.send", clientMsgId, channelId, body, attachmentIds }
    WS->>PG: INSERT INTO messages ... ON CONFLICT (sender_id, client_msg_id) DO NOTHING
    PG-->>WS: Persisted row (server id = UUIDv7)
    WS-->>C1: { type: "msg.ack", clientMsgId, messageId, createdAt }
    WS-->>C2: { type: "msg.new", message: { ... } }
    C1->>C1: Mark message sent & save to IndexedDB
```

### Event Envelope Specification

**Client → Server**

| Event `type` | Payload | Behavior |
| :--- | :--- | :--- |
| `msg.send` | `{ clientMsgId, channelId, body, threadRootId?, attachmentIds? }` | Validates membership & attachments, persists, ACKs sender, fans out to channel members. |
| `msg.edit` | `{ messageId, body }` | Verifies sender ownership, updates `body` + `edited_at`, broadcasts `msg.updated`. |
| `msg.delete` | `{ messageId }` | Soft-deletes (`deleted_at = now()`), broadcasts `msg.deleted`. |
| `read.ack` | `{ channelId, lastReadMessageId }` | Updates `channel_members.last_read_message_id` (debounced/monotonically increasing). |
| `typing.start` | `{ channelId }` | Ephemeral in-memory broadcast to other online channel members (throttled to 1 per 3s). |
| `ping` | `{}` | Heartbeat every 25s; server drops dead connections after 60s without activity. |

**Server → Client**

| Event `type` | Payload |
| :--- | :--- |
| `msg.ack` | `{ clientMsgId, messageId, createdAt }` |
| `msg.new` | Full message object + attached file metadata |
| `msg.updated` | `{ messageId, channelId, body, editedAt }` |
| `msg.deleted` | `{ messageId, channelId }` |
| `typing` | `{ channelId, userId, expiresAt }` |
| `presence.update` | `{ userId, status: "ONLINE" \| "OFFLINE", lastSeenAt? }` |
| `error` | `{ code, message, refClientMsgId? }` |
| `pong` | `{}` |

### Handling Disconnects & Missed Messages
When a client reconnects (exponential backoff: 1s → 2s → 4s → max 30s):
1. Client fetches `GET /api/v1/sync?since=<last_known_message_id>` (or per-channel `after=<cursor>`).
2. Server returns all new/edited/deleted messages and unread counts since that cursor.
3. Client merges into IndexedDB and resumes live WebSocket updates.

---

## 4. Document Upload & Download Flow (MinIO, 5 MB Cap)

Files never pass through Spring Boot heap memory on upload or download—MinIO handles the binary stream directly via **pre-signed URLs**, keeping the Java server fast and low-memory.

```mermaid
sequenceDiagram
    participant Client as Vite / Tauri Client
    participant API as Spring Boot REST API
    participant PG as PostgreSQL 18
    participant MinIO as MinIO (via Reverse Proxy)

    Client->>Client: Check file.size <= 5 MB
    Client->>API: POST /api/v1/attachments/presign { filename, mimeType, sizeBytes, sha256 }
    API->>API: Validate size <= 5 MB & MIME allowlist
    API->>PG: INSERT attachment (status = PENDING)
    API-->>Client: { attachmentId, uploadUrl (5m TTL) }

    Client->>MinIO: PUT uploadUrl (binary file)
    MinIO-->>Client: 200 OK

    Client->>API: POST /api/v1/attachments/{id}/complete
    API->>MinIO: StatObject + read first 512 bytes (verify size <= 5 MB & magic bytes)
    API->>PG: UPDATE attachment SET status = READY
    API-->>Client: 200 OK

    Client->>API: WS msg.send { channelId, body, attachmentIds: [id] }
    API->>PG: Link attachment.message_id & status = ATTACHED
```

### Robustness & Security Rules for Attachments
* **3-Layer 5 MB Enforcement:**
  1. Client-side check before upload.
  2. Reverse proxy (`max_body_size 5MB` on `/storage/`).
  3. Server-side `StatObject` verification on `/complete` (if tampered/oversized, immediately delete from MinIO and reject).
* **Safe Downloads (Anti-XSS):** Pre-signed download URLs (`GET /api/v1/attachments/{id}/download`, 5-minute TTL) always set `Response-Content-Disposition: attachment; filename="..."` so malicious HTML/SVG uploads can never execute in the browser/webview origin.
* **Orphan Cleanup Job:** A `@Scheduled` Spring Boot job runs hourly to delete `PENDING` or unattached `READY` files older than 2 hours from both MinIO and PostgreSQL.

---

## 5. REST API Surface (v1)

| Group | Endpoint | Purpose |
| :--- | :--- | :--- |
| **Auth** | `POST /api/v1/auth/register` · `login` · `refresh` · `logout` | Argon2id auth, 15m JWT access token + rotating refresh token |
| | `POST /api/v1/auth/ws-ticket` | Issue 30s single-use WebSocket handshake ticket |
| **Channels** | `GET /api/v1/channels` | List user's channels + unread counts + last message preview |
| | `POST /api/v1/channels` | Create public/private/group channel or get-or-create DM |
| | `POST /api/v1/channels/{id}/members` | Add/invite member (or leave channel) |
| **Messages** | `GET /api/v1/channels/{id}/messages?before=<id>&limit=50` | Cursor-paginated history |
| | `GET /api/v1/channels/{id}/messages?after=<id>` | Gapless catch-up sync after reconnect |
| | `GET /api/v1/search?q=<query>&channelId?` | PostgreSQL full-text search across authorized channels |
| **Attachments** | `POST /api/v1/attachments/presign` | Reserve attachment & get MinIO upload URL |
| | `POST /api/v1/attachments/{id}/complete` | Verify uploaded object size & magic bytes |
| | `GET /api/v1/attachments/{id}/download` | Authorize channel membership & return short-lived download URL |

---

## 6. Spring Boot Project Structure (Recommended)

A **modular monolith** package layout keeps the codebase clean and easy to navigate:

```text
src/main/java/com/openconnect/
├── config/          # Security, WebSocket, Virtual Threads, MinIO client, Jackson
├── auth/            # User entity, JWT/Refresh tokens, WS ticket service
├── channel/         # Channels, DMs, membership, unread tracking
├── message/         # Message persistence, cursor queries, PostgreSQL FTS
├── attachment/      # Presigned URLs, magic-byte check, orphan cleanup job
└── realtime/        # Raw WebSocketHandler, EventBroadcaster, PresenceStore
```

### Key `application.yml` Settings for Java 21+ & Postgres 18
```yaml
spring:
  threads:
    virtual:
      enabled: true
  datasource:
    hikari:
      maximum-pool-size: 20   # Virtual threads can outrun DB connections; keep pool bounded
  flyway:
    enabled: true
```

---

## 7. Self-Hosted Deployment Topology

A single `docker-compose.yml` brings up the entire stack:
* **`caddy`**: Automatic HTTPS (Let's Encrypt or local self-signed), HTTP/2, WebSocket upgrade, 5 MB upload cap.
* **`backend`**: Spring Boot JAR (JVM tuned with `-XX:MaxRAMPercentage=70` — comfortably runs in 512 MB–1 GB RAM for hundreds of users).
* **`postgres:18-alpine`**: Persistent volume + nightly `pg_dump` cron backup.
* **`minio`**: Single-node S3 storage with a dedicated private bucket (`openconnect-attachments`).
