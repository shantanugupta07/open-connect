import { useEffect, useRef, useState } from 'react';
import { Hash, Lock, Pencil, Trash2, Users } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { AttachmentCard } from './AttachmentCard';
import { Composer } from './Composer';

export function ChatPane() {
  const user = useChatStore((s) => s.user);
  const channels = useChatStore((s) => s.channels);
  const activeChannelId = useChatStore((s) => s.activeChannelId);
  const messagesByChannel = useChatStore((s) => s.messagesByChannel);
  const membersByChannel = useChatStore((s) => s.membersByChannel);
  const hasMoreByChannel = useChatStore((s) => s.hasMoreByChannel);
  const onlineUsers = useChatStore((s) => s.onlineUsers);
  const typingByChannel = useChatStore((s) => s.typingByChannel);
  const loadOlderMessages = useChatStore((s) => s.loadOlderMessages);
  const editMessage = useChatStore((s) => s.editMessage);
  const deleteMessage = useChatStore((s) => s.deleteMessage);

  const [showMembers, setShowMembers] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const channel = channels.find((c) => c.id === activeChannelId);
  const messages = activeChannelId ? (messagesByChannel[activeChannelId] ?? []) : [];
  const members = activeChannelId ? (membersByChannel[activeChannelId] ?? []) : [];
  const hasMore = activeChannelId ? (hasMoreByChannel[activeChannelId] ?? false) : false;
  const typingUsers = activeChannelId
    ? (typingByChannel[activeChannelId] ?? []).filter((t) => t.userId !== user?.id)
    : [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChannelId, messages.length]);

  if (!channel || !activeChannelId) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-white text-zinc-500 dark:bg-zinc-950">
        <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">Select or create a channel to start messaging</p>
        <p className="mt-1 text-xs">Press Ctrl+K anytime to search messages</p>
      </div>
    );
  }

  const memberById = new Map(members.map((m) => [m.userId, m]));
  const otherDmMember = channel.type === 'DM' ? members.find((m) => m.userId !== user?.id) : null;
  const title =
    channel.type === 'DM'
      ? channel.dmPeer?.displayName ?? otherDmMember?.displayName ?? 'Direct Message'
      : channel.name ?? 'Channel';

  return (
    <div className="flex flex-1 overflow-hidden bg-white dark:bg-zinc-950">
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Channel Header */}
        <header className="flex items-center justify-between border-b border-zinc-200 px-5 py-3 dark:border-zinc-800/80">
          <div className="flex min-w-0 items-center gap-2">
            {channel.type === 'PRIVATE' ? (
              <Lock className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
            ) : channel.type === 'DM' ? (
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  (channel.dmPeer && onlineUsers.has(channel.dmPeer.id)) ||
                  (otherDmMember && onlineUsers.has(otherDmMember.userId))
                    ? 'bg-emerald-500'
                    : 'bg-zinc-400 dark:bg-zinc-600'
                }`}
              />
            ) : (
              <Hash className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
            )}
            <h2 className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
            {channel.description && (
              <span className="hidden truncate text-xs text-zinc-500 sm:inline">— {channel.description}</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowMembers((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition ${
              showMembers
                ? 'bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>{members.length}</span>
          </button>
        </header>

        {/* Messages Timeline */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {hasMore && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={() => void loadOlderMessages(activeChannelId)}
                className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                Load older messages
              </button>
            </div>
          )}

          {messages.map((msg) => {
            const sender = memberById.get(msg.senderId);
            const senderName = sender?.displayName ?? (msg.senderId === user?.id ? user.displayName : 'User');
            const isMine = msg.senderId === user?.id;
            const isEditing = editingId === msg.id;

            return (
              <div
                key={msg.id}
                className={`group flex items-start gap-3 rounded-xl px-2 py-1.5 transition hover:bg-zinc-100/80 dark:hover:bg-zinc-900/60 ${
                  msg.pending ? 'opacity-60' : ''
                }`}
              >
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  {senderName.slice(0, 2).toUpperCase()}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{senderName}</span>
                    <span className="text-[11px] text-zinc-500">
                      {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {msg.editedAt && <span className="text-[10px] text-zinc-400 dark:text-zinc-500">(edited)</span>}
                    {msg.pending && <span className="text-[10px] text-zinc-400 dark:text-zinc-500">sending...</span>}
                  </div>

                  {isEditing ? (
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        autoFocus
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && editText.trim()) {
                            editMessage(msg.id, editText.trim());
                            setEditingId(null);
                          } else if (e.key === 'Escape') {
                            setEditingId(null);
                          }
                        }}
                        className="flex-1 rounded-lg border border-indigo-500 bg-white px-2.5 py-1 text-sm text-zinc-900 outline-none dark:bg-zinc-900 dark:text-zinc-100"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (editText.trim()) editMessage(msg.id, editText.trim());
                          setEditingId(null);
                        }}
                        className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    msg.body && (
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                        {msg.body}
                      </p>
                    )
                  )}

                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {msg.attachments.map((att) => (
                        <AttachmentCard key={att.id} attachment={att} />
                      ))}
                    </div>
                  )}
                </div>

                {isMine && !msg.pending && !isEditing && (
                  <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                    {msg.body && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(msg.id);
                          setEditText(msg.body ?? '');
                        }}
                        title="Edit"
                        className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-800 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => deleteMessage(msg.id)}
                      title="Delete"
                      className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {messages.length === 0 && (
            <div className="py-12 text-center text-xs text-zinc-500">
              No messages yet. Say hello or drop a document (up to 5 MB).
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Typing indicator */}
        {typingUsers.length > 0 && (
          <div className="px-5 pb-1 text-xs text-zinc-500 dark:text-zinc-400">
            {typingUsers
              .map((t) => memberById.get(t.userId)?.displayName ?? 'Someone')
              .join(', ')}{' '}
            {typingUsers.length === 1 ? 'is' : 'are'} typing...
          </div>
        )}

        {/* Composer */}
        <Composer channelId={activeChannelId} channelName={title} />
      </div>

      {/* Members Drawer */}
      {showMembers && (
        <aside className="w-56 shrink-0 border-l border-zinc-200 bg-zinc-50 p-3 overflow-y-auto dark:border-zinc-800/80 dark:bg-zinc-900/40">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Members — {members.length}
          </h3>
          <div className="space-y-1.5">
            {members.map((m) => {
              const isOnline = onlineUsers.has(m.userId);
              return (
                <div key={m.userId} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm">
                  <span className={`h-2 w-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'}`} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-200">{m.displayName}</div>
                    <div className="truncate text-[11px] text-zinc-500">@{m.username}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
