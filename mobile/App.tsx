import React, { useEffect } from 'react';
import { ActivityIndicator, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CallOverlay } from './src/components/CallOverlay';
import { GroupCallOverlay } from './src/components/GroupCallOverlay';
import { P2pTransferOverlay } from './src/components/P2pTransferOverlay';
import { AuthScreen } from './src/screens/AuthScreen';
import { ChannelListScreen } from './src/screens/ChannelListScreen';
import { ChatScreen } from './src/screens/ChatScreen';
import { useChatStore } from './src/store/useChatStore';

function RootNavigator() {
  const user = useChatStore((s) => s.user);
  const isBootstrapping = useChatStore((s) => s.isBootstrapping);
  const activeChannelId = useChatStore((s) => s.activeChannelId);
  const initSession = useChatStore((s) => s.initSession);

  useEffect(() => {
    void initSession();
  }, [initSession]);

  if (isBootstrapping) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color="#6366F1" />
        <Text style={styles.splashText}>Loading Open-Connect…</Text>
      </View>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return (
    <>
      {activeChannelId ? <ChatScreen /> : <ChannelListScreen />}
      <CallOverlay />
      <GroupCallOverlay />
      <P2pTransferOverlay />
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <RootNavigator />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: '#16171C',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  splashText: { color: '#A1A1AA', fontSize: 14 },
});
