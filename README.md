# Open-Connect

**Open-Connect** is a lightweight, self-hosted, single-server team communication and collaboration platform — combining real-time chat, in-house 1-on-1 and multi-user voice/video calls, 1080p screen sharing with remote desktop control, and direct peer-to-peer (P2P) multi-GB file transfers, with **zero third-party media servers** and **no Redis required**.

It runs as a **Web App**, a native **Windows Desktop App** (Tauri v2 + Rust), and a **Linux / macOS Desktop App** (Electron + Rust input helper).

---

## Key Features

### Real-Time Messaging & Channels
- **Public Channels, Private Channels, Group Chats, and Direct Messages (DMs)** with archiving, DM deletion, and member management.
- **Interactive Chat:** Emoji picker, message reactions, `@mentions` (`@username`, `@everyone`, `@channel`), live typing indicators, online/offline presence (with disconnect grace period), message editing/deletion, and full-text search (`Ctrl+K`).
- **Offline-First Local Cache:** IndexedDB (`Dexie`) caching for instant channel switching and message history recovery on reconnect.
- **Customizable UI:** Dark & Light themes, Single-side (Slack-style) or Both-sides (WhatsApp-style) chat layout, Caps Lock indicator, and password visibility toggle.

### In-House Voice & Video Calling (Zero 3rd-Party Media Servers)
- **1-on-1 DM Calls:** End-to-end encrypted (DTLS-SRTP) WebRTC voice & 1080p video calls with synthesized ringtone and collapsible Teams-style controls.
- **Multi-User Group Calls (up to 8 participants):** Built-in **Adaptive WebRTC Mesh** for Public, Private, and Group channels with automatic bitrate/resolution scaling (`1080p → 720p → 480p`), active-speaker detection, Spotlight + Filmstrip layout, and live **"Join Call (N)"** badges in the sidebar and channel header.
- **Teams-Style Call Escalation:** Adding a user during a 1-on-1 DM call automatically creates a new `GROUP` chat with all participants, upgrades the call into a group call room, and rings the newly invited teammate.
- **LAN-Ready WebRTC:** Automatic `.local` mDNS ICE candidate resolution in the backend so LAN calls work reliably across Linux and Windows machines.

### Screen Sharing, System Audio & Remote Desktop Control ("Request Access")
- **1080p Screen Sharing + System Audio Mixing:** Shares screen audio alongside microphone input via Web Audio API (WASAPI loopback on Windows, PulseAudio/PipeWire monitor on Linux).
- **Remote Desktop Access:** During a 1-on-1 screen share, the viewer can request mouse & keyboard control. Once approved by the host, inputs are sent over a WebRTC DataChannel and injected natively via Rust (`enigo`).
- **Safety Panic Shortcut:** Host can instantly revoke remote control at any time with `Ctrl + Shift + Esc`.

### File Sharing (MinIO + Direct P2P Multi-GB Transfers)
- **Channel Attachments:** Presigned upload/download via self-hosted MinIO (proxied over HTTPS for LAN compatibility).
- **Direct Peer-to-Peer (P2P) File Transfer:** Send multi-GB files directly between online peers over WebRTC DataChannels with **zero server storage**, real-time speed/progress tracking, UDP-safe backpressure, and coalesced direct-to-disk streaming (1 MB batches via Electron streams, Tauri raw binary IPC, or File System Access API).

### Desktop Notifications & Security
- **Smart OS Notifications & System Tray:** Desktop/browser banners + synthesized Web Audio chime for DMs, `@mentions`, calls, and P2P transfers (suppressed when already viewing the active channel), configurable under **Settings → Notifications**. Electron minimizes to the system tray on close so calls and alerts keep arriving.
- **Security & Production Hardening:** JWT access tokens + rotating refresh tokens (with multi-device revocation on password change), BCrypt-12 password hashing, single-use WebSocket auth tickets, and a zero-dependency **in-memory Token Bucket rate limiter** protecting login, registration, token refresh, password change, and WebSocket message/invite flooding.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Java 21, Spring Boot 4.2, Spring Security, Spring WebSocket, JPA/Hibernate, Flyway, Gradle |
| **Database & Object Storage** | PostgreSQL 18, MinIO (S3-compatible) |
| **Frontend** | React 19, TypeScript, Vite 6, Tailwind CSS v4, Zustand v5, Dexie (IndexedDB), WebRTC |
| **Desktop Clients** | **Windows:** Tauri v2 + Rust (`enigo`, raw binary IPC) · **Linux & macOS (Apple Silicon):** Electron + Rust `open-connect-input-helper` sidecar |

---

## Repository Structure

```text
open-connect/
├── backend/                  # Spring Boot 4.2 API, WebSocket signaling & rate limiter
│   └── src/main/java/com/openconnect/backend/
│       ├── auth/             # Auth, JWT, refresh tokens, WS tickets, HTTP rate-limit filter
│       ├── channel/          # Public/Private/Group channels, DMs, memberships
│       ├── message/          # Messages, reactions, full-text search
│       ├── attachment/       # MinIO presigned upload/download
│       ├── realtime/         # WebSocket router, chat/call/group-call/P2P handlers & registries
│       ├── common/           # Token bucket rate limiter, exceptions, client IP resolver
│       └── config/           # Security, WebSocket, MinIO & app properties
├── frontend/                 # React 19 + Vite + Tauri + Electron app
│   ├── src/
│   │   ├── api/              # REST & WebSocket clients
│   │   ├── rtc/              # 1-on-1 call, Adaptive Mesh group call, P2P file manager, desktop bridge
│   │   ├── store/            # Zustand stores (chat, 1-on-1 call, group call, P2P, theme)
│   │   ├── components/       # ChatPane, Sidebar, CallOverlay, GroupCallOverlay, SettingsModal, etc.
│   │   └── utils/            # Notifications, mentions, avatars, crypto
│   ├── electron/             # Linux Electron shell (main.cjs, preload.cjs, tray, sidecar)
│   └── src-tauri/            # Windows Tauri v2 Rust backend (enigo remote input, P2P disk writer)
├── docker-compose.yml        # Local PostgreSQL & MinIO services
├── ARCHITECTURE.md           # System & data model architecture
└── TECHNICAL_DEEP_DIVE.md    # Deep dive into messaging, WebRTC calls, remote access & P2P internals
```

---

## Getting Started

### Prerequisites
- **Java 21+**
- **Node.js 20+** & `npm`
- **PostgreSQL 16+** & **MinIO** (or Docker via `docker-compose.yml`)
- **Rust & Cargo** *(optional — only needed to build desktop apps)*

### 1. Start Infrastructure (PostgreSQL & MinIO)
```bash
docker compose up -d
```

### 2. Run the Backend
Default port: `8120` (configured in `backend/src/main/resources/application.yaml`).
```bash
cd backend
./gradlew bootRun
```

### 3. Run the Frontend (Web / LAN Dev Server)
Default port: `5173` (HTTPS enabled for LAN WebRTC camera/mic/screen-share access).
```bash
cd frontend
npm install
npm run dev -- --host
```

### 4. Run or Build Desktop Apps

- **macOS — Apple Silicon (Electron + Rust remote-input sidecar):**
  ```bash
  cd frontend
  npm run electron:start       # Run locally
  npm run electron:build:mac   # Build unsigned arm64 .dmg & .zip into release-electron/
  ```
  > **macOS Permissions & Unsigned App Note:** For local/learning builds without an Apple Developer ID, open the installed app via **Right-click → Open** (or run `xattr -cr /Applications/Open-Connect.app`) once. Grant **Camera**, **Microphone**, **Screen & System Audio Recording** (for screen share), and **Accessibility** (for remote desktop control) under **System Settings → Privacy & Security**.

- **Linux (Electron + Rust remote-input sidecar):**
  ```bash
  cd frontend
  npm run electron:start     # Run locally
  npm run electron:build     # Build AppImage & .deb into release-electron/
  ```

- **Windows (Tauri v2 portable `.exe`, cross-compiled from Linux via `cargo-xwin`):**
  ```bash
  cd frontend
  npm run tauri build -- --runner cargo-xwin --target x86_64-pc-windows-msvc --no-bundle
  ```

---

## Running Tests

- **Backend (unit + integration tests):**
  ```bash
  cd backend
  ./gradlew test
  ```
- **Frontend (TypeScript check + production bundle):**
  ```bash
  cd frontend
  npm run build
  ```

---

## Additional Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — Core architecture, database schema, and API design.
- [TECHNICAL_DEEP_DIVE.md](TECHNICAL_DEEP_DIVE.md) — Detailed technical walkthrough of messaging, WebRTC calling, screen sharing, remote control, and P2P file transfer.
