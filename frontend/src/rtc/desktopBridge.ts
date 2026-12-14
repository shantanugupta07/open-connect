export type RemoteInputEvent =
  | { t: 'move'; x: number; y: number }
  | { t: 'down' | 'up'; btn: 'left' | 'right' | 'middle'; x: number; y: number }
  | { t: 'wheel'; dx: number; dy: number }
  | { t: 'key'; action: 'down' | 'up'; code: string; key: string };

interface TauriInternals {
  invoke: <T = unknown>(
    cmd: string,
    args?: Record<string, unknown> | ArrayBuffer | Uint8Array,
    options?: { headers?: Record<string, string> }
  ) => Promise<T>;
}

interface ElectronBridge {
  setControlArmed: (armed: boolean) => Promise<void>;
  injectRemoteInput: (event: RemoteInputEvent) => void;
  onPanicStop: (handler: () => void) => () => void;
  showNotification?: (payload: { title: string; body: string; channelId?: string }) => void;
  onNotificationClick?: (handler: (channelId?: string) => void) => () => void;
  focusWindow?: () => Promise<void>;
  p2pFileOpen?: (transferId: string, fileName: string) => Promise<string | null>;
  p2pFileWrite?: (transferId: string, chunk: Uint8Array) => Promise<boolean>;
  p2pFileFinish?: (transferId: string) => Promise<string | null>;
  p2pFileAbort?: (transferId: string) => Promise<void>;
  p2pRevealFile?: (filePath: string) => Promise<void>;
}

export interface P2pDiskWriter {
  kind: 'electron' | 'tauri' | 'fs-access';
  savedPath: string | null;
  write: (chunk: ArrayBuffer) => Promise<void>;
  finish: () => Promise<string | null>;
  abort: () => Promise<void>;
}

interface FsWritable {
  write: (data: ArrayBuffer) => Promise<void>;
  close: () => Promise<void>;
  abort: () => Promise<void>;
}

interface FsFileHandle {
  name: string;
  createWritable: () => Promise<FsWritable>;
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

export function isElectronApp(): boolean {
  return getElectronBridge() !== null;
}

export function showElectronNotification(payload: {
  title: string;
  body: string;
  channelId?: string;
}): void {
  const electron = getElectronBridge();
  electron?.showNotification?.(payload);
}

export function onElectronNotificationClick(handler: (channelId?: string) => void): () => void {
  const electron = getElectronBridge();
  if (!electron?.onNotificationClick) return () => {};
  return electron.onNotificationClick(handler);
}

export async function focusDesktopWindow(): Promise<void> {
  const electron = getElectronBridge();
  if (electron?.focusWindow) {
    await electron.focusWindow().catch(() => {});
    return;
  }
  const tauri = getTauriInternals();
  if (tauri) {
    await tauri.invoke('focus_main_window').catch(() => {});
  }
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

/**
 * Opens a direct-to-disk streaming writer so multi-GB P2P files use ~0 RAM.
 * Returns:
 * - P2pDiskWriter if direct-to-disk streaming is ready (Electron, Tauri, or Chrome/Edge showSaveFilePicker)
 * - 'cancelled' if the user dismissed the Save dialog
 * - null if the runtime has no disk-streaming API (caller falls back to in-memory Blob)
 */
export async function openP2pDiskWriter(
  transferId: string,
  fileName: string
): Promise<P2pDiskWriter | 'cancelled' | null> {
  const electron = getElectronBridge();
  if (electron?.p2pFileOpen && electron.p2pFileWrite && electron.p2pFileFinish && electron.p2pFileAbort) {
    const savedPath = await electron.p2pFileOpen(transferId, fileName);
    if (!savedPath) return 'cancelled';
    return {
      kind: 'electron',
      savedPath,
      write: async (chunk) => {
        const ok = await electron.p2pFileWrite!(transferId, new Uint8Array(chunk));
        if (!ok) throw new Error('Disk write failed');
      },
      finish: () => electron.p2pFileFinish!(transferId),
      abort: () => electron.p2pFileAbort!(transferId),
    };
  }

  const tauri = getTauriInternals();
  if (tauri) {
    const savedPath = await tauri.invoke<string>('p2p_file_open', { transferId, fileName });
    return {
      kind: 'tauri',
      savedPath,
      write: async (chunk) => {
        await tauri.invoke('p2p_file_write', new Uint8Array(chunk), {
          headers: { 'x-transfer-id': transferId },
        });
      },
      finish: () => tauri.invoke<string>('p2p_file_finish', { transferId }),
      abort: async () => {
        await tauri.invoke('p2p_file_abort', { transferId }).catch(() => {});
      },
    };
  }

  // Browser File System Access API (Chrome / Edge on HTTPS or localhost)
  const win = window as unknown as {
    showSaveFilePicker?: (opts: { suggestedName: string }) => Promise<FsFileHandle>;
  };
  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({ suggestedName: fileName });
      const writable = await handle.createWritable();
      return {
        kind: 'fs-access',
        savedPath: handle.name,
        write: (chunk) => writable.write(chunk),
        finish: async () => {
          await writable.close();
          return handle.name;
        },
        abort: async () => {
          await writable.abort().catch(() => {});
        },
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall back to in-memory Blob if picker is blocked/unsupported
      return null;
    }
  }

  return null;
}

export async function revealSavedFile(filePath: string): Promise<void> {
  const electron = getElectronBridge();
  if (electron?.p2pRevealFile) {
    await electron.p2pRevealFile(filePath);
    return;
  }
  const tauri = getTauriInternals();
  if (tauri) {
    await tauri.invoke('p2p_reveal_file', { path: filePath }).catch(() => {});
  }
}
