import {
  focusDesktopWindow,
  isElectronApp,
  showElectronNotification,
} from '../rtc/desktopBridge';

export type NotificationMode = 'mentions' | 'all' | 'dnd';

export interface NotificationPrefs {
  enabled: boolean;
  soundEnabled: boolean;
  mode: NotificationMode;
}

const PREFS_KEY = 'open_connect_notification_prefs';

const DEFAULT_PREFS: NotificationPrefs = {
  enabled: true,
  soundEnabled: true,
  mode: 'mentions',
};

let chimeCtx: AudioContext | null = null;
let clickHandler: ((channelId?: string) => void) | null = null;

export function registerNotificationClickHandler(handler: (channelId?: string) => void) {
  clickHandler = handler;
}

export function getNotificationPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    const mode: NotificationMode =
      parsed.mode === 'all' || parsed.mode === 'dnd' || parsed.mode === 'mentions'
        ? parsed.mode
        : DEFAULT_PREFS.mode;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_PREFS.enabled,
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : DEFAULT_PREFS.soundEnabled,
      mode,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveNotificationPrefs(next: NotificationPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (isElectronApp()) return 'granted';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (isElectronApp()) return 'granted';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function playNotificationChime(): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!chimeCtx) {
      chimeCtx = new Ctx();
    }
    if (chimeCtx.state === 'suspended') {
      void chimeCtx.resume();
    }
    const now = chimeCtx.currentTime;
    const notes = [
      { freq: 659.25, offset: 0.0, dur: 0.14 }, // E5
      { freq: 880.0, offset: 0.09, dur: 0.22 }, // A5
    ];
    for (const n of notes) {
      const osc = chimeCtx.createOscillator();
      const gain = chimeCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.offset);
      gain.gain.setValueAtTime(0.0001, now + n.offset);
      gain.gain.exponentialRampToValueAtTime(0.11, now + n.offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.offset + n.dur);
      osc.connect(gain);
      gain.connect(chimeCtx.destination);
      osc.start(now + n.offset);
      osc.stop(now + n.offset + n.dur + 0.02);
    }
  } catch {
    // ignore audio autoplay restrictions
  }
}

function dispatchOsNotification(opts: {
  title: string;
  body: string;
  channelId?: string;
  playSound?: boolean;
}) {
  const prefs = getNotificationPrefs();
  if (!prefs.enabled || prefs.mode === 'dnd') return;

  if (opts.playSound !== false && prefs.soundEnabled) {
    playNotificationChime();
  }

  if (isElectronApp()) {
    showElectronNotification({
      title: opts.title,
      body: opts.body,
      channelId: opts.channelId,
    });
    return;
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const notif = new Notification(opts.title, {
      body: opts.body,
      silent: true, // We play our own crisp Web Audio chime above
    });
    notif.onclick = () => {
      window.focus();
      void focusDesktopWindow();
      clickHandler?.(opts.channelId);
      notif.close();
    };
  } catch {
    // ignore platform notification errors
  }
}

export function notifyNewMessage(params: {
  channelId: string;
  activeChannelId: string | null;
  isDm: boolean;
  isMentioned: boolean;
  senderName: string;
  channelLabel: string;
  body: string;
}) {
  const prefs = getNotificationPrefs();
  if (!prefs.enabled || prefs.mode === 'dnd') return;

  // Suppress if user is actively looking at this exact conversation
  const isViewingThisChannel =
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    document.hasFocus() &&
    params.activeChannelId === params.channelId;
  if (isViewingThisChannel) return;

  if (prefs.mode === 'mentions' && !params.isDm && !params.isMentioned) {
    return;
  }

  const title = params.isDm
    ? params.senderName
    : params.isMentioned
      ? `${params.senderName} mentioned you in #${params.channelLabel}`
      : `${params.senderName} in #${params.channelLabel}`;

  const preview = params.body.length > 120 ? `${params.body.slice(0, 117)}...` : params.body;
  dispatchOsNotification({
    title,
    body: preview || 'Sent an attachment',
    channelId: params.channelId,
    playSound: true,
  });
}

export function notifyIncomingCall(params: {
  callerName: string;
  mediaType: 'AUDIO' | 'VIDEO';
  channelId: string;
}) {
  const isFocused =
    typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
  if (isFocused) return;

  dispatchOsNotification({
    title: params.mediaType === 'VIDEO' ? 'Incoming Video Call' : 'Incoming Voice Call',
    body: `${params.callerName} is calling you — click to answer`,
    channelId: params.channelId,
    playSound: false, // CallOverlay already plays synthesized ringtone
  });
}

export function notifyGroupCallInvite(params: {
  inviterName: string;
  channelName: string;
  mediaType: 'AUDIO' | 'VIDEO';
  channelId: string;
}) {
  const isFocused =
    typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
  if (isFocused) return;

  dispatchOsNotification({
    title: params.mediaType === 'VIDEO' ? 'Group Video Call Invite' : 'Group Voice Call Invite',
    body: `${params.inviterName} invited you to join ${params.channelName}`,
    channelId: params.channelId,
    playSound: true,
  });
}

export function notifyIncomingP2p(params: {
  senderName: string;
  fileName: string;
  fileSize: number;
  channelId: string;
}) {
  const isFocused =
    typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
  if (isFocused) return;

  const sizeLabel =
    params.fileSize >= 1024 * 1024
      ? `${(params.fileSize / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(params.fileSize / 1024))} KB`;

  dispatchOsNotification({
    title: `Incoming P2P File from ${params.senderName}`,
    body: `${params.fileName} (${sizeLabel}) — click to accept`,
    channelId: params.channelId,
    playSound: true,
  });
}

export async function sendTestNotification(): Promise<'sent' | 'denied' | 'unsupported'> {
  const perm = await requestNotificationPermission();
  if (perm === 'unsupported') return 'unsupported';
  if (perm !== 'granted') return 'denied';

  const prefs = getNotificationPrefs();
  if (prefs.soundEnabled) {
    playNotificationChime();
  }

  if (isElectronApp()) {
    showElectronNotification({
      title: 'Open-Connect Notifications Active',
      body: 'You will be alerted for DMs, @mentions, calls, and P2P transfers.',
    });
    return 'sent';
  }

  try {
    const n = new Notification('Open-Connect Notifications Active', {
      body: 'You will be alerted for DMs, @mentions, calls, and P2P transfers.',
      silent: true,
    });
    n.onclick = () => {
      window.focus();
      void focusDesktopWindow();
      n.close();
    };
  } catch {
    // ignore
  }
  return 'sent';
}
