import { useState } from 'react';
import { Download, FileArchive, FileSpreadsheet, FileText, Image as ImageIcon, Loader2 } from 'lucide-react';
import { api } from '../api/client';
import type { Attachment } from '../api/types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileVisual(mimeType: string) {
  if (mimeType.startsWith('image/')) {
    return {
      icon: ImageIcon,
      badge: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      label: 'Image',
    };
  }
  if (mimeType === 'application/pdf') {
    return {
      icon: FileText,
      badge: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
      label: 'PDF',
    };
  }
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType === 'text/csv') {
    return {
      icon: FileSpreadsheet,
      badge: 'bg-green-500/15 text-green-600 dark:text-green-400',
      label: 'Sheet',
    };
  }
  if (mimeType === 'application/zip') {
    return {
      icon: FileArchive,
      badge: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
      label: 'Archive',
    };
  }
  return {
    icon: FileText,
    badge: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
    label: 'Document',
  };
}

export function AttachmentCard({ attachment }: { attachment: Attachment }) {
  const [downloading, setDownloading] = useState(false);

  async function handleDownload() {
    setDownloading(true);
    try {
      const { downloadUrl } = await api.getDownloadUrl(attachment.id);
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloading(false);
    }
  }

  const { icon: Icon, badge, label } = getFileVisual(attachment.mimeType);

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={downloading}
      className="group flex max-w-xs items-center gap-3 rounded-xl border border-zinc-200/90 bg-zinc-50/90 px-3 py-2.5 text-left shadow-2xs transition hover:border-indigo-400/50 hover:bg-white dark:border-white/[0.08] dark:bg-[#1C1E26] dark:hover:border-indigo-500/40 dark:hover:bg-[#222530]"
    >
      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${badge}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">{attachment.filename}</div>
        <div className="mt-0.5 text-[11px] text-zinc-500">
          {label} · {formatBytes(attachment.sizeBytes)}
        </div>
      </div>
      <div className="rounded-lg p-1 text-zinc-400 transition group-hover:bg-zinc-200/60 group-hover:text-zinc-800 dark:text-zinc-500 dark:group-hover:bg-white/[0.08] dark:group-hover:text-zinc-100">
        {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      </div>
    </button>
  );
}
