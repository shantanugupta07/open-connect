import { useEffect, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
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
      setResults([]);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults([]);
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

  const channelName = (id: string) => {
    const ch = channels.find((c) => c.id === id);
    if (!ch) return 'Direct Message';
    return ch.type === 'DM' ? (ch.dmPeer?.displayName ?? ch.name ?? 'Direct Message') : `#${ch.name}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-20 backdrop-blur-xs" onClick={onClose}>
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <Search className="h-4 w-4 text-zinc-400" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages across your channels..."
            className="flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />}
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {!query.trim() ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              Type keywords to search with PostgreSQL full-text search
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="py-10 text-center text-xs text-zinc-500">No matching messages found</div>
          ) : (
            results.map((msg) => (
              <button
                key={msg.id}
                type="button"
                onClick={() => {
                  void selectChannel(msg.channelId);
                  onClose();
                }}
                className="flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800/80"
              >
                <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span className="font-medium text-indigo-600 dark:text-indigo-400">{channelName(msg.channelId)}</span>
                  <span>{new Date(msg.createdAt).toLocaleString()}</span>
                </div>
                <div className="line-clamp-2 text-sm text-zinc-800 dark:text-zinc-200">{msg.body ?? '[Attachment]'}</div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
