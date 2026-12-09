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
import { registerCallWsSender, useCallStore } from './useCallStore';
import {
  cacheChannels,
  cacheMessages,
  clearLocalCache,
  deleteCachedMessage,
  readCachedChannels,
  readCachedMessages,
} from '../db/cache';

const STORAGE_KEY = 'open_connect_session_v1';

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
  wsStatus: WsStatus;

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

  sendMessage: (channelId: string, body: string, attachments?: Attachment[]) => void;
  editMessage: (messageId: string, body: string) => void;
  deleteMessage: (messageId: string) => void;
  toggleReaction: (messageId: string, emoji: string) => void;
  sendTyping: (channelId: string) => void;
}

let wsClient: ChatWsClient | null = null;
let sessionInitializing = false;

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
      case 'call.ended': {
        useCallStore.getState().handleCallEvent(event);
        break;
      }

      default:
        break;
    }
  };

  const handleReconnected = () => {
    const activeId = get().activeChannelId;
    void get().loadChannels();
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
    void wsClient.connect();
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

  return {
    user: null,
    accessToken: null,
    refreshToken: null,
    wsStatus: 'disconnected',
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
      if (!stored) return;
      sessionInitializing = true;
      set({
        user: stored.user,
        accessToken: stored.accessToken,
        refreshToken: stored.refreshToken,
      });

      const cachedChannels = await readCachedChannels();
      if (cachedChannels.length > 0) {
        set({ channels: cachedChannels });
      }

      try {
        const me = await api.me();
        set({ user: me });
        saveSession({ accessToken: get().accessToken!, refreshToken: get().refreshToken!, user: me });
        await get().loadChannels();
        connectWs();
      } catch {
        // refresh hook will handle logout if invalid
      } finally {
        sessionInitializing = false;
      }
    },

    setAuth: async (auth) => {
      saveSession({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, user: auth.user });
      set({
        user: auth.user,
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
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
      await clearLocalCache();
      set({
        user: null,
        accessToken: null,
        refreshToken: null,
        wsStatus: 'disconnected',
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
      if (!get().activeChannelId && channels.length > 0) {
        await get().selectChannel(channels[0].id);
      }
    },

    selectChannel: async (channelId) => {
      set((state) => ({
        activeChannelId: channelId,
        channels: state.channels.map((c) => (c.id === channelId ? { ...c, unreadCount: 0 } : c)),
      }));

      // Instant local cache render
      const cached = await readCachedMessages(channelId);
      if (cached.length > 0 && (get().messagesByChannel[channelId]?.length ?? 0) === 0) {
        set((state) => ({
          messagesByChannel: { ...state.messagesByChannel, [channelId]: cached },
        }));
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
        await get().loadChannels();
        const remaining = get().channels.filter((c) => c.id !== channelId);
        set({
          channels: remaining,
          activeChannelId: get().activeChannelId === channelId ? (remaining[0]?.id ?? null) : get().activeChannelId,
        });
        const nextId = get().activeChannelId;
        if (nextId) {
          await get().selectChannel(nextId);
        }
      } else {
        const members = await api.listMembers(channelId);
        set((state) => ({
          membersByChannel: { ...state.membersByChannel, [channelId]: members },
        }));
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
