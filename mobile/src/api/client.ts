import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type {
  ActiveRoomSummary,
  AuthResponse,
  ChannelMember,
  ChannelSummary,
  ChannelType,
  Message,
  MessagePage,
  User,
  UserSummary,
  WsTicketResponse,
} from './types';

const SERVER_URL_KEY = 'open_connect_server_url';
// iOS Simulator shares the Mac's loopback (127.0.0.1); Android Emulator uses 10.0.2.2
const DEFAULT_SERVER_URL =
  Platform.OS === 'android' ? 'http://10.0.2.2:8120' : 'http://127.0.0.1:8120';

let cachedServerUrl = DEFAULT_SERVER_URL;

export async function loadSavedServerUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(SERVER_URL_KEY);
    if (saved && saved.trim()) {
      cachedServerUrl = saved.trim().replace(/\/$/, '');
    }
  } catch {
    // ignore storage read errors
  }
  return cachedServerUrl;
}

export function getSavedServerUrl(): string {
  return cachedServerUrl;
}

export async function setSavedServerUrl(url: string): Promise<void> {
  const normalized = url.trim().replace(/\/$/, '') || DEFAULT_SERVER_URL;
  cachedServerUrl = normalized;
  try {
    await AsyncStorage.setItem(SERVER_URL_KEY, normalized);
  } catch {
    // ignore
  }
}

export function getWsBaseUrl(): string {
  return cachedServerUrl.replace(/^http/, 'ws');
}

function getDeviceInfo(): string {
  return `OpenConnect-Mobile/${Platform.OS}-${String(Platform.Version)}`;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface TokenHooks {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokensRefreshed: (auth: AuthResponse) => void;
  onAuthFailed: () => void;
}

let hooks: TokenHooks = {
  getAccessToken: () => null,
  getRefreshToken: () => null,
  onTokensRefreshed: () => {},
  onAuthFailed: () => {},
};

let refreshPromise: Promise<string | null> | null = null;

export function configureApiAuth(nextHooks: TokenHooks) {
  hooks = nextHooks;
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  const refreshToken = hooks.getRefreshToken();
  if (!refreshToken) {
    hooks.onAuthFailed();
    return null;
  }
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${getSavedServerUrl()}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken, deviceInfo: getDeviceInfo() }),
      });
      if (!res.ok) {
        hooks.onAuthFailed();
        return null;
      }
      const data = (await res.json()) as AuthResponse;
      hooks.onTokensRefreshed(data);
      return data.accessToken;
    } catch {
      hooks.onAuthFailed();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  auth = true,
  retried = false
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = hooks.getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${getSavedServerUrl()}${path}`, { ...options, headers });

  if (res.status === 401 && auth && !retried) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return request<T>(path, options, auth, true);
    }
  }

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let detail = res.statusText || 'Request failed';
    try {
      const errBody = (await res.json()) as { code?: string; detail?: string; message?: string };
      if (errBody.code) code = errBody.code;
      if (errBody.detail) detail = errBody.detail;
      else if (errBody.message) detail = errBody.message;
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(res.status, code, detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  register: (payload: { username: string; email: string; password: string; displayName: string }) =>
    request<AuthResponse>(
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ ...payload, deviceInfo: getDeviceInfo() }),
      },
      false
    ),

  login: (payload: { identifier: string; password: string }) =>
    request<AuthResponse>(
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ ...payload, deviceInfo: getDeviceInfo() }),
      },
      false
    ),

  logout: (refreshToken: string) =>
    request<void>('/api/v1/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),

  me: () => request<User>('/api/v1/auth/me'),

  wsTicket: () => request<WsTicketResponse>('/api/v1/auth/ws-ticket', { method: 'POST' }),

  listChannels: () => request<ChannelSummary[]>('/api/v1/channels'),

  listActiveCalls: () => request<ActiveRoomSummary[]>('/api/v1/channels/active-calls'),

  listPublicChannels: () => request<ChannelSummary[]>('/api/v1/channels/public'),

  createChannel: (payload: { type: ChannelType; name: string; description?: string; memberIds?: string[] }) =>
    request<ChannelSummary>('/api/v1/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getOrCreateDm: (targetUserId: string) =>
    request<ChannelSummary>('/api/v1/channels/dm', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    }),

  joinPublicChannel: (channelId: string) =>
    request<ChannelSummary>(`/api/v1/channels/${channelId}/join`, { method: 'POST' }),

  listMembers: (channelId: string) =>
    request<ChannelMember[]>(`/api/v1/channels/${channelId}/members`),

  searchUsers: (q: string) =>
    request<UserSummary[]>(`/api/v1/users/search?q=${encodeURIComponent(q)}`),

  getMessages: (channelId: string, params: { before?: string; after?: string; limit?: number } = {}) => {
    const qs: string[] = [`limit=${params.limit ?? 50}`];
    if (params.before) qs.push(`before=${encodeURIComponent(params.before)}`);
    if (params.after) qs.push(`after=${encodeURIComponent(params.after)}`);
    return request<MessagePage>(`/api/v1/channels/${channelId}/messages?${qs.join('&')}`);
  },

  searchMessages: (q: string, channelId?: string) => {
    const qs = [`q=${encodeURIComponent(q)}`, 'limit=25'];
    if (channelId) qs.push(`channelId=${encodeURIComponent(channelId)}`);
    return request<Message[]>(`/api/v1/search?${qs.join('&')}`);
  },

  registerPushToken: (payload: {
    platform: 'IOS' | 'ANDROID';
    tokenType: 'FCM' | 'APNS' | 'APNS_VOIP';
    token: string;
  }) =>
    request<void>('/api/v1/push-tokens', {
      method: 'POST',
      body: JSON.stringify({ ...payload, deviceInfo: getDeviceInfo() }),
    }),

  unregisterPushToken: (token: string) =>
    request<void>('/api/v1/push-tokens', {
      method: 'DELETE',
      body: JSON.stringify({ token }),
    }),
};
