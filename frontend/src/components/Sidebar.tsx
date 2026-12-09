import { useState, type FormEvent } from 'react';
import { Compass, Hash, Lock, LogOut, MessageSquare, Moon, Plus, Search, Sun, UserPlus, X } from 'lucide-react';
import { api } from '../api/client';
import type { ChannelSummary, ChannelType, UserSummary } from '../api/types';
import { useChatStore } from '../store/useChatStore';
import { useThemeStore } from '../store/useThemeStore';

export function Sidebar({ onOpenSearch }: { onOpenSearch: () => void }) {
  const user = useChatStore((s) => s.user);
  const wsStatus = useChatStore((s) => s.wsStatus);
  const channels = useChatStore((s) => s.channels);
  const activeChannelId = useChatStore((s) => s.activeChannelId);
  const onlineUsers = useChatStore((s) => s.onlineUsers);
  const selectChannel = useChatStore((s) => s.selectChannel);
  const createChannel = useChatStore((s) => s.createChannel);
  const openDm = useChatStore((s) => s.openDm);
  const joinChannel = useChatStore((s) => s.joinChannel);
  const logout = useChatStore((s) => s.logout);

  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const [modal, setModal] = useState<'none' | 'create' | 'dm' | 'browse'>('none');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newType, setNewType] = useState<ChannelType>('PUBLIC');

  const [userQuery, setUserQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<UserSummary[]>([]);
  const [publicChannels, setPublicChannels] = useState<ChannelSummary[]>([]);

  const regularChannels = channels.filter((c) => c.type !== 'DM');
  const dmChannels = channels.filter((c) => c.type === 'DM');

  async function handleCreateChannel(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    await createChannel(newType, newName.trim(), newDesc.trim() || undefined);
    setNewName('');
    setNewDesc('');
    setModal('none');
  }

  async function handleUserSearch(q: string) {
    setUserQuery(q);
    if (!q.trim()) {
      setFoundUsers([]);
      return;
    }
    const users = await api.searchUsers(q.trim());
    setFoundUsers(users.filter((u) => u.id !== user?.id));
  }

  async function openBrowseModal() {
    setModal('browse');
    const list = await api.listPublicChannels();
    setPublicChannels(list);
  }

  const statusDot =
    wsStatus === 'connected'
      ? 'bg-emerald-500'
      : wsStatus === 'connecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-zinc-400 dark:bg-zinc-600';

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800/80 dark:bg-zinc-900/60">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800/80">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-400">
            <MessageSquare className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Open-Connect</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenSearch}
            title="Search messages (Ctrl+K)"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <Search className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Lists */}
      <div className="flex-1 overflow-y-auto px-2 py-3 space-y-5">
        {/* Channels */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            <span>Channels</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={openBrowseModal}
                title="Browse public channels"
                className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <Compass className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setModal('create')}
                title="Create channel"
                className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-0.5">
            {regularChannels.map((ch) => {
              const active = ch.id === activeChannelId;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => void selectChannel(ch.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition ${
                    active
                      ? 'bg-indigo-500/15 font-medium text-indigo-700 dark:text-indigo-300'
                      : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {ch.type === 'PRIVATE' ? (
                      <Lock className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    ) : (
                      <Hash className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    )}
                    <span className="truncate">{ch.name}</span>
                  </span>
                  {ch.unreadCount > 0 && (
                    <span className="ml-2 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {ch.unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
            {regularChannels.length === 0 && (
              <p className="px-2.5 py-1 text-xs text-zinc-400 dark:text-zinc-600">No channels yet</p>
            )}
          </div>
        </div>

        {/* Direct Messages */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            <span>Direct Messages</span>
            <button
              type="button"
              onClick={() => {
                setUserQuery('');
                setFoundUsers([]);
                setModal('dm');
              }}
              title="New direct message"
              className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <UserPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-0.5">
            {dmChannels.map((dm) => {
              const active = dm.id === activeChannelId;
              const peerOnline = dm.dmPeer ? onlineUsers.has(dm.dmPeer.id) : false;
              const label = dm.dmPeer?.displayName ?? dm.name ?? `DM · ${dm.id.slice(0, 6)}`;
              return (
                <button
                  key={dm.id}
                  type="button"
                  title={dm.dmPeer ? `@${dm.dmPeer.username}` : undefined}
                  onClick={() => void selectChannel(dm.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition ${
                    active
                      ? 'bg-indigo-500/15 font-medium text-indigo-700 dark:text-indigo-300'
                      : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        peerOnline ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  {dm.unreadCount > 0 && (
                    <span className="ml-2 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {dm.unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
            {dmChannels.length === 0 && (
              <p className="px-2.5 py-1 text-xs text-zinc-400 dark:text-zinc-600">Start a DM with +</p>
            )}
          </div>
        </div>
      </div>

      {/* User Footer */}
      <div className="flex items-center justify-between border-t border-zinc-200 px-3 py-2.5 dark:border-zinc-800/80">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
            {(user?.displayName ?? user?.username ?? '?').slice(0, 2).toUpperCase()}
            <span
              className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-zinc-50 dark:ring-zinc-900 ${statusDot}`}
            />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-200">{user?.displayName}</div>
            <div className="truncate text-[11px] text-zinc-500">@{user?.username}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          title="Sign out"
          className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-200/80 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>

      {/* Create Channel Modal */}
      {modal === 'create' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs" onClick={() => setModal('none')}>
          <form
            onSubmit={handleCreateChannel}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Create Channel</h2>
              <button type="button" onClick={() => setModal('none')} className="text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-600 dark:text-zinc-400">Type</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as ChannelType)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value="PUBLIC">Public (anyone can join)</option>
                <option value="PRIVATE">Private (invite only)</option>
                <option value="GROUP">Group</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-600 dark:text-zinc-400">Name</label>
              <input
                autoFocus
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="engineering"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-600 dark:text-zinc-400">Description (optional)</label>
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Architecture & releases"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-500"
            >
              Create
            </button>
          </form>
        </div>
      )}

      {/* New DM Modal */}
      {modal === 'dm' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs" onClick={() => setModal('none')}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-3 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Start Direct Message</h2>
              <button type="button" onClick={() => setModal('none')} className="text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              autoFocus
              value={userQuery}
              onChange={(e) => void handleUserSearch(e.target.value)}
              placeholder="Search by username or name..."
              className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <div className="max-h-60 space-y-1 overflow-y-auto">
              {foundUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    void openDm(u.id);
                    setModal('none');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <div>
                    <div className="font-medium text-zinc-900 dark:text-zinc-200">{u.displayName}</div>
                    <div className="text-xs text-zinc-500">@{u.username}</div>
                  </div>
                  <span className={`h-2 w-2 rounded-full ${u.online ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'}`} />
                </button>
              ))}
              {userQuery.trim() && foundUsers.length === 0 && (
                <p className="py-4 text-center text-xs text-zinc-500">No users found</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Browse Public Channels Modal */}
      {modal === 'browse' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs" onClick={() => setModal('none')}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-3 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Public Channels</h2>
              <button type="button" onClick={() => setModal('none')} className="text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {publicChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    void joinChannel(ch.id);
                    setModal('none');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-200">#{ch.name}</div>
                    {ch.description && <div className="truncate text-xs text-zinc-500">{ch.description}</div>}
                  </div>
                  <span className="ml-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">Join</span>
                </button>
              ))}
              {publicChannels.length === 0 && (
                <p className="py-4 text-center text-xs text-zinc-500">No public channels yet</p>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
