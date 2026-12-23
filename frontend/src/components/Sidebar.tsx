import { useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  Compass,
  Globe,
  Hash,
  Lock,
  LogOut,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Settings,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { ChannelSummary, ChannelType, UserSummary } from '../api/types';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { getAvatarGradient, getInitials } from '../utils/avatar';

export function Sidebar({
  onOpenSearch,
  onOpenSettings,
}: {
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}) {
  const user = useChatStore((s) => s.user);
  const wsStatus = useChatStore((s) => s.wsStatus);
  const channels = useChatStore((s) => s.channels);
  const activeChannelId = useChatStore((s) => s.activeChannelId);
  const onlineUsers = useChatStore((s) => s.onlineUsers);
  const activeRoomsByChannel = useGroupCallStore((s) => s.activeRoomsByChannel);
  const selectChannel = useChatStore((s) => s.selectChannel);
  const createChannel = useChatStore((s) => s.createChannel);
  const openDm = useChatStore((s) => s.openDm);
  const joinChannel = useChatStore((s) => s.joinChannel);
  const unarchiveChannel = useChatStore((s) => s.unarchiveChannel);
  const logout = useChatStore((s) => s.logout);

  const [channelsOpen, setChannelsOpen] = useState(true);
  const [dmsOpen, setDmsOpen] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(true);

  const [modal, setModal] = useState<'none' | 'create' | 'dm' | 'browse'>('none');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newType, setNewType] = useState<ChannelType>('PUBLIC');
  const [inviteQuery, setInviteQuery] = useState('');
  const [inviteResults, setInviteResults] = useState<UserSummary[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<UserSummary[]>([]);

  const [userQuery, setUserQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<UserSummary[]>([]);
  const [publicChannels, setPublicChannels] = useState<ChannelSummary[]>([]);

  useEffect(() => {
    if (modal === 'none') return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setModal('none');
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal]);

  const regularChannels = channels.filter((c) => c.type !== 'DM' && !c.archived);
  const dmChannels = channels.filter((c) => c.type === 'DM' && !c.archived);
  const archivedChannels = channels.filter((c) => c.archived);

  async function handleCreateChannel(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    await createChannel(
      newType,
      newName.trim(),
      newDesc.trim() || undefined,
      selectedMembers.map((m) => m.id)
    );
    setNewName('');
    setNewDesc('');
    setInviteQuery('');
    setInviteResults([]);
    setSelectedMembers([]);
    setModal('none');
  }

  async function handleInviteSearch(q: string) {
    setInviteQuery(q);
    if (!q.trim()) {
      setInviteResults([]);
      return;
    }
    const users = await api.searchUsers(q.trim());
    const chosen = new Set(selectedMembers.map((m) => m.id));
    setInviteResults(users.filter((u) => u.id !== user?.id && !chosen.has(u.id)));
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

  const statusText =
    wsStatus === 'connected' ? 'Online' : wsStatus === 'connecting' ? 'Connecting...' : 'Offline';

  const myName = user?.displayName ?? user?.username ?? '?';

  return (
    <aside className="flex h-full w-[268px] shrink-0 flex-col border-r border-zinc-200/80 bg-[#F4F5F8] select-none dark:border-white/[0.06] dark:bg-[#111216]">
      {/* Brand Header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-500/25">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <div className="text-[14px] font-semibold leading-tight tracking-tight text-zinc-900 dark:text-zinc-100">
              Open-Connect
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
              <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
              <span>{statusText}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Search Pill */}
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={onOpenSearch}
          className="flex w-full items-center justify-between rounded-xl border border-zinc-200/90 bg-white px-3 py-1.5 text-xs text-zinc-400 shadow-2xs transition hover:border-zinc-300 hover:text-zinc-600 dark:border-white/[0.07] dark:bg-white/[0.04] dark:text-zinc-500 dark:hover:border-white/[0.12] dark:hover:bg-white/[0.06] dark:hover:text-zinc-300"
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            <span>Search messages...</span>
          </span>
          <kbd className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-white/[0.06] dark:text-zinc-400">
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Navigation Lists */}
      <div className="flex-1 overflow-y-auto px-2.5 py-1 space-y-5">
        {/* Channels Section */}
        <div>
          <div className="mb-1 flex items-center justify-between px-1.5">
            <button
              type="button"
              onClick={() => setChannelsOpen((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-300"
            >
              <ChevronDown className={`h-3 w-3 transition-transform ${channelsOpen ? '' : '-rotate-90'}`} />
              <span>Channels</span>
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={openBrowseModal}
                title="Browse public channels"
                className="rounded-md p-1 text-zinc-500 transition hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
              >
                <Compass className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setModal('create')}
                title="Create channel"
                className="rounded-md p-1 text-zinc-500 transition hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {channelsOpen && (
            <div className="space-y-0.5">
              {regularChannels.map((ch) => {
                const active = ch.id === activeChannelId;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => void selectChannel(ch.id)}
                    className={`group relative flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13.5px] transition ${
                      active
                        ? 'bg-indigo-500/12 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                        : 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-100'
                    }`}
                  >
                    {active && (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-indigo-500" />
                    )}
                    <span className="flex min-w-0 items-center gap-2">
                      {ch.type === 'PRIVATE' ? (
                        <Lock className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      ) : ch.type === 'GROUP' ? (
                        <Users className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      ) : (
                        <Hash className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      )}
                      <span className="truncate">{ch.name}</span>
                    </span>
                    <span className="ml-2 flex shrink-0 items-center gap-1.5">
                      {activeRoomsByChannel[ch.id] && activeRoomsByChannel[ch.id].participantCount > 0 && (
                        <span
                          title={`${activeRoomsByChannel[ch.id].participantCount} in call`}
                          className="flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400"
                        >
                          <Phone className="h-2.5 w-2.5" />
                          <span>{activeRoomsByChannel[ch.id].participantCount}</span>
                        </span>
                      )}
                      {ch.unreadCount > 0 && (
                        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[10px] font-semibold text-white">
                          {ch.unreadCount}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
              {regularChannels.length === 0 && (
                <button
                  type="button"
                  onClick={() => setModal('create')}
                  className="flex w-full items-center gap-2 rounded-lg border border-dashed border-zinc-300/80 px-2.5 py-2 text-xs text-zinc-500 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-white/[0.08] dark:text-zinc-500 dark:hover:border-indigo-500/50 dark:hover:text-indigo-400"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create your first channel</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Direct Messages Section */}
        <div>
          <div className="mb-1 flex items-center justify-between px-1.5">
            <button
              type="button"
              onClick={() => setDmsOpen((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 transition hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-300"
            >
              <ChevronDown className={`h-3 w-3 transition-transform ${dmsOpen ? '' : '-rotate-90'}`} />
              <span>Direct Messages</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUserQuery('');
                setFoundUsers([]);
                setModal('dm');
              }}
              title="New direct message"
              className="rounded-md p-1 text-zinc-500 transition hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
            >
              <UserPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          {dmsOpen && (
            <div className="space-y-0.5">
              {dmChannels.map((dm) => {
                const active = dm.id === activeChannelId;
                const peerOnline = dm.dmPeer ? onlineUsers.has(dm.dmPeer.id) : false;
                const label = dm.dmPeer?.displayName ?? dm.name ?? `DM · ${dm.id.slice(0, 6)}`;
                const seed = dm.dmPeer?.id ?? dm.id;
                return (
                  <button
                    key={dm.id}
                    type="button"
                    title={dm.dmPeer ? `@${dm.dmPeer.username}` : undefined}
                    onClick={() => void selectChannel(dm.id)}
                    className={`group relative flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[13.5px] transition ${
                      active
                        ? 'bg-indigo-500/12 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                        : 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-100'
                    }`}
                  >
                    {active && (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-indigo-500" />
                    )}
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white shadow-2xs">
                        <span
                          className={`flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br ${getAvatarGradient(seed)}`}
                        >
                          {getInitials(label)}
                        </span>
                        <span
                          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#F4F5F8] dark:ring-[#111216] ${
                            peerOnline ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                          }`}
                        />
                      </span>
                      <span className="truncate">{label}</span>
                    </span>
                    {dm.unreadCount > 0 && (
                      <span className="ml-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[10px] font-semibold text-white">
                        {dm.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
              {dmChannels.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setUserQuery('');
                    setFoundUsers([]);
                    setModal('dm');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg border border-dashed border-zinc-300/80 px-2.5 py-2 text-xs text-zinc-500 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-white/[0.08] dark:text-zinc-500 dark:hover:border-indigo-500/50 dark:hover:text-indigo-400"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Start a direct message</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Archived Section (visible whenever user has archived chats) */}
        {archivedChannels.length > 0 && (
          <div className="border-t border-zinc-200/70 pt-3 dark:border-white/[0.06]">
            <button
              type="button"
              onClick={() => setArchivedOpen((v) => !v)}
              className="mb-1.5 flex w-full items-center justify-between rounded-lg px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-600 transition hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-white/[0.05]"
            >
              <span className="flex items-center gap-1.5">
                <ChevronDown className={`h-3 w-3 transition-transform ${archivedOpen ? '' : '-rotate-90'}`} />
                <Archive className="h-3.5 w-3.5 text-indigo-500" />
                <span>Archived</span>
              </span>
              <span className="rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                {archivedChannels.length}
              </span>
            </button>

            {archivedOpen && (
              <div className="space-y-0.5">
                {archivedChannels.map((ch) => {
                  const active = ch.id === activeChannelId;
                  const label = ch.dmPeer?.displayName ?? ch.name ?? `DM · ${ch.id.slice(0, 6)}`;
                  return (
                    <div
                      key={ch.id}
                      className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-[13px] transition ${
                        active
                          ? 'bg-indigo-500/12 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                          : 'text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void selectChannel(ch.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Archive className="h-3.5 w-3.5 shrink-0 opacity-60" />
                        <span className="truncate">{label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void unarchiveChannel(ch.id)}
                        title="Unarchive"
                        className="rounded p-1 text-zinc-400 transition hover:bg-zinc-200 hover:text-indigo-600 dark:hover:bg-white/[0.08] dark:hover:text-indigo-300"
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* User Footer */}
      <div className="border-t border-zinc-200/80 p-3 dark:border-white/[0.06]">
        <div className="flex items-center justify-between rounded-xl bg-white/80 px-2.5 py-2 ring-1 ring-zinc-200/70 dark:bg-white/[0.03] dark:ring-white/[0.06]">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative shrink-0">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(
                  user?.id ?? myName
                )}`}
              >
                {getInitials(myName)}
              </div>
              <span
                className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#15161B] ${statusDot}`}
              />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">{user?.displayName}</div>
              <div className="truncate text-[11px] text-zinc-500">@{user?.username}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={onOpenSettings}
              title="Settings"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign out"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-white/[0.07] dark:hover:text-red-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Create Channel Modal */}
      {modal === 'create' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setModal('none')}
        >
          <form
            onSubmit={handleCreateChannel}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl space-y-5 dark:border-white/[0.08] dark:bg-[#1A1C23]"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Create a channel</h2>
                <p className="text-xs text-zinc-500">Organize discussions by team, topic, or project.</p>
              </div>
              <button
                type="button"
                onClick={() => setModal('none')}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'PUBLIC', label: 'Public', icon: Globe },
                  { id: 'PRIVATE', label: 'Private', icon: Lock },
                  { id: 'GROUP', label: 'Group', icon: Users },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setNewType(id)}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-xs font-medium transition ${
                    newType === id
                      ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                      : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-white/[0.07] dark:text-zinc-400 dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">Channel name</label>
                <div className="flex items-center rounded-xl border border-zinc-300 bg-white px-3 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216]">
                  <Hash className="h-4 w-4 text-zinc-400" />
                  <input
                    autoFocus
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="engineering"
                    className="w-full bg-transparent px-2 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-600"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Description <span className="font-normal text-zinc-400">(optional)</span>
                </label>
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Architecture notes, PRs, and releases"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Invite members{' '}
                  <span className="font-normal text-zinc-400">
                    ({newType === 'PUBLIC' ? 'optional — anyone can also join' : 'recommended'})
                  </span>
                </label>
                {selectedMembers.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {selectedMembers.map((m) => (
                      <span
                        key={m.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/12 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300"
                      >
                        {m.displayName}
                        <button
                          type="button"
                          onClick={() => setSelectedMembers((prev) => prev.filter((x) => x.id !== m.id))}
                          className="rounded hover:text-red-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  value={inviteQuery}
                  onChange={(e) => void handleInviteSearch(e.target.value)}
                  placeholder="Search teammates by username or name..."
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
                {inviteResults.length > 0 && (
                  <div className="mt-1.5 max-h-32 space-y-0.5 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 p-1 dark:border-white/[0.08] dark:bg-[#111216]">
                    {inviteResults.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          setSelectedMembers((prev) => [...prev, u]);
                          setInviteQuery('');
                          setInviteResults([]);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-zinc-200/70 dark:hover:bg-white/[0.06]"
                      >
                        <span className="font-medium text-zinc-900 dark:text-zinc-100">
                          {u.displayName} <span className="font-normal text-zinc-500">@{u.username}</span>
                        </span>
                        <Plus className="h-3.5 w-3.5 text-indigo-500" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModal('none')}
                className="rounded-xl px-4 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500"
              >
                Create Channel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New DM Modal */}
      {modal === 'dm' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setModal('none')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-3 dark:border-white/[0.08] dark:bg-[#1A1C23]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Start a Direct Message</h2>
              <button
                type="button"
                onClick={() => setModal('none')}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              autoFocus
              value={userQuery}
              onChange={(e) => void handleUserSearch(e.target.value)}
              placeholder="Search by username or display name..."
              className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100"
            />
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {foundUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    void openDm(u.id);
                    setModal('none');
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(
                        u.id
                      )}`}
                    >
                      {getInitials(u.displayName)}
                    </div>
                    <div>
                      <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{u.displayName}</div>
                      <div className="text-xs text-zinc-500">@{u.username}</div>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      u.online
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-zinc-200/80 text-zinc-500 dark:bg-white/[0.06] dark:text-zinc-400'
                    }`}
                  >
                    {u.online ? 'Online' : 'Offline'}
                  </span>
                </button>
              ))}
              {userQuery.trim() && foundUsers.length === 0 && (
                <p className="py-6 text-center text-xs text-zinc-500">No users matched &ldquo;{userQuery}&rdquo;</p>
              )}
              {!userQuery.trim() && (
                <p className="py-6 text-center text-xs text-zinc-500">Type a name or username to find teammates</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Browse Public Channels Modal */}
      {modal === 'browse' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setModal('none')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-3 dark:border-white/[0.08] dark:bg-[#1A1C23]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Browse Public Channels</h2>
              <button
                type="button"
                onClick={() => setModal('none')}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 space-y-1.5 overflow-y-auto">
              {publicChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    void joinChannel(ch.id);
                    setModal('none');
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-zinc-200/70 px-3 py-2.5 text-left transition hover:border-indigo-400 hover:bg-zinc-50 dark:border-white/[0.06] dark:hover:border-indigo-500/40 dark:hover:bg-white/[0.04]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      <Hash className="h-3.5 w-3.5 text-zinc-400" />
                      <span className="truncate">{ch.name}</span>
                    </div>
                    {ch.description && <div className="mt-0.5 truncate text-xs text-zinc-500">{ch.description}</div>}
                  </div>
                  <span className="ml-3 shrink-0 rounded-lg bg-indigo-500/12 px-2.5 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-300">
                    Join
                  </span>
                </button>
              ))}
              {publicChannels.length === 0 && (
                <p className="py-6 text-center text-xs text-zinc-500">No public channels yet</p>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
