import { CheckCircle2, Download, FileUp, FolderOpen, Loader2, ShieldCheck, X, XCircle, Zap } from 'lucide-react';
import { isDesktopApp, revealSavedFile } from '../rtc/desktopBridge';
import { useP2pStore, type P2pTransferItem } from '../store/useP2pStore';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (bps <= 0) return '';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function TransferCard({ item }: { item: P2pTransferItem }) {
  const acceptTransfer = useP2pStore((s) => s.acceptTransfer);
  const rejectTransfer = useP2pStore((s) => s.rejectTransfer);
  const cancelTransfer = useP2pStore((s) => s.cancelTransfer);
  const dismissTransfer = useP2pStore((s) => s.dismissTransfer);

  const peerName = item.peer.displayName || item.peer.username;
  const pct = item.fileSize > 0 ? Math.min(100, Math.round((item.bytesTransferred / item.fileSize) * 100)) : 0;
  const isTerminal =
    item.status === 'completed' ||
    item.status === 'declined' ||
    item.status === 'cancelled' ||
    item.status === 'failed';

  return (
    <div className="w-80 rounded-2xl border border-zinc-200/90 bg-white/95 p-3.5 shadow-2xl backdrop-blur-md dark:border-white/[0.1] dark:bg-[#1A1C23]/95">
      <div className="flex items-start gap-2.5">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            item.status === 'completed'
              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
              : item.status === 'failed' || item.status === 'declined' || item.status === 'cancelled'
                ? 'bg-red-500/12 text-red-500'
                : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
          }`}
        >
          {item.status === 'completed' ? (
            <CheckCircle2 className="h-4.5 w-4.5" />
          ) : item.status === 'failed' || item.status === 'declined' || item.status === 'cancelled' ? (
            <XCircle className="h-4.5 w-4.5" />
          ) : item.direction === 'send' ? (
            <FileUp className="h-4.5 w-4.5" />
          ) : (
            <Download className="h-4.5 w-4.5" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              <Zap className="h-3 w-3" />
              Direct P2P
            </span>
            {isTerminal && (
              <button
                type="button"
                onClick={() => dismissTransfer(item.id)}
                className="rounded-md p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="mt-0.5 truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100" title={item.fileName}>
            {item.fileName}
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {item.direction === 'send' ? `To ${peerName}` : `From ${peerName}`} · {formatBytes(item.fileSize)}
          </div>
        </div>
      </div>

      {/* Incoming Consent */}
      {item.status === 'incoming' && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => rejectTransfer(item.id)}
            className="rounded-xl bg-zinc-100 py-1.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-200 dark:bg-white/[0.06] dark:text-zinc-300 dark:hover:bg-white/[0.1]"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={() => void acceptTransfer(item.id)}
            className="rounded-xl bg-indigo-600 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500"
          >
            Accept
          </button>
        </div>
      )}

      {/* Waiting / Connecting / Transferring */}
      {(item.status === 'waiting' || item.status === 'connecting' || item.status === 'transferring') && (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
              {item.status !== 'transferring' && <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />}
              {item.status === 'waiting'
                ? 'Waiting for recipient...'
                : item.status === 'connecting'
                  ? 'Connecting directly...'
                  : `${pct}% · ${formatBytes(item.bytesTransferred)}`}
            </span>
            <span className="font-medium text-indigo-600 dark:text-indigo-400">
              {item.status === 'transferring' ? formatSpeed(item.speedBps) : ''}
            </span>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-150"
              style={{ width: `${item.status === 'transferring' ? pct : 15}%` }}
            />
          </div>

          <div className="mt-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400">
              <ShieldCheck className="h-3 w-3 text-emerald-500" />
              {item.diskStreaming ? 'Direct to disk · Encrypted' : 'Encrypted · No server storage'}
            </span>
            <button
              type="button"
              onClick={() => cancelTransfer(item.id)}
              className="text-[11px] font-medium text-red-500 hover:text-red-600 dark:text-red-400"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Completed */}
      {item.status === 'completed' && (
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span className="truncate text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            {item.direction === 'send'
              ? 'Sent directly'
              : item.diskStreaming
                ? 'Saved directly to disk'
                : 'Saved directly'}
          </span>
          {item.savedPath && isDesktopApp() ? (
            <button
              type="button"
              onClick={() => void revealSavedFile(item.savedPath!)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <FolderOpen className="h-3 w-3" />
              Show in folder
            </button>
          ) : item.downloadUrl ? (
            <a
              href={item.downloadUrl}
              download={item.fileName}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <Download className="h-3 w-3" />
              Save again
            </a>
          ) : null}
        </div>
      )}

      {/* Error / Cancelled / Declined */}
      {(item.status === 'failed' || item.status === 'declined' || item.status === 'cancelled') && (
        <div className="mt-2 text-[11px] text-red-500 dark:text-red-400">{item.error ?? 'Transfer ended'}</div>
      )}
    </div>
  );
}

export function P2pTransferOverlay() {
  const transfers = useP2pStore((s) => s.transfers);
  if (transfers.length === 0) return null;

  return (
    <div className="fixed bottom-5 left-5 z-40 flex max-h-[60vh] flex-col gap-2.5 overflow-y-auto">
      {transfers.map((item) => (
        <TransferCard key={item.id} item={item} />
      ))}
    </div>
  );
}
