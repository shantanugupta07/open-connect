# Open-Connect iOS Build & Installation Guide

This guide documents every step to build, run, install, and share the **Open-Connect** iOS app (`mobile/`) on macOS using **React Native + `react-native-webrtc`**.

---

## Included Features
- **Real-time Chat**: Auth with configurable Server URL, Channels/DMs, WebSocket messaging, typing indicators, and online presence.
- **1-on-1 & Group Voice/Video Calling**: Native `react-native-webrtc` calls with mute, camera on/off, front/back camera flip, and multi-user mesh grid.
- **Native Screen Sharing**: `mediaDevices.getDisplayMedia()` (see [`IOS_SCREEN_SHARE_SETUP.md`](IOS_SCREEN_SHARE_SETUP.md) for optional system-wide ReplayKit Broadcast Upload Extension).
- **Direct P2P File Transfer**: WebRTC `RTCDataChannel` with chunked direct-to-disk streaming, wire-compatible with Web, Windows, Linux, and macOS clients.

---

## 1. Prerequisites (macOS)

1. **Install Xcode** (free from the Mac App Store).
2. Open **Xcode** once, accept the license, and download the **iOS Simulator** runtime when prompted.
3. Point macOS command-line tools to full Xcode:
   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   sudo xcodebuild -license accept
   xcodebuild -version
   ```
4. Install **CocoaPods** and **Watchman** (requires Node.js 22+ and Homebrew):
   ```bash
   brew install cocoapods watchman
   ```

---

## 2. Install Dependencies & CocoaPods

```bash
cd mobile
npm ci
cd ios
pod install
```

> **Note:** The very first `pod install` downloads ~100+ MB of prebuilt React Native, Hermes, and WebRTC iOS frameworks and caches them in `~/Library/Caches/ReactNative`. Subsequent runs take only a few seconds.

---

## 3. Run on the iOS Simulator (Free)

```bash
cd mobile
npx react-native run-ios
```

- On the iOS Simulator, the default Server URL **`http://127.0.0.1:8120`** connects directly to your Mac's local Spring Boot backend.
- If Metro is already running on port `8081` in another terminal, reuse it with:
  ```bash
  npx react-native run-ios --no-packager
  ```

---

## 4. Install on a Physical iPhone (Free Apple ID)

### Step A: Enable Developer Mode on Your iPhone
1. Plug your iPhone into your Mac via USB, unlock it, and tap **Trust** if prompted.
2. Open Xcode → **Window → Devices and Simulators** (`Shift + Cmd + 2`) and wait for your iPhone to appear. *(iOS hides Developer Mode until Xcode detects the phone at least once.)*
3. On your iPhone, close and reopen **Settings → Privacy & Security → Developer Mode** → toggle **ON** (the iPhone will reboot once; confirm **Turn On**).

### Step B: Open the `.xcworkspace` in Xcode
*(Always open `.xcworkspace`, **not** `.xcodeproj`.)*
```bash
open mobile/ios/OpenConnectMobile.xcworkspace
```

### Step C: Configure Free Personal Team Signing
1. **Xcode → Settings (`Cmd + ,`) → Accounts** → click **`+`** → **Apple Account** → sign in with your Apple ID.
2. In Xcode's left sidebar, click **OpenConnectMobile** (blue project icon) → **TARGETS → OpenConnectMobile** → **Signing & Capabilities**:
   - Check **Automatically manage signing**.
   - **Team**: Select your **Personal Team**.
   - **Bundle Identifier**: Set a globally unique ID (e.g. `com.yourname.openconnect.mobile`).

### Step D: Switch to Release Mode *(So It Works Unplugged)*
1. Click **OpenConnectMobile** in the top-center toolbar pill → **Edit Scheme…** *(or **Product → Scheme → Edit Scheme…** / `Cmd + <`)*.
2. Select **Run** (left) → **Info** tab → change **Build Configuration** from **Debug** to **Release** → click **Close**.

### Step E: Build & Install
1. In Xcode's top-center toolbar pill, select your **iPhone** as the destination device.
2. Keep your iPhone unlocked and press **`Cmd + R`** (or click **Play `▶`**).
3. If macOS asks `codesign wants to access key "Apple Development..."`, enter your Mac password and click **Always Allow**.

### Step F: Trust the App on Your iPhone (One-Time)
1. On your iPhone, go to **Settings → General → VPN & Device Management**.
2. Tap your **Apple ID** under *Developer App* → tap **Trust** → confirm.
3. Open **Open-Connect** from your Home Screen.

### Step G: Connect to Your Mac's Backend Over Wi-Fi
1. Ensure your iPhone and Mac are on the same Wi-Fi and the Spring Boot backend is running on port `8120`.
2. Find your Mac's LAN IP:
   ```bash
   ipconfig getifaddr en0
   ```
3. On the iPhone login screen, set **Server URL** to `http://<YOUR_MAC_IP>:8120`, tap **Allow** on the Local Network prompt, and sign in.

> **7-Day Free Signing Limit:** Apps installed with a free Personal Team expire after **7 days**. Your data stays intact — simply plug your iPhone into your Mac and press **`Cmd + R`** in Xcode to renew for another 7 days.

---

## 5. Sharing Your iOS App with Someone Else

Apple restricts direct `.ipa` sharing on iOS (unlike Android `.apk` files):

| Method | Cost | How It Works |
| :--- | :--- | :--- |
| **Plug Friend's iPhone into Your Mac** | **Free** | Connect their iPhone via USB, select it in Xcode, press `Cmd + R`, and trust your Apple ID in their iPhone Settings. Works for 7 days. |
| **Share GitHub Repo** | **Free** | Anyone with a Mac + Xcode can clone the repo and install onto their own iPhone with their free Apple ID. |
| **TestFlight** *(Best for sharing)* | **\$99/yr** (Apple Developer Program) | In Xcode: **Product → Archive → Distribute App → TestFlight**. Share a link with up to 10,000 testers; builds last 90 days with over-the-air updates. |
| **App Store** | **\$99/yr** | Public release for anyone worldwide. |

*(Tip: For Android friends, you can directly share `app-release.apk` from `mobile/android/app/build/outputs/apk/release/` or your GitHub Actions `open-connect-android-apk` artifact — it installs permanently for free!)*

---

## 6. Quick Troubleshooting
- **"Another process is running on port 8081"**: Metro is already running in another terminal. Run `npx react-native run-ios --no-packager` from `mobile/`.
- **"Developer Mode" missing in iPhone Settings**: Open Xcode → **Window → Devices and Simulators** with the iPhone unlocked & connected, then restart the Settings app.
- **Cannot connect to backend from physical iPhone**: Don't use `127.0.0.1` on a real phone (that points to the phone itself). Use your Mac's Wi-Fi IP (`ipconfig getifaddr en0`) and make sure Local Network access is enabled for Open-Connect in iPhone Settings.
