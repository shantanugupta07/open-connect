import type {
  ActiveRoomSummary,
  Attachment,
  AuthResponse,
  ChannelMember,
  ChannelSummary,
  ChannelType,
  DownloadUrlResponse,
  Message,
  MessagePage,
  PresignUploadResponse,
  User,
  UserSummary,
  WsTicketResponse,
} from './types';

import { isDesktopApp } from '../rtc/desktopBridge';

export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const SERVER_URL_KEY = 'open_connect_server_url';
const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export function getSavedServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_URL_KEY)?.trim().replace(/\/$/, '');
    if (saved) return saved;
  } catch {
    // ignore
  }
  if (ENV_API_BASE) return ENV_API_BASE;
  return isDesktopApp() ? 'http://127.0.0.1:8120' : '';
}

export function setSavedServerUrl(url: string) {
  const normalized = url.trim().replace(/\/$/, '');
  try {
    if (normalized) localStorage.setItem(SERVER_URL_KEY, normalized);
    else localStorage.removeItem(SERVER_URL_KEY);
  } catch {
    // ignore
  }
}

export function getWsBaseUrl(): string {
  const base = getSavedServerUrl();
  if (base) {
    return base.replace(/^http/, 'ws');
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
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
  if (refreshPromise) {
    return refreshPromise;
  }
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
        body: JSON.stringify({ refreshToken, deviceInfo: navigator.userAgent.slice(0, 120) }),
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
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (auth) {
    const token = hooks.getAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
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
    let code = 'HTTP_' + res.status;
    let detail = res.statusText || 'Request failed';
    try {
      const errBody = await res.json();
      if (errBody.code) code = errBody.code;
      if (errBody.detail) detail = errBody.detail;
      else if (errBody.message) detail = errBody.message;
    } catch {
      // ignore non-json error bodies
    }
    throw new ApiError(res.status, code, detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export { sha256Hex } from '../utils/crypto';

function normalizeStorageUrl(rawUrl: string): string {
  if (typeof window === 'undefined' || isDesktopApp() || window.location.protocol !== 'https:') {
    return rawUrl;
  }
  if (!rawUrl.startsWith('http://')) {
    return rawUrl;
  }
  try {
    const parsed = new URL(rawUrl);
    return `/storage${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl;
  }
}

export const api = {
  // Auth
  register: (payload: { username: string; email: string; password: string; displayName: string }) =>
    request<AuthResponse>(
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ ...payload, deviceInfo: navigator.userAgent.slice(0, 120) }),
      },
      false
    ),

  login: (payload: { identifier: string; password: string }) =>
    request<AuthResponse>(
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ ...payload, deviceInfo: navigator.userAgent.slice(0, 120) }),
      },
      false
    ),

  logout: (refreshToken: string) =>
    request<void>('/api/v1/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<AuthResponse>('/api/v1/auth/password', {
      method: 'POST',
      body: JSON.stringify({ ...payload, deviceInfo: navigator.userAgent.slice(0, 120) }),
    }),

  me: () => request<User>('/api/v1/auth/me'),

  wsTicket: () => request<WsTicketResponse>('/api/v1/auth/ws-ticket', { method: 'POST' }),

  // Channels & Users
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

  addMembers: (channelId: string, userIds: string[]) =>
    request<void>(`/api/v1/channels/${channelId}/members`, {
      method: 'POST',
      body: JSON.stringify({ userIds }),
    }),

  removeMember: (channelId: string, targetUserId: string) =>
    request<void>(`/api/v1/channels/${channelId}/members/${targetUserId}`, {
      method: 'DELETE',
    }),

  archiveChannel: (channelId: string) =>
    request<void>(`/api/v1/channels/${channelId}/archive`, { method: 'POST' }),

  unarchiveChannel: (channelId: string) =>
    request<void>(`/api/v1/channels/${channelId}/unarchive`, { method: 'POST' }),

  deleteDm: (channelId: string) =>
    request<void>(`/api/v1/channels/${channelId}/dm`, { method: 'DELETE' }),

  searchUsers: (q: string) =>
    request<UserSummary[]>(`/api/v1/users/search?q=${encodeURIComponent(q)}`),

  // Messages & Search
  getMessages: (channelId: string, params: { before?: string; after?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.before) qs.set('before', params.before);
    if (params.after) qs.set('after', params.after);
    qs.set('limit', String(params.limit ?? 50));
    return request<MessagePage>(`/api/v1/channels/${channelId}/messages?${qs.toString()}`);
  },

  searchMessages: (q: string, channelId?: string) => {
    const qs = new URLSearchParams({ q, limit: '25' });
    if (channelId) qs.set('channelId', channelId);
    return request<Message[]>(`/api/v1/search?${qs.toString()}`);
  },

  // Attachments (5 MB MinIO pipeline)
  presignUpload: async (payload: { filename: string; mimeType: string; sizeBytes: number; sha256: string }) => {
    const res = await request<PresignUploadResponse>('/api/v1/attachments/presign', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return { ...res, uploadUrl: normalizeStorageUrl(res.uploadUrl) };
  },

  uploadToStorage: async (uploadUrl: string, file: File): Promise<void> => {
    const res = await fetch(normalizeStorageUrl(uploadUrl), {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    if (!res.ok) {
      throw new ApiError(res.status, 'UPLOAD_FAILED', 'Failed to upload file to object storage');
    }
  },

  completeUpload: (attachmentId: string) =>
    request<Attachment>(`/api/v1/attachments/${attachmentId}/complete`, { method: 'POST' }),

  getDownloadUrl: async (attachmentId: string) => {
    const res = await request<DownloadUrlResponse>(`/api/v1/attachments/${attachmentId}/download`);
    return { ...res, downloadUrl: normalizeStorageUrl(res.downloadUrl) };
  },
};
