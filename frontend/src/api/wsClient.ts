import { api, getWsBaseUrl } from './client';
import type { WsIncomingEvent } from './types';

export type WsStatus = 'disconnected' | 'connecting' | 'connected';

interface WsListeners {
  onEvent: (event: WsIncomingEvent) => void;
  onStatusChange: (status: WsStatus) => void;
  onReconnected: () => void;
}

export class ChatWsClient {
  private ws: WebSocket | null = null;
  private listeners: WsListeners;
  private closedByUser = false;
  private hasConnectedOnce = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private outboundQueue: Record<string, unknown>[] = [];

  constructor(listeners: WsListeners) {
    this.listeners = listeners;
  }

  async connect(): Promise<void> {
    this.closedByUser = false;
    this.clearTimers();
    this.listeners.onStatusChange('connecting');

    try {
      const { ticket } = await api.wsTicket();
      if (this.closedByUser) return;

      const url = `${getWsBaseUrl()}/ws?ticket=${encodeURIComponent(ticket)}`;
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        const isReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.reconnectAttempt = 0;
        this.listeners.onStatusChange('connected');
        this.startHeartbeat();
        // Flush any messages queued while connecting
        while (this.outboundQueue.length > 0 && socket.readyState === WebSocket.OPEN) {
          const next = this.outboundQueue.shift()!;
          socket.send(JSON.stringify(next));
        }
        if (isReconnect) {
          this.listeners.onReconnected();
        }
      };

      socket.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data as string) as WsIncomingEvent;
          this.listeners.onEvent(parsed);
        } catch {
          // ignore malformed frames
        }
      };

      socket.onclose = (ev) => {
        this.stopHeartbeat();
        this.ws = null;
        this.listeners.onStatusChange('disconnected');
        if (!this.closedByUser) {
          console.warn('[WS] disconnected', ev.code, ev.reason);
          this.scheduleReconnect();
        }
      };

      socket.onerror = (err) => {
        console.warn('[WS] socket error', err);
        socket.close();
      };
    } catch (err) {
      console.warn('[WS] connect failed', err);
      this.listeners.onStatusChange('disconnected');
      if (!this.closedByUser) {
        this.scheduleReconnect();
      }
    }
  }

  disconnect() {
    this.closedByUser = true;
    this.outboundQueue = [];
    this.clearTimers();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.listeners.onStatusChange('disconnected');
  }

  send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      if (payload.type === 'msg.send' || payload.type === 'msg.edit' || payload.type === 'msg.delete') {
        this.outboundQueue.push(payload);
      }
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.send({ type: 'ping' });
    }, 25_000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    const delay = Math.min(30_000, 1_000 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt++;
    this.reconnectTimer = window.setTimeout(() => {
      void this.connect();
    }, delay);
  }

  private clearTimers() {
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
