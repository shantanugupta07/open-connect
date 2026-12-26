# Open-Connect Desktop Build Guide (Linux, macOS, Windows & GitHub Actions)

This guide covers how to build the Open-Connect desktop application locally on **Linux**, **macOS (Apple Silicon)**, and **Windows 11**, as well as how to build all three automatically in the cloud using **GitHub Actions**.

---

## Platform Overview

| OS | Desktop Stack | Output Artifacts |
| :--- | :--- | :--- |
| **Linux (`x86_64`)** | Electron + Rust `open-connect-input-helper` sidecar | `.AppImage`, `.deb` (`frontend/release-electron/`) |
| **macOS (`arm64` Apple Silicon)** | Electron + Rust `open-connect-input-helper` sidecar | `.dmg`, `.zip` (`frontend/release-electron/`) |
| **Windows 11 (`x86_64`)** | Tauri v2 + Rust (`enigo`, raw binary IPC) | `.msi`, `.exe` NSIS installer, portable `.exe` (`frontend/src-tauri/target/release/`) |

> **Why Electron on Linux & macOS, and Tauri on Windows?**
> Screen sharing (`getDisplayMedia`) + system audio loopback + LAN WebRTC mDNS disabling require Chromium. Windows Tauri v2 uses **WebView2 (Chromium)**, while Linux (`WebKitGTK`) and macOS (`WKWebView`) use WebKit—so Electron (Chromium) is used on Linux and macOS for 100% feature parity.

---

## 1. Local Build: macOS (Apple Silicon `arm64`)

### Prerequisites
- **Node.js 20+** (`node -v`)
- **Xcode Command Line Tools**: `xcode-select --install`
- **Rust & Cargo**:
  ```bash
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
  source "$HOME/.cargo/env"
  ```

### Run & Build
```bash
cd frontend
npm ci

# Run locally in Electron
npm run electron:start

# Build unsigned arm64 .dmg and .zip into frontend/release-electron/
npm run electron:build:mac
```

### First-Launch Notes (Unsigned Local Build)
- Because there is no Apple Developer ID certificate, macOS Gatekeeper may block the first launch. Open the app via **Right-click → Open** once, or clear quarantine:
  ```bash
  xattr -cr /Applications/Open-Connect.app
  ```
- Grant permissions under **System Settings → Privacy & Security**:
  - **Camera** & **Microphone** (voice/video calls)
  - **Screen & System Audio Recording** (screen sharing)
  - **Accessibility** (remote desktop control)

---

## 2. Local Build: Linux (`x86_64`)

### Prerequisites (Ubuntu / Debian)
- **Node.js 20+**
- **Rust & Cargo**: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
- **System libraries** (for `enigo` X11 input injection and Cargo workspace libs):
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev \
    patchelf libxtst-dev libx11-dev libxdo-dev build-essential
  ```

### Run & Build
```bash
cd frontend
npm ci

# Run locally in Electron
npm run electron:start

# Build .AppImage and .deb into frontend/release-electron/
npm run electron:build
```

---

## 3. Local Build: Windows 11 (`x86_64`)

### Option A: Native Build on Windows 11 (Recommended)

#### Prerequisites
- **Node.js 20+**
- **Rust & Cargo** (install via [rustup.rs](https://rustup.rs) with the `x86_64-pc-windows-msvc` toolchain)
- **Visual Studio Build Tools 2022** with the **Desktop development with C++** workload
- **WebView2 Runtime** (pre-installed on Windows 11)

#### Build
```powershell
cd frontend
npm ci

# Build .msi and NSIS .exe installers (+ portable exe)
npm run tauri build
```
Outputs:
- Installers: `frontend/src-tauri/target/release/bundle/msi/*.msi` and `frontend/src-tauri/target/release/bundle/nsis/*.exe`
- Portable executable: `frontend/src-tauri/target/release/open-connect-desktop.exe`

### Option B: Cross-Compile Portable Windows `.exe` from Linux
If you have `cargo-xwin` installed on Linux:
```bash
cd frontend
npm run tauri build -- --runner cargo-xwin --target x86_64-pc-windows-msvc --no-bundle
```

---

## 4. Automated Cloud Builds with GitHub Actions

Yes — GitHub Actions natively provides **Ubuntu (`ubuntu-24.04`)**, **macOS Apple Silicon (`macos-14`)**, and **Windows (`windows-latest`)** cloud runners, so you can build all three platforms automatically on every push without needing all three machines locally.

The workflow is configured in [`.github/workflows/build-desktop.yml`](.github/workflows/build-desktop.yml).

### When It Runs
1. **On push to `master` or `main`**: Builds all 3 OS packages in parallel and uploads them as downloadable artifacts on the workflow run.
2. **On pushing a version tag (`v*`, e.g. `v1.0.0`)**: Builds all 3 OS packages and automatically publishes a **GitHub Release** with all installers attached.
3. **Manual trigger**: Click **Actions → Build Open-Connect Desktop → Run workflow** in GitHub at any time.

### How to Download Your Cloud Builds
- **After a normal push**: Open your repository on GitHub → **Actions** tab → click the latest workflow run → scroll down to **Artifacts** (`open-connect-linux`, `open-connect-macos-arm64`, `open-connect-windows`).
- **To create a permanent Release**:
  ```bash
  git tag v1.0.0
  git push origin v1.0.0
  ```
  All installers will appear under the **Releases** tab automatically.

### GitHub Actions Quota Note
- **Public repositories**: Free, unlimited standard runner minutes.
- **Private repositories**: GitHub Free includes 2,000 minutes/month. Note that **Linux = 1×**, **Windows = 2×**, and **macOS = 10×** minute multipliers. Rust & npm caching (`Swatinem/rust-cache` + `setup-node` cache) is enabled in the workflow to keep build times short.
  - *Tip:* If your repo is private and you only want cloud builds on demand or on releases (to save macOS minutes), you can remove the `branches: [master, main]` lines from `.github/workflows/build-desktop.yml` and trigger builds via tags or the **Run workflow** button.

---

## 5. Mobile App Builds: iOS & Android (`mobile/`)

The mobile app in `mobile/` is built with **React Native + `react-native-webrtc`** for full native Voice/Video Calling, Screen Sharing, and Direct P2P File Transfer.

### Local iOS Build (macOS + Xcode)
1. Install **Xcode** (Mac App Store) + iOS Simulator runtime, then install `cocoapods` and `watchman`:
   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   brew install cocoapods watchman
   ```
2. Install JS & CocoaPods dependencies and run on iOS Simulator:
   ```bash
   cd mobile
   npm ci
   cd ios && pod install && cd ..
   npx react-native run-ios
   ```
3. **Physical iPhone (Free Apple ID)**: Open `mobile/ios/OpenConnectMobile.xcworkspace` in Xcode → select your Personal Team under **Signing & Capabilities** → select your connected iPhone → click **Run** (free profiles renew every 7 days). Enter your Mac's LAN IP (e.g. `http://192.168.29.56:8120`) as the **Server URL** on the login screen.

### Local Android Build (Android Studio / Gradle)
1. Install **Android Studio** (with Android SDK & Java 17).
2. Run on Emulator / USB phone or build a standalone `.apk`:
   ```bash
   cd mobile
   npm ci

   # Run on Emulator or connected Android phone
   npx react-native run-android

   # Build standalone installable APK
   cd android && ./gradlew assembleRelease
   ```
   Output APK: `mobile/android/app/build/outputs/apk/release/app-release.apk`.

### Cloud Mobile Builds (GitHub Actions)
[`.github/workflows/build-mobile.yml`](.github/workflows/build-mobile.yml) automatically builds whenever files in `mobile/` are pushed to `master`/`main`, on `v*` tags, or via **Actions → Run workflow**:
- **Android**: Builds `app-release.apk` on `ubuntu-24.04` and uploads it as a downloadable artifact (and attaches it to GitHub Releases on `v*` tags).
- **iOS**: Verifies TypeScript, CocoaPods, and builds an unsigned iOS Simulator `.app` on `macos-14`.

