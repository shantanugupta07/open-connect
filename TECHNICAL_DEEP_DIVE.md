# Open-Connect — Complete Technical Deep Dive

This guide explains **every technical detail** of how Open-Connect works under the hood — from authentication and real-time messaging to 1080p WebRTC calls, system audio mixing, native OS remote desktop control, and multi-GB peer-to-peer file transfers.

---

## 1. High-Level Architecture & Tech Stack

Open-Connect is designed as a **single-server, ultra-lightweight, self-hosted** messaging and collaboration platform. Every heavy media/file workload (voice, video, screen share, remote control, large files) runs **peer-to-peer (P2P) via WebRTC**, keeping the central server fast and cheap to run.

```mermaid
flowchart TB
  subgraph Clients["Clients (Same React + Vite Bundle)"]
    Web["Browser\n(HTTPS LAN / Web)"]
    Win["Windows Desktop\n(Tauri v2 · 9.2 MB\nEdge WebView2 + Rust enigo)"]
    Lin["Linux Desktop\n(Electron Chromium +\n1.9 MB Rust enigo sidecar)"]
  end

  subgraph Server["Single Self-Hosted Server"]
    API["Spring Boot 4.2 (Java 21)\nVirtual Threads · REST + Raw WS /ws"]
    PG["PostgreSQL 18\nUsers, Channels, Messages,\nUUIDv7, Full-Text Search (tsvector)"]
    MinIO["MinIO (S3-compatible)\nStored Docs ≤ 5 MB\nPre-signed PUT / GET"]
  end

  Clients <-->|"REST HTTPS + WebSocket /ws\n(Chat, Presence, WebRTC Signaling)"| API
  Clients <-->|"Direct Pre-signed Upload/Download\n(Docs ≤ 5 MB)"| MinIO
  API --> PG
  API -->|"Presign URLs"| MinIO
  Web <-.->|"Direct WebRTC P2P (DTLS Encrypted)\nAudio, 1080p Video, Screen, Control, P2P Files"| Win
  Lin <-.->|"Direct WebRTC P2P (DTLS Encrypted)"| Win
```

### Why These Technologies Were Chosen
| Layer | Technology | Why |
|---|---|---|
| **Backend** | Java 21 + Spring Boot 4.2 + Virtual Threads | Virtual threads handle thousands of concurrent WebSocket connections with minimal RAM and simple synchronous JDBC code. |
| **Database** | PostgreSQL 18 + Flyway | Native `UUIDv7` (time-ordered UUIDs), `tsvector` + GIN full-text search, JSONB, and ACID transactions without needing Elasticsearch or Redis for a single server. |
| **Object Storage** | MinIO (`pgsty/minio`) | S3-compatible self-hosted storage; clients upload/download directly via pre-signed URLs so file bytes never pass through Spring Boot RAM. |
| **Frontend** | Vite 6 + React 19 + TypeScript + Tailwind v4 + Zustand v5 + Dexie | ~150 kB gzipped SPA, instant startup via IndexedDB local cache (`Dexie`), zero heavy UI framework bloat. |
| **Windows Desktop** | Tauri v2 (Rust + Edge WebView2) | 9.2 MB portable `.exe` using Windows' built-in Chromium-based Edge WebView2 + native Rust `enigo` for OS mouse/keyboard control. |
| **Linux Desktop** | Electron + 1.9 MB Rust `enigo` sidecar | Ubuntu 22.04 ships `libwebkit2gtk-4.1` compiled with `ENABLE_WEB_RTC=OFF`; Electron bundles Chromium so WebRTC works on every Linux distro, while reusing our exact Rust `enigo` engine as a tiny sidecar. *(Tauri Linux config stays ready for Ubuntu 24.04+.)* |

---

## 2. Authentication, Security & Zero-Flash Sessions

### Token Architecture (`backend/.../auth/`)
1. **Password Hashing:** Passwords are hashed with **BCrypt** (`PasswordEncoder`). Plaintext passwords are never stored.
2. **Short-Lived JWT Access Token (15 min):** Signed with HMAC-SHA256 (`JwtService`), sent in `Authorization: Bearer <token>` on every REST call.
3. **Rotating Refresh Token (30 days):** Stored in PostgreSQL (`refresh_tokens`) as a **SHA-256 hash** (never raw). Every refresh rotates the token and revokes the old one.
4. **Password Change (`POST /api/v1/auth/password`):** Verifies the current password, updates the BCrypt hash, **revokes all refresh tokens for other devices**, and issues fresh tokens for the current device.
5. **Single-Use WebSocket Tickets (`POST /api/v1/auth/ws-ticket`):**
   - Browser WebSockets cannot send custom `Authorization` headers during handshake.
   - Putting a long-lived JWT in `?token=...` leaks it into server/proxy logs.
   - Instead, the client requests a **30-second, single-use random ticket** over REST, connects to `ws://host/ws?ticket=<ticket>`, and `TicketHandshakeInterceptor` atomically consumes and validates it before upgrading to WebSocket.
6. **Zero-Flash Session Bootstrap (`useChatStore.ts`):**
   - On page refresh, `isBootstrapping` starts as `true` so the app shows a clean splash screen while verifying/refreshing the saved session, preventing `AuthScreen` from flashing for a split second before the workspace loads.

---

## 3. Real-Time Messaging, Channels, Reactions & Search

### How Sending & Receiving a Message Works
1. **Optimistic UI + Idempotency:**
   - When you hit Enter in `Composer.tsx`, the frontend generates a `clientMsgId` (UUID), immediately appends the message locally (`pending: true`), and sends a `msg.send` JSON frame over `/ws`.
   - `ChatWebSocketHandler` calls `MessageService.sendMessage(...)`, which enforces a unique `(channel_id, client_msg_id)` constraint in Postgres — if the network drops and the client retries, Postgres prevents duplicate messages.
2. **Real-Time Fan-Out (`InMemorySessionRegistry`):**
   - The backend maintains a `ConcurrentHashMap<UUID, Set<WebSocketSession>>` mapping each `userId` to all of their active tabs/devices.
   - On save, the server sends `msg.ack` to the sender's session and broadcasts `msg.new` to every member of the channel currently online.
3. **Time-Ordered Cursor Pagination (UUIDv7):**
   - Messages use **UUIDv7** primary keys (first 48 bits = Unix timestamp in ms).
   - Fetching older messages uses `WHERE channel_id = :id AND id < :cursor ORDER BY id DESC LIMIT 50` — an O(log N) B-Tree index scan that never drifts like `OFFSET` pagination.
4. **Offline Cache (`frontend/src/db/cache.ts`):**
   - `Dexie` (IndexedDB) caches channels and recent messages locally so switching channels or reloading feels instantaneous; on WebSocket reconnect, the client fetches only messages `after` the last cached message ID.
5. **Presence with 5-Second Grace Period (`InMemorySessionRegistry`):**
   - When a user refreshes their browser, the WebSocket closes and reconnects ~300 ms later.
   - Instead of immediately broadcasting `OFFLINE` (which would blink every peer's green dot), `scheduleOffline()` waits **5 seconds**; if the user reconnects within 5s, the timer is cancelled silently!
6. **Channels, Groups & Per-User DM Archive / Delete (`V3__channel_member_archive_clear.sql`):**
   - `PUBLIC` (discoverable & joinable), `PRIVATE` (invite-only), `GROUP` (multi-user private chat), and `DM` (enforced unique 1-on-1 via a sorted `dm_pair_key`).
   - **Archive DM:** Sets `channel_members.archived_at` for *only* that user (hidden into an "Archived" collapsible section; auto-unarchives if a new message arrives).
   - **Delete DM:** Sets `channel_members.cleared_before_message_id` to a max UUIDv7 timestamp watermark — all older messages are hidden for *only* that user while preserving the other person's history.
   - **Leave Channel:** Removes membership; if the leaving user was the last `OWNER`, ownership automatically transfers to the longest-standing remaining member (or deletes the channel if empty).
7. **Full-Text Search (`GET /api/v1/search`):**
   - PostgreSQL 18 maintains a generated `tsvector` column with a **GIN index** on `messages.body`, returning ranked, highlighted search matches across all channels the user belongs to.

---

## 4. Server File Attachments (≤ 5 MB via MinIO)

Used for **persistent files** in channels, groups, and DMs (even when recipients are offline):

1. **Pre-Sign (`POST /api/v1/attachments/presign`):** Client sends filename, MIME type, size (≤ 5 MB), and SHA-256 hash. Spring Boot creates a `PENDING` row in `attachments` and returns a short-lived MinIO **pre-signed PUT URL**.
2. **Direct Upload:** Browser/desktop uploads the file **directly to MinIO** (Spring Boot never buffers the file bytes in memory).
3. **Magic-Byte Verification (`POST /api/v1/attachments/{id}/complete`):** Spring Boot reads the first bytes from MinIO, verifies the real file signature (magic bytes) matches the declared MIME type, and marks it `READY`.
4. **Download:** Clicking an attachment fetches a short-lived **pre-signed GET URL** directly from MinIO.
5. **Orphan Cleanup:** A scheduled job deletes unattached `PENDING` uploads older than 1 hour from both MinIO and Postgres.

---

## 5. Voice Calls, 1080p Video Calls, Screen Share & System Audio

### How WebRTC Signaling Works (`WsProtocol.java`, `InMemoryCallRegistry.java`, `voiceCallManager.ts`)
WebRTC connects two browsers/desktop apps **directly peer-to-peer**, but first they need to exchange connection metadata (**SDP** + **ICE candidates**) via our Spring Boot WebSocket:

```mermaid
sequenceDiagram
  participant A as Caller
  participant S as Spring Boot /ws
  participant B as Callee

  A->>S: call.invite (channelId, AUDIO | VIDEO)
  S->>A: call.ringing (callId)
  S->>B: call.incoming (callId, caller)
  B->>S: call.accept (callId)
  S->>A: call.accepted (callId)
  S->>B: call.handled (other tabs stop ringing)
  A->>S: call.offer (SDP Offer)
  S->>B: call.offer
  B->>S: call.answer (SDP Answer)
  S->>A: call.answer
  A<-->S: call.ice ↔ B (Network IP/Port candidates)
  Note over A,B: Direct Encrypted P2P Media (SRTP / DTLS)
```

### Key Media Engineering Details (`frontend/src/rtc/voiceCallManager.ts`)
1. **Zero-Renegotiation Track Swapping (`replaceTrack`):**
   - Both caller and callee always pre-allocate one `sendrecv` **audio transceiver** and one `sendrecv` **video transceiver** (even if the PC has no mic or webcam!).
   - Turning the camera on/off or starting/stopping screen share simply calls `videoSender.replaceTrack(newTrack)` — **no new SDP offer/answer round-trip needed**!
2. **1080p Quality & Bitrate Tuning (`applyVideoEncodingQuality`):**
   - Webcam: `1920×1080 @ 30fps`, `maxBitrate: 2.5 Mbps`, `degradationPreference: 'balanced'`.
   - Screen Share: `1920×1080 @ 30fps`, `maxBitrate: 4.5 Mbps`, `degradationPreference: 'maintain-resolution'` (keeps small desktop text crisp instead of downscaling).
3. **System / Video Audio Mixing (Works Even Minimized & Without Speakers):**
   - **Windows (Tauri WebView2 / Browser):** `getDisplayMedia({ video, audio })` captures WASAPI loopback audio directly from the Windows Audio Engine.
   - **Linux (Electron):** `electron/main.cjs` sets `backgroundThrottling: false` (so minimized windows never stall audio) and `acquireLinuxMonitorAudioFallback()` locates PulseAudio/PipeWire's `Monitor of ...` loopback device (including `Monitor of Dummy Output` when no physical speakers are plugged in!).
   - **Web Audio Mixer:** `AudioContext` + `MediaStreamAudioDestinationNode` mixes the **Microphone track** + **System Audio track** into a single outgoing track swapped onto `audioSender`, allowing independent mic mute and system-audio mute.
4. **Synthesized Ringtone:** Uses pure Web Audio API oscillators (zero `.mp3`/`.wav` assets), unlocked on the user's first pointer/key interaction to satisfy browser autoplay policies.

---

## 6. Remote Desktop Control ("Request Access")

Browsers are sandboxed and **cannot** move the OS mouse or press OS keys. Open-Connect solves this cleanly by pairing **WebRTC `RTCDataChannel`** with a tiny **native Rust `enigo` engine**.

### End-to-End Flow
1. **Explicit Consent Handshake (over `/ws`):**
   - Viewer clicks **Request Control** → sends `call.control.request`.
   - Host sees an **Allow / Deny** banner → clicking **Allow** arms the native OS engine (`setNativeControlArmed(true)`) and sends `call.control.grant(granted: true)`.
2. **Letterbox-Aware Coordinate Mapping (`CallOverlay.tsx`):**
   - The shared screen uses `object-contain`, which can add black bars if the two monitors have different aspect ratios.
   - `computeNormalizedVideoCoords()` calculates the exact rendered video rectangle inside `<video>`, converts `(clientX, clientY)` into normalized `(0.0 .. 1.0, 0.0 .. 1.0)` coordinates, and ignores clicks on black bars.
   - Mouse moves are throttled to **60 Hz (16 ms)**; keyboard events are captured on `window` in capture phase so clicking overlay buttons never drops keystrokes.
3. **Low-Latency P2P Transport (`RTCDataChannel("remote-control")`):**
   - Compact JSON events (`{t:"move", x, y}`, `{t:"down"|"up", btn, x, y}`, `{t:"wheel", dx, dy}`, `{t:"key", action, code, key}`) stream directly over WebRTC DataChannel with <5 ms LAN latency.
4. **Native OS Injection (`frontend/src-tauri/src/remote_control.rs`):**
   - Uses Rust's **`enigo`** crate:
     - **Windows:** Win32 `SendInput` API.
     - **Linux:** X11 `XTest` extension.
   - Multiplies `(x, y)` by `enigo.main_display()` resolution `(w, h)` and injects absolute mouse movement, clicks, scroll steps, and mapped keys.
5. **Defense-in-Depth Security Gates:**
   - **Windows Tauri:** Rust enforces a `CONTROL_ARMED: AtomicBool` flag (defaults `false`); every input frame is dropped unless armed.
   - **Linux Electron:** Electron spawns the 1.9 MB `open-connect-input-helper` sidecar process **only when armed**, pipes JSON-lines over `stdin`, and **immediately `SIGKILL`s the process** on Release, Screen Share Stop, Call End, or Window Close.
   - **Global Panic Kill-Switch:** Both Tauri and Electron register an OS-wide **`Ctrl+Shift+Escape`** global shortcut that works even if another app has focus — instantly disarming/killing the injector and notifying the UI.

---

## 7. Direct Peer-to-Peer (P2P) File Transfer (Multi-GB, Zero Server Storage)

Unlike MinIO attachments (≤ 5 MB), **Send P2P** streams files of **any size** directly between two online DM users:

1. **Signaling (`InMemoryP2pTransferRegistry.java` + `ChatWebSocketHandler.java`):**
   - `p2p.offer` → `p2p.incoming` (receiver sees Accept/Decline card) → `p2p.accept` → `p2p.sdp.offer` / `p2p.sdp.answer` / `p2p.ice`.
   - Completely independent of voice/video calls (uses its own `RTCPeerConnection` per transfer).
2. **Chunked Streaming with Backpressure (`frontend/src/rtc/p2pFileManager.ts`):**
   - Sender slices the `File` in **64 KB (`65536 B`) chunks** (`file.slice().arrayBuffer()`).
   - Monitors `dc.bufferedAmount`: pauses if > **1 MB** and resumes on `bufferedamountlow` (**256 KB**) — saturating gigabit LAN without exhausting memory.
   - Sends `{"type":"eof","bytes":fileSize}` at the end; receiver verifies exact byte count and replies `{"type":"ack"}`.
3. **Direct-to-Disk Streaming (`desktopBridge.ts`, `p2p_file.rs`, `electron/main.cjs`):**
   - Instead of holding gigabytes in RAM, chunks stream straight to disk as they arrive:
     - **Linux Electron:** Native Save dialog → Node `fs.createWriteStream` (with `drain` backpressure) + `shell.showItemInFolder`.
     - **Windows Tauri:** Rust `BufWriter<File>` writing directly into `Downloads` (auto-renaming collisions) + `explorer /select,<path>`.
     - **Chrome / Edge Browser:** Native `window.showSaveFilePicker()` → `FileSystemWritableFileStream`.
     - **Fallback (Firefox):** In-memory `Blob` download.
   - Partial files are automatically deleted if a transfer is cancelled or fails.

---

## 8. Key Project Files Map

| Area | Key Files |
|---|---|
| **Backend Config & Migrations** | `backend/src/main/resources/application.yaml`, `backend/src/main/resources/db/migration/V1..V3*.sql` |
| **Auth & Security** | `backend/.../auth/{AuthController,AuthService,JwtService}.java` |
| **Channels & Messages** | `backend/.../channel/{ChannelController,ChannelService}.java`, `backend/.../message/{MessageService,AttachmentService}.java` |
| **Realtime WS & Signaling** | `backend/.../realtime/{ChatWebSocketHandler,WsProtocol,InMemorySessionRegistry,InMemoryCallRegistry,InMemoryP2pTransferRegistry}.java` |
| **Frontend API & Stores** | `frontend/src/api/{client,ws,types}.ts`, `frontend/src/store/{useChatStore,useCallStore,useP2pStore,useThemeStore}.ts` |
| **WebRTC & Desktop Bridge** | `frontend/src/rtc/{voiceCallManager,p2pFileManager,desktopBridge}.ts` |
| **UI Components** | `frontend/src/components/{AuthScreen,Sidebar,ChatPane,Composer,CallOverlay,P2pTransferOverlay,SettingsModal,SearchModal}.tsx` |
| **Tauri (Windows / Ubuntu 24+)** | `frontend/src-tauri/{Cargo.toml,tauri.conf.json}`, `frontend/src-tauri/src/{lib,remote_control,p2p_file}.rs`, `frontend/src-tauri/src/bin/input_helper.rs` |
| **Electron (Linux Ubuntu 22+)** | `frontend/electron/{main.cjs,preload.cjs}` |
| **CI / Infrastructure** | `docker-compose.yml`, `.github/workflows/build-desktop.yml` |

---

## 9. Quick Reference Commands

```bash
# 1. Start MinIO (self-hosted S3 storage for ≤ 5 MB docs)
docker compose up -d

# 2. Start Backend (or run BackendApplication in IntelliJ)
cd backend && ./gradlew bootRun

# 3. Run Browser Dev Server (HTTPS on LAN)
cd frontend && npm run dev -- --host

# 4. Run Linux Desktop App (Electron + Rust enigo sidecar)
cd frontend && npm run electron:start

# 5. Package Linux Electron Installers (.AppImage & .deb)
cd frontend && npm run electron:build

# 6. Cross-Compile Portable Windows .exe (9.2 MB) from Linux
cd frontend && npm run tauri build -- --runner cargo-xwin --target x86_64-pc-windows-msvc --no-bundle
```
