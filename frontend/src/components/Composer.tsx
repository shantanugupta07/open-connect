import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { Loader2, Paperclip, SendHorizontal, X } from 'lucide-react';
import { api, ApiError, MAX_FILE_SIZE_BYTES, sha256Hex } from '../api/client';
import type { Attachment } from '../api/types';
import { useChatStore } from '../store/useChatStore';

export function Composer({ channelId, channelName }: { channelId: string; channelName: string }) {
  const sendMessage = useChatStore((s) => s.sendMessage);
  const sendTyping = useChatStore((s) => s.sendTyping);

  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function processFiles(files: FileList | File[]) {
    setError(null);
    const list = Array.from(files);
    if (attachments.length + list.length > 5) {
      setError('Maximum 5 attachments per message.');
      return;
    }

    setUploading(true);
    try {
      const uploaded: Attachment[] = [];
      for (const file of list) {
        if (file.size <= 0) {
          setError(`"${file.name}" is empty.`);
          continue;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
          setError(`"${file.name}" exceeds the 5 MB limit.`);
          continue;
        }
        const sha256 = await sha256Hex(file);
        const presign = await api.presignUpload({
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          sha256,
        });
        await api.uploadToStorage(presign.uploadUrl, file);
        const completed = await api.completeUpload(presign.attachmentId);
        uploaded.push(completed);
      }
      if (uploaded.length > 0) {
        setAttachments((prev) => [...prev, ...uploaded]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleSend() {
    if (uploading) return;
    if (!body.trim() && attachments.length === 0) return;
    sendMessage(channelId, body, attachments);
    setBody('');
    setAttachments([]);
    setError(null);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`border-t border-zinc-200 px-4 py-3 transition dark:border-zinc-800/80 ${
        dragging ? 'bg-indigo-500/10 ring-2 ring-inset ring-indigo-500/50' : 'bg-white dark:bg-zinc-950'
      }`}
    >
      {error && (
        <div className="mb-2 flex items-center justify-between rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-600 dark:text-red-300">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-200">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-100 px-2.5 py-1 text-xs text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <span className="max-w-[180px] truncate">{att.filename}</span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                className="text-zinc-400 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 focus-within:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900/80 dark:focus-within:border-zinc-700">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void processFiles(e.target.files);
          }}
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          title="Attach document (max 5 MB)"
          className="mb-0.5 rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-900 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
        </button>

        <textarea
          rows={1}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            sendTyping(channelId);
          }}
          onKeyDown={handleKeyDown}
          placeholder={`Message ${channelName} — drop docs up to 5 MB`}
          className="max-h-36 flex-1 resize-none bg-transparent py-1 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />

        <button
          type="button"
          onClick={handleSend}
          disabled={uploading || (!body.trim() && attachments.length === 0)}
          className="mb-0.5 rounded-lg bg-indigo-600 p-1.5 text-white transition hover:bg-indigo-500 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"
        >
          <SendHorizontal className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
