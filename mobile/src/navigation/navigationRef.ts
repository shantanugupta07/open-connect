import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './types';

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

export function navigateToChat(channelId: string, title: string) {
  if (navigationRef.isReady()) {
    navigationRef.navigate('Chat', { channelId, title });
  }
}
