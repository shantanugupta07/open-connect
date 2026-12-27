# iOS & Android Native Screen Sharing Setup

Screen sharing in `mobile/` uses `react-native-webrtc`'s native `mediaDevices.getDisplayMedia()`.

## 1. Android (Ready Out of the Box)
`AndroidManifest.xml` is already configured with `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MEDIA_PROJECTION`.
- Tapping **Share** during a 1-on-1 or Group Call triggers Android's native `MediaProjection` permission dialog and starts streaming the full device screen immediately.

## 2. iOS (ReplayKit Broadcast Upload Extension)
- **In-app screen capture**: Works directly via `mediaDevices.getDisplayMedia()` on iOS without extra Xcode targets (great for testing on a free Apple ID).
- **System-wide screen sharing** (continues sharing even when you switch to another app on your iPhone):
  1. Open `mobile/ios/OpenConnectMobile.xcworkspace` in Xcode.
  2. Go to **File → New → Target… → iOS → Broadcast Upload Extension**.
     - Product Name: `ScreenShareExtension`
     - Uncheck **Include UI Extension**.
  3. Select both `OpenConnectMobile` and `ScreenShareExtension` targets → **Signing & Capabilities** → click **`+ Capability`** → add **App Groups** (e.g., `group.com.openconnect.mobile`).
     - *Note: Apple requires a paid Apple Developer account (\$99/yr) to enable App Groups on a physical iPhone; on the iOS Simulator it works for free.*
  4. In `OpenConnectMobile/Info.plist`, add:
     ```xml
     <key>RTCAppGroupIdentifier</key>
     <string>group.com.openconnect.mobile</string>
     <key>RTCScreenSharingExtension</key>
     <string>com.openconnect.mobile.ScreenShareExtension</string>
     ```
  5. Wire `SampleHandler.swift` in `ScreenShareExtension` to forward CMSampleBuffers over the App Group socket per the `react-native-webrtc` iOS ReplayKit guide.
