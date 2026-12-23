import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  Hash,
  Lock,
  LogOut,
  MessageSquare,
  MoreVertical,
  Pencil,
  Phone,
  Plus,
  SmilePlus,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type { ReactionSummary, UserSummary } from '../api/types';
import { useCallStore } from '../store/useCallStore';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { useP2pStore } from '../store/useP2pStore';
import type { ChatLayout } from '../store/useThemeStore';
import { formatDayLabel, formatTime, getAvatarGradient, getInitials, isSameDay } from '../utils/avatar';
import { messageMentionsUser, renderMessageWithMentions } from '../utils/mentions';
import { AttachmentCard } from './AttachmentCard';
import { Composer } from './Composer';
import { EmojiPicker, QUICK_REACTIONS } from './EmojiPicker';

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function ChatPane({ chatLayout }: { chatLayout: ChatLayout }) {
  const user = useChatStore((s) => s.user);
  const channels = useChatStore((s) => s.channels);
  const activeChannelId = useChatStore((s) => s.activeChannelId);
  const loadingChannelId = useChatStore((s) => s.loadingChannelId);
  const messagesByChannel = useChatStore((s) => s.messagesByChannel);
  const membersByChannel = useChatStore((s) => s.membersByChannel);
  const hasMoreByChannel = useChatStore((s) => s.hasMoreByChannel);
  const onlineUsers = useChatStore((s) => s.onlineUsers);
  const typingByChannel = useChatStore((s) => s.typingByChannel);
  const wsNotice = useChatStore((s) => s.wsNotice);
  const clearWsNotice = useChatStore((s) => s.clearWsNotice);
  const loadOlderMessages = useChatStore((s) => s.loadOlderMessages);
  const editMessage = useChatStore((s) => s.editMessage);
  const deleteMessage = useChatStore((s) => s.deleteMessage);
  const toggleReaction = useChatStore((s) => s.toggleReaction);
  const addMembers = useChatStore((s) => s.addMembers);
  const removeMember = useChatStore((s) => s.removeMember);
  const archiveChannel = useChatStore((s) => s.archiveChannel);
  const unarchiveChannel = useChatStore((s) => s.unarchiveChannel);
  const deleteDm = useChatStore((s) => s.deleteDm);
  const callStatus = useCallStore((s) => s.status);
  const startCall = useCallStore((s) => s.startCall);
  const groupCallStatus = useGroupCallStore((s) => s.status);
  const groupCallChannelId = useGroupCallStore((s) => s.channelId);
  const activeRoomsByChannel = useGroupCallStore((s) => s.activeRoomsByChannel);
  const joinGroupRoom = useGroupCallStore((s) => s.joinRoom);
  const sendFileP2p = useP2pStore((s) => s.sendFileP2p);

  const p2pFileInputRef = useRef<HTMLInputElement>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [showChannelMenu, setShowChannelMenu] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'none' | 'delete-dm' | 'leave-channel'>('none');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showAddMember, setShowAddMember] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [addResults, setAddResults] = useState<UserSummary[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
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
      <div className="flex flex-1 flex-col items-center justify-center bg-white px-6 text-center dark:bg-[#16171C]">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/15 to-violet-500/15 text-indigo-600 ring-1 ring-indigo-500/20 dark:text-indigo-400">
          <MessageSquare className="h-7 w-7" />
        </div>
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Welcome to Open-Connect</h2>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-zinc-500">
          Select a channel or start a direct message from the sidebar. Press{' '}
          <kbd className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300">
            Ctrl K
          </kbd>{' '}
          anytime to search.
        </p>
      </div>
    );
  }

  const memberById = new Map(members.map((m) => [m.userId, m]));
  const memberUsernames = new Set(members.map((m) => m.username.toLowerCase()));
  const otherDmMember = channel.type === 'DM' ? members.find((m) => m.userId !== user?.id) : null;
  const title =
    channel.type === 'DM'
      ? channel.dmPeer?.displayName ?? otherDmMember?.displayName ?? 'Direct Message'
      : channel.name ?? 'Channel';
  const dmPeerId = channel.dmPeer?.id ?? otherDmMember?.userId;
  const dmPeerOnline = dmPeerId ? onlineUsers.has(dmPeerId) : false;

  const onlineMembers = members.filter((m) => onlineUsers.has(m.userId));
  const offlineMembers = members.filter((m) => !onlineUsers.has(m.userId));
  const myMembership = members.find((m) => m.userId === user?.id);
  const isOwnerOrAdmin = myMembership?.role === 'OWNER' || myMembership?.role === 'ADMIN';
  const canAddMembers =
    channel.type !== 'DM' && (channel.type !== 'PRIVATE' || isOwnerOrAdmin);

  async function handleAddMemberSearch(q: string) {
    setAddQuery(q);
    if (!q.trim()) {
      setAddResults([]);
      return;
    }
    const existingIds = new Set(members.map((m) => m.userId));
    const found = await api.searchUsers(q.trim());
    setAddResults(found.filter((u) => !existingIds.has(u.id)));
  }

  function handleCopy(id: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  }

  function renderReactionPills(messageId: string, reactions: ReactionSummary[] | undefined, alignRight = false) {
    if (!reactions || reactions.length === 0) return null;
    return (
      <div className={`mt-1.5 flex flex-wrap gap-1 ${alignRight ? 'justify-end' : 'justify-start'}`}>
        {reactions.map((r) => {
          const reactedByMe = user ? r.userIds.includes(user.id) : false;
          const names = r.userIds
            .map((uid) => memberById.get(uid)?.displayName ?? (uid === user?.id ? user.displayName : 'User'))
            .join(', ');
          return (
            <button
              key={r.emoji}
              type="button"
              title={names}
              onClick={() => toggleReaction(messageId, r.emoji)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition ${
                reactedByMe
                  ? 'border-indigo-500/50 bg-indigo-500/15 font-medium text-indigo-700 dark:text-indigo-200'
                  : 'border-zinc-200/90 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#1C1E26] dark:text-zinc-300 dark:hover:border-white/[0.15]'
              }`}
            >
              <span>{r.emoji}</span>
              <span className="text-[11px]">{r.count}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-1 overflow-hidden bg-white dark:bg-[#16171C]">
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-200/80 bg-white/80 px-5 backdrop-blur-md dark:border-white/[0.06] dark:bg-[#16171C]/90">
          <div className="flex min-w-0 items-center gap-3">
            {channel.type === 'DM' ? (
              <div className="relative shrink-0">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(
                    dmPeerId ?? channel.id
                  )}`}
                >
                  {getInitials(title)}
                </div>
                <span
                  className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#16171C] ${
                    dmPeerOnline ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                  }`}
                />
              </div>
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-300">
                {channel.type === 'PRIVATE' ? (
                  <Lock className="h-4 w-4" />
                ) : channel.type === 'GROUP' ? (
                  <Users className="h-4 w-4" />
                ) : (
                  <Hash className="h-4 w-4" />
                )}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  {title}
                </h2>
                {channel.type === 'DM' && channel.dmPeer && (
                  <span className="hidden text-xs text-zinc-400 sm:inline">@{channel.dmPeer.username}</span>
                )}
              </div>
              {channel.type === 'DM' ? (
                <p className="text-[11px] text-zinc-500">{dmPeerOnline ? 'Active now' : 'Offline'}</p>
              ) : (
                channel.description && (
                  <p className="truncate text-[11.5px] text-zinc-500">{channel.description}</p>
                )
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {channel.type === 'DM' && dmPeerId && (
              <>
                <button
                  type="button"
                  disabled={!dmPeerOnline || callStatus !== 'idle'}
                  onClick={() =>
                    void startCall(
                      activeChannelId,
                      {
                        id: dmPeerId,
                        username: channel.dmPeer?.username ?? otherDmMember?.username ?? 'user',
                        displayName: title,
                      },
                      'AUDIO'
                    )
                  }
                  title={
                    callStatus !== 'idle'
                      ? 'Already in a call'
                      : dmPeerOnline
                        ? `Voice call ${title}`
                        : `${title} is offline`
                  }
                  className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-600 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:border-zinc-200/80 disabled:bg-transparent disabled:text-zinc-400 dark:text-emerald-400 dark:disabled:border-white/[0.06] dark:disabled:text-zinc-600"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Call</span>
                </button>
                <button
                  type="button"
                  disabled={!dmPeerOnline || callStatus !== 'idle'}
                  onClick={() =>
                    void startCall(
                      activeChannelId,
                      {
                        id: dmPeerId,
                        username: channel.dmPeer?.username ?? otherDmMember?.username ?? 'user',
                        displayName: title,
                      },
                      'VIDEO'
                    )
                  }
                  title={
                    callStatus !== 'idle'
                      ? 'Already in a call'
                      : dmPeerOnline
                        ? `Video call ${title}`
                        : `${title} is offline`
                  }
                  className="flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-medium text-indigo-600 transition hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:border-zinc-200/80 disabled:bg-transparent disabled:text-zinc-400 dark:text-indigo-300 dark:disabled:border-white/[0.06] dark:disabled:text-zinc-600"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Video</span>
                </button>
                <input
                  ref={p2pFileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file && activeChannelId && dmPeerId) {
                      sendFileP2p(
                        activeChannelId,
                        {
                          id: dmPeerId,
                          username: channel.dmPeer?.username ?? otherDmMember?.username ?? 'user',
                          displayName: title,
                        },
                        file
                      );
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={!dmPeerOnline}
                  onClick={() => p2pFileInputRef.current?.click()}
                  title={
                    dmPeerOnline
                      ? `Send file directly to ${title} (P2P, no 5 MB limit)`
                      : `${title} is offline (P2P requires recipient online)`
                  }
                  className="flex items-center gap-1.5 rounded-xl border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-600 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:border-zinc-200/80 disabled:bg-transparent disabled:text-zinc-400 dark:text-violet-300 dark:disabled:border-white/[0.06] dark:disabled:text-zinc-600"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Send P2P</span>
                </button>
              </>
            )}

            {channel.type !== 'DM' && (() => {
              const activeRoom = activeRoomsByChannel[activeChannelId];
              const inThisCall = groupCallStatus !== 'idle' && groupCallChannelId === activeChannelId;
              const busyElsewhere = callStatus !== 'idle' || (groupCallStatus !== 'idle' && !inThisCall);
              if (activeRoom && activeRoom.participantCount > 0 && !inThisCall) {
                return (
                  <button
                    type="button"
                    disabled={busyElsewhere}
                    onClick={() => void joinGroupRoom(activeChannelId, title, activeRoom.mediaType)}
                    title={busyElsewhere ? 'Already in another call' : `Join active call (${activeRoom.participantCount} in call)`}
                    className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-emerald-500/20 transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                    <Phone className="h-3.5 w-3.5" />
                    <span>Join Call ({activeRoom.participantCount})</span>
                  </button>
                );
              }
              return (
                <>
                  <button
                    type="button"
                    disabled={busyElsewhere || inThisCall}
                    onClick={() => void joinGroupRoom(activeChannelId, title, 'AUDIO')}
                    title={inThisCall ? 'In this call' : busyElsewhere ? 'Already in a call' : `Start group voice call in ${title}`}
                    className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-600 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:border-zinc-200/80 disabled:bg-transparent disabled:text-zinc-400 dark:text-emerald-400 dark:disabled:border-white/[0.06] dark:disabled:text-zinc-600"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{inThisCall ? 'In Call' : 'Call'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyElsewhere || inThisCall}
                    onClick={() => void joinGroupRoom(activeChannelId, title, 'VIDEO')}
                    title={inThisCall ? 'In this call' : busyElsewhere ? 'Already in a call' : `Start group video call in ${title}`}
                    className="flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-medium text-indigo-600 transition hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:border-zinc-200/80 disabled:bg-transparent disabled:text-zinc-400 dark:text-indigo-300 dark:disabled:border-white/[0.06] dark:disabled:text-zinc-600"
                  >
                    <Video className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Video</span>
                  </button>
                </>
              );
            })()}

            <button
              type="button"
              onClick={() => setShowMembers((v) => !v)}
              className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                showMembers
                  ? 'border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                  : 'border-zinc-200/80 text-zinc-600 hover:bg-zinc-100 dark:border-white/[0.07] dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>{members.length}</span>
            </button>

            {/* Channel / DM More Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowChannelMenu((v) => !v)}
                title="Conversation options"
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-200/80 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:border-white/[0.07] dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-200"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {showChannelMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowChannelMenu(false)} />
                  <div className="absolute right-0 top-full z-40 mt-1.5 w-48 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-white/[0.1] dark:bg-[#1E2029]">
                    {channel.type === 'DM' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowChannelMenu(false);
                            if (channel.archived) {
                              void unarchiveChannel(activeChannelId);
                            } else {
                              void archiveChannel(activeChannelId);
                            }
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                        >
                          {channel.archived ? (
                            <>
                              <ArchiveRestore className="h-3.5 w-3.5 text-indigo-500" />
                              <span>Unarchive chat</span>
                            </>
                          ) : (
                            <>
                              <Archive className="h-3.5 w-3.5 text-zinc-400" />
                              <span>Archive chat</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowChannelMenu(false);
                            setConfirmAction('delete-dm');
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete chat</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setShowChannelMenu(false);
                          setConfirmAction('leave-channel');
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Leave {channel.type === 'GROUP' ? 'group' : 'channel'}</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Messages Timeline */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {loadingChannelId === activeChannelId && messages.length === 0 ? (
            <div className="space-y-4 py-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-start gap-3 animate-pulse">
                  <div className="h-9 w-9 shrink-0 rounded-full bg-zinc-200 dark:bg-white/[0.06]" />
                  <div className="flex-1 space-y-2 pt-1">
                    <div className="h-3 w-28 rounded bg-zinc-200 dark:bg-white/[0.06]" />
                    <div className="h-3 w-2/3 rounded bg-zinc-100 dark:bg-white/[0.04]" />
                  </div>
                </div>
              ))}
            </div>
          ) : hasMore ? (
            <div className="mb-4 flex justify-center">
              <button
                type="button"
                onClick={() => void loadOlderMessages(activeChannelId)}
                className="rounded-full border border-zinc-200 bg-zinc-50 px-3.5 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
              >
                Load older messages
              </button>
            </div>
          ) : (
            <div className="mb-6 border-b border-zinc-200/70 pb-5 dark:border-white/[0.06]">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/15 to-violet-500/15 text-indigo-600 dark:text-indigo-400">
                {channel.type === 'DM' ? (
                  <span className="text-base font-bold">{getInitials(title)}</span>
                ) : channel.type === 'PRIVATE' ? (
                  <Lock className="h-5 w-5" />
                ) : (
                  <Hash className="h-6 w-6" />
                )}
              </div>
              <h3 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                {channel.type === 'DM' ? title : `#${title}`}
              </h3>
              <p className="mt-1 text-xs text-zinc-500">
                {channel.type === 'DM'
                  ? `This is the beginning of your direct message history with ${title}.`
                  : channel.description || `This is the very beginning of the #${title} channel.`}
              </p>
            </div>
          )}

          <div className="space-y-0.5">
            {messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const showDateDivider = !prev || !isSameDay(prev.createdAt, msg.createdAt);
              const isGrouped =
                !showDateDivider &&
                prev !== null &&
                prev.senderId === msg.senderId &&
                new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;

              const sender = memberById.get(msg.senderId);
              const senderName = sender?.displayName ?? (msg.senderId === user?.id ? user.displayName : 'User');
              const isMine = msg.senderId === user?.id;
              const isEditing = editingId === msg.id;
              const mentionsMe = !isMine && messageMentionsUser(msg.body, user?.username);

              return (
                <div key={msg.id}>
                  {showDateDivider && (
                    <div className="my-5 flex items-center gap-3">
                      <div className="h-px flex-1 bg-zinc-200/80 dark:bg-white/[0.07]" />
                      <span className="rounded-full border border-zinc-200/80 bg-zinc-50 px-3 py-0.5 text-[11px] font-medium text-zinc-500 dark:border-white/[0.07] dark:bg-[#1C1E26] dark:text-zinc-400">
                        {formatDayLabel(msg.createdAt)}
                      </span>
                      <div className="h-px flex-1 bg-zinc-200/80 dark:bg-white/[0.07]" />
                    </div>
                  )}

                  {chatLayout === 'split' ? (
                    /* WhatsApp-style Both-Sides Bubble Layout */
                    <div
                      className={`group flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${
                        isGrouped ? 'mt-1' : 'mt-3.5'
                      } ${msg.pending ? 'opacity-65' : ''}`}
                    >
                      {!isMine &&
                        (isGrouped ? (
                          <div className="w-7 shrink-0" />
                        ) : (
                          <div
                            className={`mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white shadow-2xs ${getAvatarGradient(
                              msg.senderId
                            )}`}
                          >
                            {getInitials(senderName)}
                          </div>
                        ))}

                      <div className={`relative flex max-w-[72%] flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                        {!isMine && !isGrouped && channel.type !== 'DM' && (
                          <span className="mb-1 ml-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                            {senderName}
                          </span>
                        )}

                        <div
                          className={`relative rounded-2xl px-3.5 py-2 shadow-2xs ${
                            isMine
                              ? `${isGrouped ? 'rounded-2xl' : 'rounded-tr-sm'} bg-indigo-600 text-white`
                              : `${isGrouped ? 'rounded-2xl' : 'rounded-tl-sm'} border ${
                                  mentionsMe
                                    ? 'border-amber-500/50 bg-amber-500/10 ring-1 ring-amber-500/20'
                                    : 'border-zinc-200/80 bg-zinc-100 dark:border-white/[0.06] dark:bg-[#22242E]'
                                } text-zinc-900 dark:text-zinc-100`
                          }`}
                        >
                          {isEditing ? (
                            <div className="flex min-w-[220px] items-center gap-1.5">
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
                                className="flex-1 rounded-lg bg-white px-2.5 py-1 text-sm text-zinc-900 outline-none dark:bg-[#111216] dark:text-zinc-100"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (editText.trim()) editMessage(msg.id, editText.trim());
                                  setEditingId(null);
                                }}
                                className="rounded-lg bg-white/20 px-2 py-1 text-xs font-medium text-white hover:bg-white/30"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            msg.body && (
                              <p className="whitespace-pre-wrap break-words text-[14px] leading-[1.5]">
                                {renderMessageWithMentions(msg.body, user?.username, memberUsernames, isMine)}
                              </p>
                            )
                          )}

                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mt-2 flex flex-col gap-1.5">
                              {msg.attachments.map((att) => (
                                <AttachmentCard key={att.id} attachment={att} />
                              ))}
                            </div>
                          )}

                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                              isMine ? 'text-indigo-200/90' : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            {msg.editedAt && <span>edited ·</span>}
                            {msg.pending ? <span>sending...</span> : <span>{formatTime(msg.createdAt)}</span>}
                          </div>

                          {/* Floating Hover Toolbar */}
                          {!msg.pending && !isEditing && (
                            <div
                              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-white p-0.5 opacity-0 shadow-md transition group-hover:pointer-events-auto group-hover:opacity-100 dark:border-white/[0.1] dark:bg-[#22242E] ${
                                isMine ? 'right-full mr-2' : 'left-full ml-2'
                              }`}
                            >
                              {QUICK_REACTIONS.slice(0, 3).map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => toggleReaction(msg.id, emoji)}
                                  title={`React ${emoji}`}
                                  className="rounded-md px-1 py-0.5 text-xs transition hover:scale-110 hover:bg-zinc-100 dark:hover:bg-white/[0.08]"
                                >
                                  {emoji}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setReactPickerMsgId((cur) => (cur === msg.id ? null : msg.id))}
                                title="More reactions"
                                className="rounded-md p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
                              >
                                <SmilePlus className="h-3.5 w-3.5" />
                              </button>
                              {msg.body && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(msg.id, msg.body!)}
                                  title="Copy text"
                                  className="rounded-md p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
                                >
                                  {copiedId === msg.id ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                              {isMine && msg.body && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(msg.id);
                                    setEditText(msg.body ?? '');
                                  }}
                                  title="Edit message"
                                  className="rounded-md p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {isMine && (
                                <button
                                  type="button"
                                  onClick={() => deleteMessage(msg.id)}
                                  title="Delete message"
                                  className="rounded-md p-1.5 text-zinc-500 transition hover:bg-red-500/10 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          )}

                          {reactPickerMsgId === msg.id && (
                            <div className={`absolute top-full z-40 mt-1 ${isMine ? 'right-0' : 'left-0'}`}>
                              <EmojiPicker
                                align={isMine ? 'right' : 'left'}
                                onSelect={(emoji) => toggleReaction(msg.id, emoji)}
                                onClose={() => setReactPickerMsgId(null)}
                              />
                            </div>
                          )}
                        </div>
                        {renderReactionPills(msg.id, msg.reactions, isMine)}
                      </div>
                    </div>
                  ) : (
                    /* Slack-style Single-Side Layout */
                    <div
                      className={`group relative flex items-start gap-3 rounded-xl px-3 transition ${
                        mentionsMe
                          ? 'border-l-2 border-amber-500 bg-amber-500/[0.07] hover:bg-amber-500/[0.11]'
                          : 'hover:bg-zinc-100/70 dark:hover:bg-white/[0.03]'
                      } ${isGrouped ? 'py-0.5' : 'mt-3 pt-1.5 pb-1'} ${msg.pending ? 'opacity-60' : ''}`}
                    >
                      {/* Left Gutter: Avatar OR Hover Timestamp */}
                      {isGrouped ? (
                        <div className="w-9 shrink-0 pt-0.5 text-right">
                          <span className="text-[10px] text-zinc-400 opacity-0 transition group-hover:opacity-100 dark:text-zinc-500">
                            {formatTime(msg.createdAt)}
                          </span>
                        </div>
                      ) : (
                        <div
                          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white shadow-2xs ${getAvatarGradient(
                            msg.senderId
                          )}`}
                        >
                          {getInitials(senderName)}
                        </div>
                      )}

                      {/* Message Body */}
                      <div className="min-w-0 flex-1">
                        {!isGrouped && (
                          <div className="mb-0.5 flex items-baseline gap-2">
                            <span className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                              {senderName}
                            </span>
                            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                              {formatTime(msg.createdAt)}
                            </span>
                            {msg.pending && (
                              <span className="text-[10px] italic text-zinc-400 dark:text-zinc-500">sending...</span>
                            )}
                          </div>
                        )}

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
                              className="flex-1 rounded-xl border border-indigo-500 bg-white px-3 py-1.5 text-sm text-zinc-900 outline-none ring-2 ring-indigo-500/20 dark:bg-[#111216] dark:text-zinc-100"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (editText.trim()) editMessage(msg.id, editText.trim());
                                setEditingId(null);
                              }}
                              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-lg px-2 py-1.5 text-xs text-zinc-500 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:bg-white/[0.06]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          msg.body && (
                            <p className="whitespace-pre-wrap break-words text-[14px] leading-[1.55] text-zinc-700 dark:text-zinc-300">
                              {renderMessageWithMentions(msg.body, user?.username, memberUsernames, false)}
                              {msg.editedAt && (
                                <span className="ml-1.5 text-[10.5px] text-zinc-400 dark:text-zinc-500">(edited)</span>
                              )}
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

                        {renderReactionPills(msg.id, msg.reactions, false)}
                      </div>

                      {/* Floating Hover Toolbar */}
                      {!msg.pending && !isEditing && (
                        <div className="pointer-events-none absolute -top-3 right-3 flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-white p-0.5 opacity-0 shadow-md transition group-hover:pointer-events-auto group-hover:opacity-100 dark:border-white/[0.1] dark:bg-[#22242E]">
                          {QUICK_REACTIONS.slice(0, 4).map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => toggleReaction(msg.id, emoji)}
                              title={`React ${emoji}`}
                              className="rounded-md px-1 py-0.5 text-xs transition hover:scale-110 hover:bg-zinc-100 dark:hover:bg-white/[0.08]"
                            >
                              {emoji}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setReactPickerMsgId((cur) => (cur === msg.id ? null : msg.id))}
                            title="More reactions"
                            className="rounded-md p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
                          >
                            <SmilePlus className="h-3.5 w-3.5" />
                          </button>
                          {msg.body && (
                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.body!)}
                              title="Copy text"
                              className="rounded-md p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                          {isMine && msg.body && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(msg.id);
                                setEditText(msg.body ?? '');
                              }}
                              title="Edit message"
                              className="rounded-md p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {isMine && (
                            <button
                              type="button"
                              onClick={() => deleteMessage(msg.id)}
                              title="Delete message"
                              className="rounded-md p-1.5 text-zinc-500 transition hover:bg-red-500/10 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}

                      {reactPickerMsgId === msg.id && (
                        <div className="absolute top-6 right-3 z-40">
                          <EmojiPicker
                            align="right"
                            onSelect={(emoji) => toggleReaction(msg.id, emoji)}
                            onClose={() => setReactPickerMsgId(null)}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div ref={bottomRef} />
        </div>

        {/* Rate-limit / WS Notice */}
        {wsNotice && (
          <div className="mx-5 mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
            <span>{wsNotice}</span>
            <button
              type="button"
              onClick={clearWsNotice}
              className="rounded p-0.5 text-amber-600/80 hover:bg-amber-500/15 dark:text-amber-300"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Typing Indicator */}
        <div className="h-5 px-5">
          {typingUsers.length > 0 && (
            <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="flex items-center gap-0.5">
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-500" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-500" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-500" />
              </span>
              <span>
                <strong className="font-medium text-zinc-700 dark:text-zinc-300">
                  {typingUsers.map((t) => memberById.get(t.userId)?.displayName ?? 'Someone').join(', ')}
                </strong>{' '}
                {typingUsers.length === 1 ? 'is' : 'are'} typing...
              </span>
            </div>
          )}
        </div>

        {/* Composer */}
        <Composer channelId={activeChannelId} channelName={channel.type === 'DM' ? title : `#${title}`} />
      </div>

      {/* Members Drawer */}
      {showMembers && (
        <aside className="flex w-64 shrink-0 flex-col border-l border-zinc-200/80 bg-[#F4F5F8] dark:border-white/[0.06] dark:bg-[#111216]">
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {canAddMembers && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddMember((v) => !v);
                    setAddQuery('');
                    setAddResults([]);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 py-1.5 text-xs font-medium text-indigo-600 transition hover:bg-indigo-500/15 dark:text-indigo-300"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>{showAddMember ? 'Close invite' : 'Add member'}</span>
                </button>

                {showAddMember && (
                  <div className="mt-2 space-y-1.5">
                    <input
                      autoFocus
                      value={addQuery}
                      onChange={(e) => void handleAddMemberSearch(e.target.value)}
                      placeholder="Search username..."
                      className="w-full rounded-xl border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-indigo-500 dark:border-white/[0.1] dark:bg-[#16171C] dark:text-zinc-100"
                    />
                    {addResults.length > 0 && (
                      <div className="max-h-36 space-y-0.5 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 dark:border-white/[0.08] dark:bg-[#16171C]">
                        {addResults.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={async () => {
                              await addMembers(activeChannelId, [u.id]);
                              setAddQuery('');
                              setAddResults([]);
                              setShowAddMember(false);
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                {u.displayName}
                              </div>
                              <div className="truncate text-[10px] text-zinc-500">@{u.username}</div>
                            </div>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                          </button>
                        ))}
                      </div>
                    )}
                    {addQuery.trim() && addResults.length === 0 && (
                      <p className="text-center text-[11px] text-zinc-500">No matching users to add</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {onlineMembers.length > 0 && (
              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Online — {onlineMembers.length}
                </h3>
                <div className="space-y-1">
                  {onlineMembers.map((m) => (
                    <div
                      key={m.userId}
                      className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-zinc-200/50 dark:hover:bg-white/[0.04]"
                    >
                      <div className="relative shrink-0">
                        <div
                          className={`flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(
                            m.userId
                          )}`}
                        >
                          {getInitials(m.displayName)}
                        </div>
                        <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-[#F4F5F8] dark:ring-[#111216]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                            {m.displayName}
                          </span>
                          {m.role !== 'MEMBER' && (
                            <span className="rounded bg-indigo-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase text-indigo-600 dark:text-indigo-300">
                              {m.role}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-zinc-500">@{m.username}</div>
                      </div>
                      {channel.type !== 'DM' && isOwnerOrAdmin && m.userId !== user?.id && (
                        <button
                          type="button"
                          onClick={() => void removeMember(activeChannelId, m.userId)}
                          title={`Remove ${m.displayName}`}
                          className="rounded p-1 text-zinc-400 opacity-0 transition hover:bg-red-500/10 hover:text-red-500 group-hover:opacity-100"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {offlineMembers.length > 0 && (
              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Offline — {offlineMembers.length}
                </h3>
                <div className="space-y-1 opacity-75">
                  {offlineMembers.map((m) => (
                    <div
                      key={m.userId}
                      className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-zinc-200/50 dark:hover:bg-white/[0.04]"
                    >
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(
                          m.userId
                        )}`}
                      >
                        {getInitials(m.displayName)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-300">
                            {m.displayName}
                          </span>
                          {m.role !== 'MEMBER' && (
                            <span className="rounded bg-indigo-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase text-indigo-600 dark:text-indigo-300">
                              {m.role}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-zinc-500">@{m.username}</div>
                      </div>
                      {channel.type !== 'DM' && isOwnerOrAdmin && m.userId !== user?.id && (
                        <button
                          type="button"
                          onClick={() => void removeMember(activeChannelId, m.userId)}
                          title={`Remove ${m.displayName}`}
                          className="rounded p-1 text-zinc-400 opacity-0 transition hover:bg-red-500/10 hover:text-red-500 group-hover:opacity-100"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {channel.type !== 'DM' && user && (
            <div className="border-t border-zinc-200/80 p-3 dark:border-white/[0.06]">
              <button
                type="button"
                onClick={() => setConfirmAction('leave-channel')}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-500/25 bg-red-500/8 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-500/15 dark:text-red-400"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Leave {channel.type === 'GROUP' ? 'group' : 'channel'}</span>
              </button>
            </div>
          )}
        </aside>
      )}

      {/* Confirmation Modal for Delete DM / Leave Channel */}
      {confirmAction !== 'none' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setConfirmAction('none')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-4 dark:border-white/[0.08] dark:bg-[#1A1C23]"
          >
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {confirmAction === 'delete-dm'
                  ? `Delete chat with ${title}?`
                  : `Leave ${channel.type === 'GROUP' ? 'group' : 'channel'} #${title}?`}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
                {confirmAction === 'delete-dm'
                  ? 'This removes the conversation and its history from your view only. The other person keeps their copy.'
                  : channel.type === 'PRIVATE'
                    ? 'You will need an invite from an owner or admin to rejoin this private channel.'
                    : 'You will stop receiving messages from this conversation.'}
              </p>
            </div>

            {actionError && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
                {actionError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setConfirmAction('none');
                  setActionError(null);
                }}
                className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  const action = confirmAction;
                  setActionBusy(true);
                  setActionError(null);
                  try {
                    if (action === 'delete-dm') {
                      await deleteDm(activeChannelId);
                    } else if (action === 'leave-channel' && user) {
                      await removeMember(activeChannelId, user.id);
                    }
                    setConfirmAction('none');
                  } catch (err) {
                    setActionError(err instanceof Error ? err.message : 'Action failed');
                  } finally {
                    setActionBusy(false);
                  }
                }}
                className="rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
              >
                {actionBusy ? 'Working...' : confirmAction === 'delete-dm' ? 'Delete chat' : 'Leave'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
