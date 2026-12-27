import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { api, configureApiAuth, loadSavedServerUrl } from '../api/client';
import type {
  AuthResponse,
  ChannelMember,
  ChannelSummary,
  ChannelType,
  Message,
  User,
  WsIncomingEvent,
} from '../api/types';
import { ChatWsClient, type WsStatus } from '../api/wsClient';
import { registerCallWsSender, useCallStore } from './useCallStore';
import {
  registerGroupCallUserProvider,
  registerGroupCallWsSender,
  useGroupCallStore,
} from './useGroupCallStore';
import { registerP2pWsSender, useP2pStore } from './useP2pStore';
import { clearChannelNotifications, showLocalNotification } from '../utils/notifications';

const AUTH_STORAGE_KEY = 'open_connect_mobile_auth';

interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  user: User;
}

function generateUuidV4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

let wsClient: ChatWsClient | null = null;
let lastTypingSentAt = 0;

interface ChatState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  isBootstrapping: boolean;
  wsStatus: WsStatus;
  channels: ChannelSummary[];
  activeChannelId: string | null;
  messagesByChannel: Record<string, Message[]>;
  membersByChannel: Record<string, ChannelMember[]>;
  typingByChannel: Record<string, Record<string, number>>;
  onlineUserIds: Record<string, boolean>;

  initSession: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<void>;
  register: (payload: { username: string; email: string; password: string; displayName: string }) => Promise<void>;
  logout: () => Promise<void>;
  refreshChannels: () => Promise<void>;
  selectChannel: (channelId: string | null) => Promise<void>;
  sendMessage: (body: string) => void;
  sendTyping: () => void;
  toggleReaction: (messageId: string, emoji: string) => void;
  deleteMessage: (messageId: string) => void;
  createChannel: (name: string, type: ChannelType, description?: string) => Promise<ChannelSummary>;
  startDm: (targetUserId: string) => Promise<ChannelSummary>;
  sendWsPayload: (payload: Record<string, unknown>) => boolean;
}

async function persistAuth(auth: StoredAuth | null): Promise<void> {
  try {
    if (auth) {
      await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    } else {
      await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export const useChatStore = create<ChatState>((set, get) => {
  const applyAuth = async (auth: AuthResponse) => {
    set({
      user: auth.user,
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
    });
    await persistAuth({
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      user: auth.user,
    });
  };

  const handleWsEvent = (event: WsIncomingEvent) => {
    switch (event.type) {
      case 'msg.new': {
        const msg = event.message;
        const { activeChannelId, user } = get();
        set((state) => {
          const existing = state.messagesByChannel[msg.channelId] ?? [];
          const filtered = existing.filter(
            (m) => m.id !== msg.id && m.clientMsgId !== msg.clientMsgId
          );
          const nextMessages = [...filtered, msg];
          const nextChannels = state.channels.map((ch) => {
            if (ch.id !== msg.channelId) return ch;
            const shouldIncrement = activeChannelId !== msg.channelId && msg.senderId !== user?.id;
            return {
              ...ch,
              unreadCount: shouldIncrement ? ch.unreadCount + 1 : ch.unreadCount,
              updatedAt: msg.createdAt,
            };
          });
          return {
            messagesByChannel: { ...state.messagesByChannel, [msg.channelId]: nextMessages },
            channels: nextChannels,
          };
        });
        if (get().activeChannelId === msg.channelId) {
          wsClient?.send({ type: 'read.ack', channelId: msg.channelId, lastReadMessageId: msg.id });
        } else if (msg.senderId !== user?.id) {
          const ch = get().channels.find((c) => c.id === msg.channelId);
          const isDm = ch?.type === 'DM';
          const channelTitle = isDm
            ? ch?.dmPeer?.displayName || ch?.dmPeer?.username || 'Direct Message'
            : ch?.name
              ? `# ${ch.name}`
              : 'Channel';
          const members = get().membersByChannel[msg.channelId] ?? [];
          const sender = members.find((m) => m.userId === msg.senderId);
          const senderName =
            (isDm ? ch?.dmPeer?.displayName || ch?.dmPeer?.username : sender?.displayName || sender?.username) ||
            channelTitle;
          void showLocalNotification({
            title: senderName,
            subtitle: isDm ? 'Direct Message' : channelTitle,
            body: msg.body || 'Sent an attachment',
            channelId: msg.channelId,
            channelTitle,
          });
        }
        break;
      }
      case 'msg.ack': {
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          return {
            messagesByChannel: {
              ...state.messagesByChannel,
              [event.channelId]: list.map((m) =>
                m.clientMsgId === event.clientMsgId
                  ? { ...m, id: event.messageId, createdAt: event.createdAt, pending: false }
                  : m
              ),
            },
          };
        });
        break;
      }
      case 'msg.updated': {
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          return {
            messagesByChannel: {
              ...state.messagesByChannel,
              [event.channelId]: list.map((m) =>
                m.id === event.messageId ? { ...m, body: event.body, editedAt: event.editedAt } : m
              ),
            },
          };
        });
        break;
      }
      case 'msg.deleted': {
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
      case 'reaction.updated': {
        set((state) => {
          const list = state.messagesByChannel[event.channelId] ?? [];
          return {
            messagesByChannel: {
              ...state.messagesByChannel,
              [event.channelId]: list.map((m) =>
                m.id === event.messageId ? { ...m, reactions: event.reactions } : m
              ),
            },
          };
        });
        break;
      }
      case 'typing': {
        const myId = get().user?.id;
        if (event.userId === myId) return;
        const expiresMs = Date.parse(event.expiresAt) || Date.now() + 4000;
        set((state) => ({
          typingByChannel: {
            ...state.typingByChannel,
            [event.channelId]: {
              ...(state.typingByChannel[event.channelId] ?? {}),
              [event.userId]: expiresMs,
            },
          },
        }));
        break;
      }
      case 'presence.update': {
        const isOnline = event.status === 'ONLINE';
        set((state) => ({
          onlineUserIds: { ...state.onlineUserIds, [event.userId]: isOnline },
          channels: state.channels.map((ch) =>
            ch.dmPeer && ch.dmPeer.id === event.userId
              ? { ...ch, dmPeer: { ...ch.dmPeer, online: isOnline } }
              : ch
          ),
        }));
        break;
      }
      case 'channel.sync': {
        void get().refreshChannels();
        break;
      }
      default: {
        if (event.type.startsWith('call.')) {
          useCallStore.getState().handleCallEvent(event);
        } else if (event.type.startsWith('room.')) {
          useGroupCallStore.getState().handleGroupCallEvent(event);
        } else if (event.type.startsWith('p2p.')) {
          useP2pStore.getState().handleP2pEvent(event);
        }
        break;
      }
    }
  };

  const connectWs = () => {
    wsClient?.disconnect();
    wsClient = new ChatWsClient({
      onEvent: handleWsEvent,
      onStatusChange: (wsStatus) => set({ wsStatus }),
      onReconnected: () => {
        void get().refreshChannels();
        void useGroupCallStore.getState().loadActiveCalls();
        const activeId = get().activeChannelId;
        if (activeId) {
          void get().selectChannel(activeId);
        }
      },
    });
    registerCallWsSender((payload) => wsClient?.send(payload) ?? false);
    registerGroupCallWsSender((payload) => wsClient?.send(payload) ?? false);
    registerP2pWsSender((payload) => wsClient?.send(payload) ?? false);
    registerGroupCallUserProvider(() => {
      const u = get().user;
      return u ? { id: u.id, username: u.username, displayName: u.displayName } : null;
    });
    void wsClient.connect();
  };

  configureApiAuth({
    getAccessToken: () => get().accessToken,
    getRefreshToken: () => get().refreshToken,
    onTokensRefreshed: (auth) => {
      void applyAuth(auth);
    },
    onAuthFailed: () => {
      wsClient?.disconnect();
      wsClient = null;
      void persistAuth(null);
      set({
        user: null,
        accessToken: null,
        refreshToken: null,
        channels: [],
        activeChannelId: null,
        wsStatus: 'disconnected',
      });
    },
  });

  return {
    user: null,
    accessToken: null,
    refreshToken: null,
    isBootstrapping: true,
    wsStatus: 'disconnected',
    channels: [],
    activeChannelId: null,
    messagesByChannel: {},
    membersByChannel: {},
    typingByChannel: {},
    onlineUserIds: {},

    initSession: async () => {
      set({ isBootstrapping: true });
      await loadSavedServerUrl();
      try {
        const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as StoredAuth;
          set({
            user: parsed.user,
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
          });
          const me = await api.me();
          set({ user: me });
          await get().refreshChannels();
          void useGroupCallStore.getState().loadActiveCalls();
          connectWs();
        }
      } catch {
        await persistAuth(null);
        set({ user: null, accessToken: null, refreshToken: null });
      } finally {
        set({ isBootstrapping: false });
      }
    },

    login: async (identifier, password) => {
      const auth = await api.login({ identifier, password });
      await applyAuth(auth);
      await get().refreshChannels();
      void useGroupCallStore.getState().loadActiveCalls();
      connectWs();
    },

    register: async (payload) => {
      const auth = await api.register(payload);
      await applyAuth(auth);
      await get().refreshChannels();
      void useGroupCallStore.getState().loadActiveCalls();
      connectWs();
    },

    logout: async () => {
      useCallStore.getState().resetOnLogout();
      useGroupCallStore.getState().resetOnLogout();
      useP2pStore.getState().resetOnLogout();
      const rt = get().refreshToken;
      wsClient?.disconnect();
      wsClient = null;
      if (rt) {
        await api.logout(rt).catch(() => {});
      }
      await persistAuth(null);
      set({
        user: null,
        accessToken: null,
        refreshToken: null,
        channels: [],
        activeChannelId: null,
        messagesByChannel: {},
        membersByChannel: {},
        wsStatus: 'disconnected',
      });
    },

    refreshChannels: async () => {
      const channels = await api.listChannels();
      const online: Record<string, boolean> = { ...get().onlineUserIds };
      for (const ch of channels) {
        if (ch.dmPeer) {
          online[ch.dmPeer.id] = ch.dmPeer.online;
        }
      }
      set({ channels, onlineUserIds: online });
    },

    selectChannel: async (channelId) => {
      set({ activeChannelId: channelId });
      if (!channelId) return;
      void clearChannelNotifications(channelId);

      const [page, members] = await Promise.all([
        api.getMessages(channelId, { limit: 50 }),
        api.listMembers(channelId).catch(() => [] as ChannelMember[]),
      ]);

      const sorted = [...page.items].reverse();
      set((state) => ({
        messagesByChannel: { ...state.messagesByChannel, [channelId]: sorted },
        membersByChannel: { ...state.membersByChannel, [channelId]: members },
        channels: state.channels.map((ch) =>
          ch.id === channelId ? { ...ch, unreadCount: 0 } : ch
        ),
      }));

      const lastMsg = sorted[sorted.length - 1];
      if (lastMsg) {
        wsClient?.send({
          type: 'read.ack',
          channelId,
          lastReadMessageId: lastMsg.id,
        });
      }
    },

    sendMessage: (rawBody) => {
      const body = rawBody.trim();
      const { activeChannelId, user } = get();
      if (!body || !activeChannelId || !user) return;

      const clientMsgId = generateUuidV4();
      const optimistic: Message = {
        id: `temp-${clientMsgId}`,
        channelId: activeChannelId,
        senderId: user.id,
        clientMsgId,
        threadRootId: null,
        body,
        attachments: [],
        reactions: [],
        editedAt: null,
        createdAt: new Date().toISOString(),
        pending: true,
      };

      set((state) => ({
        messagesByChannel: {
          ...state.messagesByChannel,
          [activeChannelId]: [...(state.messagesByChannel[activeChannelId] ?? []), optimistic],
        },
      }));

      wsClient?.send({
        type: 'msg.send',
        channelId: activeChannelId,
        clientMsgId,
        body,
        attachmentIds: [],
      });
    },

    sendTyping: () => {
      const { activeChannelId } = get();
      if (!activeChannelId) return;
      const now = Date.now();
      if (now - lastTypingSentAt < 2500) return;
      lastTypingSentAt = now;
      wsClient?.send({ type: 'typing.start', channelId: activeChannelId });
    },

    toggleReaction: (messageId, emoji) => {
      const { activeChannelId } = get();
      if (!activeChannelId) return;
      wsClient?.send({ type: 'reaction.toggle', channelId: activeChannelId, messageId, emoji });
    },

    deleteMessage: (messageId) => {
      const { activeChannelId } = get();
      if (!activeChannelId) return;
      wsClient?.send({ type: 'msg.delete', channelId: activeChannelId, messageId });
    },

    createChannel: async (name, type, description) => {
      const created = await api.createChannel({ name, type, description });
      await get().refreshChannels();
      await get().selectChannel(created.id);
      return created;
    },

    startDm: async (targetUserId) => {
      const dm = await api.getOrCreateDm(targetUserId);
      await get().refreshChannels();
      await get().selectChannel(dm.id);
      return dm;
    },

    sendWsPayload: (payload) => wsClient?.send(payload) ?? false,
  };
});
