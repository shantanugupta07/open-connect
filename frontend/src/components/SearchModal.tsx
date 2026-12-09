import { useEffect, useState } from 'react';
import { Hash, Loader2, Search, User, X } from 'lucide-react';
import { api } from '../api/client';
import type { Message } from '../api/types';
import { useChatStore } from '../store/useChatStore';

export function SearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const selectChannel = useChatStore((s) => s.selectChannel);
  const channels = useChatStore((s) => s.channels);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const timer = window.setTimeout(() => {
      setLoading(true);
      void api
        .searchMessages(query.trim())
        .then(setResults)
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  const channelMeta = (id: string) => {
    const ch = channels.find((c) => c.id === id);
    if (!ch) return { isDm: true, label: 'Direct Message' };
    if (ch.type === 'DM') return { isDm: true, label: ch.dmPeer?.displayName ?? ch.name ?? 'Direct Message' };
    return { isDm: false, label: ch.name ?? 'channel' };
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-20 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-white/[0.09] dark:bg-[#1A1C23]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-zinc-200/80 px-4 py-3.5 dark:border-white/[0.07]">
          <Search className="h-4 w-4 text-indigo-500" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages across all your channels & DMs..."
            className="flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {!query.trim() ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              Start typing to search instantly via PostgreSQL full-text search
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              No messages matched &ldquo;{query}&rdquo;
            </div>
          ) : (
            results.map((msg) => {
              const meta = channelMeta(msg.channelId);
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => {
                    void selectChannel(msg.channelId);
                    onClose();
                  }}
                  className="flex w-full flex-col gap-1.5 rounded-xl px-3.5 py-2.5 text-left transition hover:bg-zinc-100 dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-2 py-0.5 font-medium text-indigo-600 dark:text-indigo-300">
                      {meta.isDm ? <User className="h-3 w-3" /> : <Hash className="h-3 w-3" />}
                      {meta.label}
                    </span>
                    <span className="text-zinc-400 dark:text-zinc-500">
                      {new Date(msg.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="line-clamp-2 text-sm text-zinc-700 dark:text-zinc-200">
                    {msg.body ?? '[Attachment]'}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200/80 bg-zinc-50/80 px-4 py-2 text-[11px] text-zinc-400 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-zinc-500">
          <span>Click a result to jump straight to the conversation</span>
          <kbd className="rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-400">
            ESC
          </kbd>
        </div>
      </div>
    </div>
  );
}
