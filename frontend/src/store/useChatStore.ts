import { create } from 'zustand';
import { api, configureApiAuth } from '../api/client';
import type {
  Attachment,
  AuthResponse,
  ChannelMember,
  ChannelSummary,
  ChannelType,
  Message,
  User,
  WsIncomingEvent,
} from '../api/types';
import { ChatWsClient, type WsStatus } from '../api/wsClient';
import { generateUuid } from '../utils/crypto';
import { messageMentionsUser } from '../utils/mentions';
import { notifyNewMessage } from '../utils/notifications';
import { registerCallWsSender, useCallStore } from './useCallStore';
import {
  registerGroupCallUserProvider,
  registerGroupCallWsSender,
  useGroupCallStore,
} from './useGroupCallStore';
import { registerP2pWsSender, useP2pStore } from './useP2pStore';
import {
  cacheChannels,
  cacheMessages,
  clearLocalCache,
  deleteCachedChannelData,
  deleteCachedMessage,
  readCachedChannels,
  readCachedMessages,
} from '../db/cache';

const STORAGE_KEY = 'open_connect_session_v1';
const LAST_CHANNEL_KEY = 'open_connect_last_channel_v1';

interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: User;
}

function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

function loadLastChannelId(): string | null {
  try {
    return localStorage.getItem(LAST_CHANNEL_KEY);
  } catch {
    return null;
  }
}

function saveLastChannelId(channelId: string | null) {
  try {
    if (channelId) localStorage.setItem(LAST_CHANNEL_KEY, channelId);
    else localStorage.removeItem(LAST_CHANNEL_KEY);
  } catch {
    // ignore
  }
}

function saveSession(session: StoredSession | null) {
  try {
    if (session) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

interface TypingUser {
  userId: string;
  expiresAt: number;
}

interface ChatState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  isBootstrapping: boolean;
  loadingChannelId: string | null;
  wsStatus: WsStatus;
  wsNotice: string | null;
  clearWsNotice: () => void;

  channels: ChannelSummary[];
  activeChannelId: string | null;
  membersByChannel: Record<string, ChannelMember[]>;
  messagesByChannel: Record<string, Message[]>;
  hasMoreByChannel: Record<string, boolean>;
  onlineUsers: Set<string>;
  typingByChannel: Record<string, TypingUser[]>;

  initSession: () => Promise<void>;
  setAuth: (auth: AuthResponse) => Promise<void>;
  updateTokens: (auth: AuthResponse) => void;
  logout: () => Promise<void>;

  loadChannels: () => Promise<void>;
  selectChannel: (channelId: string) => Promise<void>;
  loadOlderMessages: (channelId: string) => Promise<void>;
  createChannel: (
    type: ChannelType,
    name: string,
    description?: string,
    memberIds?: string[]
  ) => Promise<ChannelSummary>;
  openDm: (targetUserId: string) => Promise<ChannelSummary>;
  joinChannel: (channelId: string) => Promise<void>;
  addMembers: (channelId: string, userIds: string[]) => Promise<void>;
  removeMember: (channelId: string, targetUserId: string) => Promise<void>;
  archiveChannel: (channelId: string) => Promise<void>;
  unarchiveChannel: (channelId: string) => Promise<void>;
  deleteDm: (channelId: string) => Promise<void>;

  sendMessage: (channelId: string, body: string, attachments?: Attachment[]) => void;
  editMessage: (messageId: string, body: string) => void;
  deleteMessage: (messageId: string) => void;
  toggleReaction: (messageId: string, emoji: string) => void;
  sendTyping: (channelId: string) => void;
}

let wsClient: ChatWsClient | null = null;
let sessionInitializing = false;
let wsNoticeTimer: number | null = null;

function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const m of existing) {
    byId.set(m.id, m);
  }
  for (const m of incoming) {
    // Replace matching optimistic message if clientMsgId matches
    for (const [key, val] of byId.entries()) {
      if (val.pending && val.clientMsgId === m.clientMsgId) {
        byId.delete(key);
      }
    }
    byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
}

export const useChatStore = create<ChatState>((set, get) => {
  const handleWsEvent = (event: WsIncomingEvent) => {
    switch (event.type) {
      case 'msg.ack': {
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          const updated = list.map((m) =>
            m.pending && m.clientMsgId === event.clientMsgId
              ? { ...m, id: event.messageId, createdAt: event.createdAt, pending: false }
              : m
          );
          return {
            messagesByChannel: { ...state.messagesByChannel, [event.channelId]: updated },
          };
        });
        break;
      }

      case 'msg.new': {
        const msg = event.message;
        void cacheMessages([msg]);
        set((state) => {
          const existing = state.messagesByChannel[msg.channelId] ?? [];
          const merged = mergeMessages(existing, [msg]);
          const isActive = state.activeChannelId === msg.channelId;
          const isMine = state.user?.id === msg.senderId;

          const channels = state.channels.map((c) => {
            if (c.id !== msg.channelId) return c;
            return {
              ...c,
              updatedAt: msg.createdAt,
              unreadCount: isActive || isMine ? c.unreadCount : c.unreadCount + 1,
            };
          });

          if (isActive && !isMine && wsClient) {
            wsClient.send({ type: 'read.ack', channelId: msg.channelId, lastReadMessageId: msg.id });
          }

          return {
            channels,
            messagesByChannel: { ...state.messagesByChannel, [msg.channelId]: merged },
          };
        });

        {
          const current = get();
          if (current.user?.id !== msg.senderId) {
            const ch = current.channels.find((c) => c.id === msg.channelId);
            const members = current.membersByChannel[msg.channelId] ?? [];
            const senderMember = members.find((m) => m.userId === msg.senderId);
            const isDm = ch?.type === 'DM';
            const senderName =
              senderMember?.displayName ||
              senderMember?.username ||
              (isDm ? ch?.dmPeer?.displayName || ch?.dmPeer?.username : undefined) ||
              'Someone';
            const isMentioned = messageMentionsUser(msg.body, current.user?.username);
            notifyNewMessage({
              channelId: msg.channelId,
              activeChannelId: current.activeChannelId,
              isDm,
              isMentioned,
              senderName,
              channelLabel: ch?.name ?? 'channel',
              body: msg.body ?? '',
            });
          }
        }
        break;
      }

      case 'msg.updated': {
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          const updated = list.map((m) =>
            m.id === event.messageId ? { ...m, body: event.body, editedAt: event.editedAt } : m
          );
          const edited = updated.find((m) => m.id === event.messageId);
          if (edited) void cacheMessages([edited]);
          return {
            messagesByChannel: { ...state.messagesByChannel, [event.channelId]: updated },
          };
        });
        break;
      }

      case 'msg.deleted': {
        void deleteCachedMessage(event.messageId);
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          return {
            messagesByChannel: {
              ...state.messagesByChannel,
              [event.channelId]: list.filter((m) => m.id !== event.messageId),
            },
          };
        });
        break;
      }

      case 'presence.update': {
        set((state) => {
          const next = new Set(state.onlineUsers);
          if (event.status === 'ONLINE') next.add(event.userId);
          else next.delete(event.userId);
          return { onlineUsers: next };
        });
        break;
      }

      case 'typing': {
        const expiresAt = new Date(event.expiresAt).getTime();
        set((state) => {
          const now = Date.now();
          const current = (state.typingByChannel[event.channelId] ?? []).filter(
            (t) => t.expiresAt > now && t.userId !== event.userId
          );
          current.push({ userId: event.userId, expiresAt });
          return {
            typingByChannel: { ...state.typingByChannel, [event.channelId]: current },
          };
        });
        window.setTimeout(() => {
          set((state) => {
            const now = Date.now();
            const current = (state.typingByChannel[event.channelId] ?? []).filter((t) => t.expiresAt > now);
            return {
              typingByChannel: { ...state.typingByChannel, [event.channelId]: current },
            };
          });
        }, 4200);
        break;
      }

      case 'reaction.updated': {
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          const updated = list.map((m) =>
            m.id === event.messageId ? { ...m, reactions: event.reactions } : m
          );
          const target = updated.find((m) => m.id === event.messageId);
          if (target) void cacheMessages([target]);
          return {
            messagesByChannel: { ...state.messagesByChannel, [event.channelId]: updated },
          };
        });
        break;
      }

      case 'channel.sync': {
        void (async () => {
          await get().loadChannels();
          const currentChannels = get().channels;
          const activeId = get().activeChannelId;
          if (activeId && !currentChannels.some((c) => c.id === activeId)) {
            set({ activeChannelId: currentChannels[0]?.id ?? null });
            if (currentChannels[0]) {
              await get().selectChannel(currentChannels[0].id);
            }
          } else if (activeId === event.channelId) {
            try {
              const members = await api.listMembers(activeId);
              set((state) => ({
                membersByChannel: { ...state.membersByChannel, [activeId]: members },
              }));
            } catch {
              // ignore if no longer member
            }
          }
        })();
        break;
      }

      case 'call.ringing':
      case 'call.incoming':
      case 'call.accepted':
      case 'call.handled':
      case 'call.offer':
      case 'call.answer':
      case 'call.ice':
      case 'call.media':
      case 'call.control.request':
      case 'call.control.grant':
      case 'call.control.revoke':
      case 'call.ended': {
        useCallStore.getState().handleCallEvent(event);
        break;
      }

      case 'call.escalated': {
        // Teams-style seamless transition: preserve audio/video preferences, tear down 1-on-1 DM call,
        // load & select the newly formed GROUP channel, and auto-join its Group Call room.
        const prevCall = useCallStore.getState();
        const preservedMuted = prevCall.muted;
        const wantVideo = prevCall.videoEnabled || prevCall.screenSharing || event.mediaType === 'VIDEO';
        prevCall.resetSilently();

        void (async () => {
          await get().loadChannels();
          await get().selectChannel(event.newChannelId);
          await useGroupCallStore
            .getState()
            .joinRoom(event.newChannelId, event.newChannelName, wantVideo ? 'VIDEO' : 'AUDIO', {
              initialMuted: preservedMuted,
            });
        })();
        break;
      }

      case 'room.state':
      case 'room.participant.joined':
      case 'room.participant.left':
      case 'room.media':
      case 'room.active':
      case 'room.invite':
      case 'room.offer':
      case 'room.answer':
      case 'room.ice': {
        useGroupCallStore.getState().handleGroupCallEvent(event);
        break;
      }

      case 'p2p.pending':
      case 'p2p.incoming':
      case 'p2p.accepted':
      case 'p2p.handled':
      case 'p2p.sdp.offer':
      case 'p2p.sdp.answer':
      case 'p2p.ice':
      case 'p2p.ended': {
        useP2pStore.getState().handleP2pEvent(event);
        break;
      }

      case 'error': {
        if (event.refClientMsgId) {
          set((state) => {
            const nextByChannel: Record<string, Message[]> = {};
            let changed = false;
            for (const [chId, list] of Object.entries(state.messagesByChannel)) {
              const filtered = list.filter(
                (m) => !(m.pending && m.clientMsgId === event.refClientMsgId)
              );
              if (filtered.length !== list.length) changed = true;
              nextByChannel[chId] = filtered;
            }
            return changed ? { messagesByChannel: nextByChannel } : {};
          });
        }
        if (event.code === 'RATE_LIMITED') {
          if (wsNoticeTimer !== null) clearTimeout(wsNoticeTimer);
          set({ wsNotice: event.message || 'You are sending too fast. Please slow down.' });
          wsNoticeTimer = window.setTimeout(() => {
            set({ wsNotice: null });
            wsNoticeTimer = null;
          }, 4000);
        }
        break;
      }

      default:
        break;
    }
  };

  const handleReconnected = () => {
    const activeId = get().activeChannelId;
    void get().loadChannels();
    void useGroupCallStore.getState().loadActiveCalls();
    if (activeId) {
      const msgs = get().messagesByChannel[activeId] ?? [];
      const lastReal = [...msgs].reverse().find((m) => !m.pending);
      if (lastReal) {
        void api.getMessages(activeId, { after: lastReal.id, limit: 100 }).then((page) => {
          if (page.items.length > 0) {
            void cacheMessages(page.items);
            set((state) => ({
              messagesByChannel: {
                ...state.messagesByChannel,
                [activeId]: mergeMessages(state.messagesByChannel[activeId] ?? [], page.items),
              },
            }));
          }
        });
      }
    }
  };

  const connectWs = () => {
    if (wsClient) {
      wsClient.disconnect();
    }
    wsClient = new ChatWsClient({
      onEvent: handleWsEvent,
      onStatusChange: (wsStatus) => set({ wsStatus }),
      onReconnected: handleReconnected,
    });
    registerCallWsSender((payload) => wsClient?.send(payload) ?? false);
    registerGroupCallWsSender((payload) => wsClient?.send(payload) ?? false);
    registerGroupCallUserProvider(() => get().user);
    registerP2pWsSender((payload) => wsClient?.send(payload) ?? false);
    void wsClient.connect();
    void useGroupCallStore.getState().loadActiveCalls();
  };

  configureApiAuth({
    getAccessToken: () => get().accessToken,
    getRefreshToken: () => get().refreshToken,
    onTokensRefreshed: (auth) => {
      saveSession({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, user: auth.user });
      set({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, user: auth.user });
    },
    onAuthFailed: () => {
      void get().logout();
    },
  });

  const initialSession = loadSession();

  return {
    user: initialSession?.user ?? null,
    accessToken: initialSession?.accessToken ?? null,
    refreshToken: initialSession?.refreshToken ?? null,
    isBootstrapping: initialSession !== null,
    loadingChannelId: null,
    wsStatus: 'disconnected',
    wsNotice: null,
    clearWsNotice: () => {
      if (wsNoticeTimer !== null) {
        clearTimeout(wsNoticeTimer);
        wsNoticeTimer = null;
      }
      set({ wsNotice: null });
    },
    channels: [],
    activeChannelId: null,
    membersByChannel: {},
    messagesByChannel: {},
    hasMoreByChannel: {},
    onlineUsers: new Set<string>(),
    typingByChannel: {},

    initSession: async () => {
      if (sessionInitializing || wsClient) return;
      const stored = loadSession();
      if (!stored) {
        set({ isBootstrapping: false });
        return;
      }
      sessionInitializing = true;

      try {
        // Hydrate cached channels + last viewed channel messages in ONE atomic state update
        const cachedChannels = await readCachedChannels();
        if (cachedChannels.length > 0) {
          const savedChannelId = loadLastChannelId();
          const preferredId =
            (savedChannelId && cachedChannels.some((c) => c.id === savedChannelId)
              ? savedChannelId
              : cachedChannels[0].id);
          const cachedMsgs = await readCachedMessages(preferredId);
          set({
            user: stored.user,
            accessToken: stored.accessToken,
            refreshToken: stored.refreshToken,
            channels: cachedChannels,
            activeChannelId: preferredId,
            messagesByChannel: cachedMsgs.length > 0 ? { [preferredId]: cachedMsgs } : {},
            isBootstrapping: false,
          });
        }

        const me = await api.me();
        set({ user: me });
        saveSession({ accessToken: get().accessToken!, refreshToken: get().refreshToken!, user: me });
        await get().loadChannels();
        connectWs();
      } catch {
        // refresh hook will handle logout if invalid
      } finally {
        set({ isBootstrapping: false });
        sessionInitializing = false;
      }
    },

    setAuth: async (auth) => {
      saveSession({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, user: auth.user });
      set({
        user: auth.user,
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
        isBootstrapping: false,
      });
      await get().loadChannels();
      connectWs();
    },

    updateTokens: (auth) => {
      saveSession({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, user: auth.user });
      set({
        user: auth.user,
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
      });
    },

    logout: async () => {
      useCallStore.getState().resetOnLogout();
      useGroupCallStore.getState().resetOnLogout();
      useP2pStore.getState().resetOnLogout();
      const rt = get().refreshToken;
      if (wsClient) {
        wsClient.disconnect();
        wsClient = null;
      }
      if (rt) {
        try {
          await api.logout(rt);
        } catch {
          // best effort
        }
      }
      saveSession(null);
      saveLastChannelId(null);
      await clearLocalCache();
      set({
        user: null,
        accessToken: null,
        refreshToken: null,
        isBootstrapping: false,
        loadingChannelId: null,
        wsStatus: 'disconnected',
    wsNotice: null,
    clearWsNotice: () => {
      if (wsNoticeTimer !== null) {
        clearTimeout(wsNoticeTimer);
        wsNoticeTimer = null;
      }
      set({ wsNotice: null });
    },
        channels: [],
        activeChannelId: null,
        membersByChannel: {},
        messagesByChannel: {},
        hasMoreByChannel: {},
        onlineUsers: new Set(),
        typingByChannel: {},
      });
    },

    loadChannels: async () => {
      const channels = await api.listChannels();
      void cacheChannels(channels);
      set((state) => {
        const nextOnline = new Set(state.onlineUsers);
        for (const c of channels) {
          if (c.dmPeer) {
            if (c.dmPeer.online) nextOnline.add(c.dmPeer.id);
            else nextOnline.delete(c.dmPeer.id);
          }
        }
        return { channels, onlineUsers: nextOnline };
      });
      const currentActive = get().activeChannelId;
      const validCurrent = currentActive && channels.some((c) => c.id === currentActive) ? currentActive : null;
      if (validCurrent) {
        // Ensure messages & members are refreshed for the restored active channel
        await get().selectChannel(validCurrent);
      } else if (channels.length > 0) {
        const saved = loadLastChannelId();
        const target = saved && channels.some((c) => c.id === saved) ? saved : channels[0].id;
        await get().selectChannel(target);
      }
    },

    selectChannel: async (channelId) => {
      saveLastChannelId(channelId);
      const alreadyHasMessages = (get().messagesByChannel[channelId]?.length ?? 0) > 0;
      set((state) => ({
        activeChannelId: channelId,
        loadingChannelId: alreadyHasMessages ? null : channelId,
        channels: state.channels.map((c) => (c.id === channelId ? { ...c, unreadCount: 0 } : c)),
      }));

      // Instant local cache render if not yet in memory
      if (!alreadyHasMessages) {
        const cached = await readCachedMessages(channelId);
        if (cached.length > 0) {
          set((state) => ({
            loadingChannelId: state.loadingChannelId === channelId ? null : state.loadingChannelId,
            messagesByChannel: { ...state.messagesByChannel, [channelId]: cached },
          }));
        }
      }

      const [page, members] = await Promise.all([
        api.getMessages(channelId, { limit: 50 }),
        api.listMembers(channelId),
      ]);

      const chronological = [...page.items].reverse();
      void cacheMessages(chronological);

      set((state) => {
        const nextOnline = new Set(state.onlineUsers);
        for (const m of members) {
          if (m.online) nextOnline.add(m.userId);
          else nextOnline.delete(m.userId);
        }
        return {
          onlineUsers: nextOnline,
          loadingChannelId: state.loadingChannelId === channelId ? null : state.loadingChannelId,
          membersByChannel: { ...state.membersByChannel, [channelId]: members },
          messagesByChannel: {
            ...state.messagesByChannel,
            [channelId]: mergeMessages(state.messagesByChannel[channelId] ?? [], chronological),
          },
          hasMoreByChannel: { ...state.hasMoreByChannel, [channelId]: page.hasMore },
        };
      });

      const lastMsg = chronological[chronological.length - 1];
      if (lastMsg && wsClient) {
        wsClient.send({ type: 'read.ack', channelId, lastReadMessageId: lastMsg.id });
      }
    },

    loadOlderMessages: async (channelId) => {
      const current = get().messagesByChannel[channelId] ?? [];
      const oldest = current.find((m) => !m.pending);
      if (!oldest) return;

      const page = await api.getMessages(channelId, { before: oldest.id, limit: 50 });
      const chronological = [...page.items].reverse();
      void cacheMessages(chronological);

      set((state) => ({
        messagesByChannel: {
          ...state.messagesByChannel,
          [channelId]: mergeMessages(state.messagesByChannel[channelId] ?? [], chronological),
        },
        hasMoreByChannel: { ...state.hasMoreByChannel, [channelId]: page.hasMore },
      }));
    },

    createChannel: async (type, name, description, memberIds) => {
      const created = await api.createChannel({ type, name, description, memberIds });
      await get().loadChannels();
      await get().selectChannel(created.id);
      return created;
    },

    openDm: async (targetUserId) => {
      const dm = await api.getOrCreateDm(targetUserId);
      await get().loadChannels();
      await get().selectChannel(dm.id);
      return dm;
    },

    joinChannel: async (channelId) => {
      await api.joinPublicChannel(channelId);
      await get().loadChannels();
      await get().selectChannel(channelId);
    },

    addMembers: async (channelId, userIds) => {
      if (userIds.length === 0) return;
      await api.addMembers(channelId, userIds);
      const members = await api.listMembers(channelId);
      set((state) => ({
        membersByChannel: { ...state.membersByChannel, [channelId]: members },
      }));
    },

    removeMember: async (channelId, targetUserId) => {
      await api.removeMember(channelId, targetUserId);
      const isSelf = get().user?.id === targetUserId;
      if (isSelf) {
        await deleteCachedChannelData(channelId);
        const remaining = get().channels.filter((c) => c.id !== channelId);
        const nextActive =
          get().activeChannelId === channelId ? (remaining.find((c) => !c.archived)?.id ?? remaining[0]?.id ?? null) : get().activeChannelId;
        saveLastChannelId(nextActive);
        set((state) => {
          const nextMsgs = { ...state.messagesByChannel };
          delete nextMsgs[channelId];
          return {
            channels: remaining,
            activeChannelId: nextActive,
            messagesByChannel: nextMsgs,
          };
        });
        if (nextActive && nextActive !== get().activeChannelId) {
          await get().selectChannel(nextActive);
        } else if (nextActive) {
          await get().selectChannel(nextActive);
        }
      } else {
        const members = await api.listMembers(channelId);
        set((state) => ({
          membersByChannel: { ...state.membersByChannel, [channelId]: members },
        }));
      }
    },

    archiveChannel: async (channelId) => {
      await api.archiveChannel(channelId);
      set((state) => {
        const channels = state.channels.map((c) => (c.id === channelId ? { ...c, archived: true } : c));
        const nextActive =
          state.activeChannelId === channelId
            ? (channels.find((c) => !c.archived)?.id ?? null)
            : state.activeChannelId;
        saveLastChannelId(nextActive);
        return { channels, activeChannelId: nextActive };
      });
      const nextId = get().activeChannelId;
      if (nextId) {
        await get().selectChannel(nextId);
      }
    },

    unarchiveChannel: async (channelId) => {
      await api.unarchiveChannel(channelId);
      set((state) => ({
        channels: state.channels.map((c) => (c.id === channelId ? { ...c, archived: false } : c)),
      }));
      await get().selectChannel(channelId);
    },

    deleteDm: async (channelId) => {
      await api.deleteDm(channelId);
      await deleteCachedChannelData(channelId);
      const remaining = get().channels.filter((c) => c.id !== channelId);
      const nextActive =
        get().activeChannelId === channelId
          ? (remaining.find((c) => !c.archived)?.id ?? remaining[0]?.id ?? null)
          : get().activeChannelId;
      saveLastChannelId(nextActive);
      set((state) => {
        const nextMsgs = { ...state.messagesByChannel };
        delete nextMsgs[channelId];
        return {
          channels: remaining,
          activeChannelId: nextActive,
          messagesByChannel: nextMsgs,
        };
      });
      if (nextActive) {
        await get().selectChannel(nextActive);
      }
    },

    sendMessage: (channelId, body, attachments = []) => {
      const user = get().user;
      if (!user || !wsClient) return;

      const clientMsgId = generateUuid();
      const optimistic: Message = {
        id: 'pending-' + clientMsgId,
        channelId,
        senderId: user.id,
        clientMsgId,
        threadRootId: null,
        body: body.trim() || null,
        attachments,
        editedAt: null,
        createdAt: new Date().toISOString(),
        pending: true,
      };

      set((state) => ({
        messagesByChannel: {
          ...state.messagesByChannel,
          [channelId]: [...(state.messagesByChannel[channelId] ?? []), optimistic],
        },
      }));

      wsClient.send({
        type: 'msg.send',
        clientMsgId,
        channelId,
        body,
        attachmentIds: attachments.map((a) => a.id),
      });
    },

    editMessage: (messageId, body) => {
      wsClient?.send({ type: 'msg.edit', messageId, body });
    },

    deleteMessage: (messageId) => {
      wsClient?.send({ type: 'msg.delete', messageId });
    },

    toggleReaction: (messageId, emoji) => {
      wsClient?.send({ type: 'reaction.toggle', messageId, emoji });
    },

    sendTyping: (channelId) => {
      wsClient?.send({ type: 'typing.start', channelId });
    },
  };
});
