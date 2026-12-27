import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Hash, MessageCircle, Settings } from 'lucide-react-native';
import React, { useEffect, useMemo } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CallOverlay } from './src/components/CallOverlay';
import { GlassSurface } from './src/components/GlassSurface';
import { GroupCallOverlay } from './src/components/GroupCallOverlay';
import { P2pTransferOverlay } from './src/components/P2pTransferOverlay';
import { navigationRef } from './src/navigation/navigationRef';
import type { MainTabParamList, RootStackParamList } from './src/navigation/types';
import { AuthScreen } from './src/screens/AuthScreen';
import { ChatScreen } from './src/screens/ChatScreen';
import { ChannelsTabScreen, ChatsTabScreen } from './src/screens/ConversationListScreen';
import { NewConversationScreen } from './src/screens/NewConversationScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { useChatStore } from './src/store/useChatStore';
import { useGroupCallStore } from './src/store/useGroupCallStore';
import { useThemeStore } from './src/store/useThemeStore';
import {
  initNotifications,
  registerNotificationTapHandler,
  requestMobileNotificationPermission,
  syncAppBadgeCount,
} from './src/utils/notifications';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

function MainTabs() {
  const colors = useThemeStore((s) => s.colors);
  const channels = useChatStore((s) => s.channels);
  const unreadChats = channels
    .filter((c) => !c.archived && (c.type === 'DM' || c.type === 'GROUP'))
    .reduce((sum, c) => sum + c.unreadCount, 0);
  const unreadChannels = channels
    .filter((c) => !c.archived && c.type !== 'DM' && c.type !== 'GROUP')
    .reduce((sum, c) => sum + c.unreadCount, 0);

  useEffect(() => {
    void syncAppBadgeCount(unreadChats + unreadChannels);
  }, [unreadChats, unreadChannels]);

  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: Platform.OS === 'ios' ? 'transparent' : colors.card },
        headerTransparent: Platform.OS === 'ios',
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700', color: colors.text },
        headerBackground:
          Platform.OS === 'ios'
            ? () => <GlassSurface style={StyleSheet.absoluteFill} effect="regular" />
            : undefined,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle:
          Platform.OS === 'ios'
            ? {
                position: 'absolute',
                borderTopWidth: 0,
                backgroundColor: 'transparent',
                elevation: 0,
              }
            : {
                backgroundColor: colors.card,
                borderTopColor: colors.border,
              },
        tabBarBackground:
          Platform.OS === 'ios'
            ? () => <GlassSurface style={StyleSheet.absoluteFill} effect="regular" />
            : undefined,
      }}
    >
      <Tab.Screen
        name="Chats"
        component={ChatsTabScreen}
        options={{
          title: 'Chats',
          tabBarBadge: unreadChats > 0 ? unreadChats : undefined,
          tabBarIcon: ({ color, size }) => <MessageCircle size={size} color={color} />,
        }}
      />
      <Tab.Screen
        name="Channels"
        component={ChannelsTabScreen}
        options={{
          title: 'Channels',
          tabBarBadge: unreadChannels > 0 ? unreadChannels : undefined,
          tabBarIcon: ({ color, size }) => <Hash size={size} color={color} />,
        }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }) => <Settings size={size} color={color} />,
        }}
      />
    </Tab.Navigator>
  );
}

function RootNavigator() {
  const mode = useThemeStore((s) => s.mode);
  const colors = useThemeStore((s) => s.colors);
  const loadTheme = useThemeStore((s) => s.loadTheme);
  const user = useChatStore((s) => s.user);
  const isBootstrapping = useChatStore((s) => s.isBootstrapping);
  const initSession = useChatStore((s) => s.initSession);
  const refreshChannels = useChatStore((s) => s.refreshChannels);

  useEffect(() => {
    void loadTheme();
    void initNotifications();
    void initSession();
    return registerNotificationTapHandler();
  }, [loadTheme, initSession]);

  useEffect(() => {
    if (user) {
      void requestMobileNotificationPermission();
    }
  }, [user]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && useChatStore.getState().user) {
        void refreshChannels();
        void useGroupCallStore.getState().loadActiveCalls();
      }
    });
    return () => sub.remove();
  }, [refreshChannels]);

  const navTheme = useMemo(() => {
    const base = mode === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.bg,
        card: colors.card,
        text: colors.text,
        border: colors.border,
        notification: colors.accentSoft,
      },
    };
  }, [mode, colors]);

  if (isBootstrapping) {
    return (
      <View style={[styles.splash, { backgroundColor: colors.bg }]}>
        <ActivityIndicator size="large" color={colors.accentSoft} />
        <Text style={[styles.splashText, { color: colors.textSecondary }]}>
          Loading Open-Connect…
        </Text>
      </View>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return (
    <>
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <Stack.Navigator
          screenOptions={{
            gestureEnabled: true,
            fullScreenGestureEnabled: true,
            headerTintColor: colors.accent,
            headerTitleStyle: { color: colors.text, fontWeight: '700' },
            headerTransparent: Platform.OS === 'ios',
            headerBlurEffect:
              Platform.OS === 'ios'
                ? mode === 'dark'
                  ? 'systemUltraThinMaterialDark'
                  : 'systemUltraThinMaterialLight'
                : undefined,
            headerStyle: { backgroundColor: Platform.OS === 'ios' ? 'transparent' : colors.card },
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="MainTabs" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen
            name="Chat"
            component={ChatScreen}
            options={({ route }) => ({
              title: route.params.title,
              headerBackButtonDisplayMode: 'minimal',
            })}
          />
          <Stack.Screen
            name="NewConversation"
            component={NewConversationScreen}
            options={{
              title: 'New Conversation',
              presentation: 'formSheet',
              sheetGrabberVisible: true,
              headerTransparent: false,
              headerStyle: { backgroundColor: colors.card },
            }}
          />
        </Stack.Navigator>
      </NavigationContainer>
      <CallOverlay />
      <GroupCallOverlay />
      <P2pTransferOverlay />
    </>
  );
}

export default function App() {
  const mode = useThemeStore((s) => s.mode);
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
        <RootNavigator />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  splashText: { fontSize: 14 },
});
