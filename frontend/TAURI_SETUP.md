# Wrapping Open-Connect as a Lightweight Desktop App (Tauri v2)

Your Vite frontend in `frontend/` is already configured for **Tauri v2** (`clearScreen: false`, `envPrefix: ['VITE_', 'TAURI_']`, and `VITE_API_BASE_URL` support).

## 1. Install Prerequisites (Linux)
```bash
# Rust toolchain
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# WebKitGTK & system libs (Ubuntu / Debian)
sudo apt update && sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

## 2. Initialize Tauri v2 in `frontend/`
```bash
cd frontend
npm install -D @tauri-apps/cli
npx tauri init
```
When prompted:
- **App name:** `Open-Connect`
- **Frontend dev URL:** `http://localhost:5173`
- **Frontend build command:** `npm run build`
- **Frontend dist dir:** `../dist`

## 3. Run or Build the Native Desktop Binary
Create `frontend/.env.production` pointing to your self-hosted backend:
```env
VITE_API_BASE_URL=http://localhost:8120
```
Then run:
```bash
npx tauri dev    # Live lightweight desktop window (~50 MB RAM)
npx tauri build  # Produces native .deb / .AppImage / .exe / .dmg (~10-15 MB)
```
