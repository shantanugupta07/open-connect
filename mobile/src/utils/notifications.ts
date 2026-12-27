import notifee, {
  AndroidImportance,
  AuthorizationStatus,
  EventType,
} from '@notifee/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { navigateToChat } from '../navigation/navigationRef';

const NOTIF_ENABLED_KEY = 'open_connect_mobile_notif_enabled';
const CHANNEL_ID = 'open-connect-default';

let notificationsEnabled = true;
let channelCreated = false;

export interface LocalNotificationPayload {
  title: string;
  subtitle?: string;
  body: string;
  channelId?: string;
  channelTitle?: string;
}

async function ensureAndroidChannel() {
  if (Platform.OS !== 'android' || channelCreated) return;
  try {
    await notifee.createChannel({
      id: CHANNEL_ID,
      name: 'Open-Connect Alerts',
      importance: AndroidImportance.HIGH,
      sound: 'default',
    });
    channelCreated = true;
  } catch {
    // ignore
  }
}

export async function initNotifications(): Promise<boolean> {
  try {
    const saved = await AsyncStorage.getItem(NOTIF_ENABLED_KEY);
    notificationsEnabled = saved !== 'false';
    await ensureAndroidChannel();
  } catch {
    // ignore
  }
  return notificationsEnabled;
}

export function areNotificationsEnabled(): boolean {
  return notificationsEnabled;
}

export async function setNotificationsEnabled(enabled: boolean): Promise<boolean> {
  if (enabled) {
    const granted = await requestMobileNotificationPermission();
    notificationsEnabled = granted;
  } else {
    notificationsEnabled = false;
  }
  try {
    await AsyncStorage.setItem(NOTIF_ENABLED_KEY, String(notificationsEnabled));
  } catch {
    // ignore
  }
  return notificationsEnabled;
}

export async function requestMobileNotificationPermission(): Promise<boolean> {
  try {
    const settings = await notifee.requestPermission();
    await ensureAndroidChannel();
    return (
      settings.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
      settings.authorizationStatus === AuthorizationStatus.PROVISIONAL
    );
  } catch {
    return false;
  }
}

export function registerNotificationTapHandler(): () => void {
  const handleData = (data?: Record<string, string | object | number>) => {
    if (!data) return;
    const channelId = typeof data.channelId === 'string' ? data.channelId : null;
    const channelTitle = typeof data.channelTitle === 'string' ? data.channelTitle : 'Chat';
    if (channelId) {
      navigateToChat(channelId, channelTitle);
    }
  };

  void notifee.getInitialNotification().then((initial) => {
    if (initial?.notification?.data) {
      handleData(initial.notification.data);
    }
  });

  return notifee.onForegroundEvent(({ type, detail }) => {
    if (type === EventType.PRESS && detail.notification?.data) {
      handleData(detail.notification.data);
    }
  });
}

export async function showLocalNotification(payload: LocalNotificationPayload): Promise<void> {
  if (!notificationsEnabled) return;
  try {
    await ensureAndroidChannel();
    const data: Record<string, string> = {};
    if (payload.channelId) data.channelId = payload.channelId;
    if (payload.channelTitle) data.channelTitle = payload.channelTitle;

    await notifee.displayNotification({
      title: payload.title,
      subtitle: payload.subtitle,
      body: payload.body,
      data,
      ios: {
        sound: 'default',
        threadId: payload.channelId || 'open-connect-general',
        foregroundPresentationOptions: {
          banner: true,
          list: true,
          sound: true,
          badge: true,
        },
      },
      android: {
        channelId: CHANNEL_ID,
        groupId: payload.channelId || 'open-connect-general',
        pressAction: { id: 'default' },
      },
    });
  } catch {
    // ignore if notification permission not granted
  }
}

export async function clearChannelNotifications(channelId: string): Promise<void> {
  try {
    const displayed = await notifee.getDisplayedNotifications();
    const matchingIds = displayed
      .filter((n) => n.notification?.data?.channelId === channelId && n.id)
      .map((n) => n.id!);
    if (matchingIds.length > 0) {
      await notifee.cancelDisplayedNotifications(matchingIds);
    }
  } catch {
    // ignore
  }
}

export async function syncAppBadgeCount(count: number): Promise<void> {
  try {
    await notifee.setBadgeCount(Math.max(0, count));
  } catch {
    // ignore
  }
}
