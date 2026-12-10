export type RemoteInputEvent =
  | { t: 'move'; x: number; y: number }
  | { t: 'down' | 'up'; btn: 'left' | 'right' | 'middle'; x: number; y: number }
  | { t: 'wheel'; dx: number; dy: number }
  | { t: 'key'; action: 'down' | 'up'; code: string; key: string };

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface ElectronBridge {
  setControlArmed: (armed: boolean) => Promise<void>;
  injectRemoteInput: (event: RemoteInputEvent) => void;
  onPanicStop: (handler: () => void) => () => void;
}

function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

function getElectronBridge(): ElectronBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __OPEN_CONNECT_ELECTRON__?: ElectronBridge };
  return w.__OPEN_CONNECT_ELECTRON__ ?? null;
}

export function isDesktopApp(): boolean {
  return getElectronBridge() !== null || getTauriInternals() !== null;
}

export async function setNativeControlArmed(armed: boolean): Promise<void> {
  const electron = getElectronBridge();
  if (electron) {
    try {
      await electron.setControlArmed(armed);
    } catch (err) {
      console.warn('[DesktopBridge] Electron setControlArmed failed', err);
    }
    return;
  }
  const tauri = getTauriInternals();
  if (!tauri) return;
  try {
    await tauri.invoke('set_control_armed', { armed });
  } catch (err) {
    console.warn('[DesktopBridge] set_control_armed failed', err);
  }
}

export function injectNativeRemoteInput(event: RemoteInputEvent): void {
  const electron = getElectronBridge();
  if (electron) {
    electron.injectRemoteInput(event);
    return;
  }
  const tauri = getTauriInternals();
  if (!tauri) return;
  void tauri.invoke('inject_remote_input', { event }).catch(() => {
    // ignore transient input errors
  });
}

export function onNativePanicStop(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = () => handler();
  window.addEventListener('openconnect:panic-stop', listener);
  const electron = getElectronBridge();
  const unsubElectron = electron ? electron.onPanicStop(handler) : null;
  return () => {
    window.removeEventListener('openconnect:panic-stop', listener);
    unsubElectron?.();
  };
}
