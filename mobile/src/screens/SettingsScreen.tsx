import { isLiquidGlassSupported } from '@callstack/liquid-glass';
import { useHeaderHeight } from '@react-navigation/elements';
import { Bell, LogOut, Moon, Server, Sparkles, Sun, Wifi } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { getSavedServerUrl, setSavedServerUrl } from '../api/client';
import { Avatar } from '../components/Avatar';
import { useChatStore } from '../store/useChatStore';
import { useThemeStore } from '../store/useThemeStore';
import { hapticLight, hapticMedium, hapticSuccess } from '../utils/haptics';
import {
  areNotificationsEnabled,
  initNotifications,
  setNotificationsEnabled,
  showLocalNotification,
} from '../utils/notifications';

export function SettingsScreen() {
  const headerHeight = useHeaderHeight();
  const user = useChatStore((s) => s.user);
  const wsStatus = useChatStore((s) => s.wsStatus);
  const logout = useChatStore((s) => s.logout);
  const mode = useThemeStore((s) => s.mode);
  const colors = useThemeStore((s) => s.colors);
  const setMode = useThemeStore((s) => s.setMode);

  const [serverUrl, setServerUrl] = useState(getSavedServerUrl());
  const [savedNotice, setSavedNotice] = useState(false);
  const [notifOn, setNotifOn] = useState(areNotificationsEnabled());

  useEffect(() => {
    void initNotifications().then(setNotifOn);
  }, []);

  const handleSaveServer = async () => {
    await setSavedServerUrl(serverUrl);
    hapticSuccess();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleToggleNotifications = async (next: boolean) => {
    hapticLight();
    const granted = await setNotificationsEnabled(next);
    setNotifOn(granted);
    if (next && !granted) {
      Alert.alert(
        'Notifications Disabled',
        'Please enable notifications for Open-Connect in your iPhone Settings → Notifications.'
      );
    }
  };

  const confirmLogout = () => {
    hapticMedium();
    Alert.alert('Sign Out', 'Are you sure you want to sign out of Open-Connect?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: () => void logout() },
    ]);
  };

  const topOffset = Platform.OS === 'ios' ? headerHeight : 0;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.bg }]}
      contentContainerStyle={[styles.content, { paddingTop: topOffset + 12 }]}
    >
      <View style={[styles.profileCard, { backgroundColor: colors.card }]}>
        <Avatar name={user?.displayName || user?.username || 'U'} size={58} online />
        <View style={styles.profileInfo}>
          <Text style={[styles.displayName, { color: colors.text }]}>{user?.displayName}</Text>
          <Text style={[styles.handle, { color: colors.accent }]}>@{user?.username}</Text>
          <Text style={[styles.email, { color: colors.textSecondary }]}>{user?.email}</Text>
        </View>
      </View>

      <Text style={[styles.sectionHeader, { color: colors.textMuted }]}>APPEARANCE</Text>
      <View style={[styles.group, { backgroundColor: colors.card }]}>
        <View style={styles.themeRow}>
          <Pressable
            style={[
              styles.themeOption,
              { backgroundColor: colors.inputBg },
              mode === 'dark' && { backgroundColor: colors.accentSoft },
            ]}
            onPress={() => {
              hapticLight();
              void setMode('dark');
            }}
          >
            <Moon size={16} color={mode === 'dark' ? '#FFFFFF' : colors.textSecondary} />
            <Text
              style={[
                styles.themeLabel,
                { color: mode === 'dark' ? '#FFFFFF' : colors.textSecondary },
              ]}
            >
              Dark
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.themeOption,
              { backgroundColor: colors.inputBg },
              mode === 'light' && { backgroundColor: colors.accentSoft },
            ]}
            onPress={() => {
              hapticLight();
              void setMode('light');
            }}
          >
            <Sun size={16} color={mode === 'light' ? '#FFFFFF' : colors.textSecondary} />
            <Text
              style={[
                styles.themeLabel,
                { color: mode === 'light' ? '#FFFFFF' : colors.textSecondary },
              ]}
            >
              Light
            </Text>
          </Pressable>
        </View>
      </View>

      <Text style={[styles.sectionHeader, { color: colors.textMuted }]}>NOTIFICATIONS</Text>
      <View style={[styles.group, { backgroundColor: colors.card }]}>
        <View style={styles.row}>
          <Bell size={18} color={colors.accent} />
          <Text style={[styles.rowLabel, { color: colors.text }]}>Message & Call Alerts</Text>
          <Switch
            value={notifOn}
            onValueChange={(val) => void handleToggleNotifications(val)}
            trackColor={{ false: '#3F3F46', true: colors.accentSoft }}
          />
        </View>
        {notifOn ? (
          <>
            <View style={[styles.sep, { backgroundColor: colors.border }]} />
            <Pressable
              style={styles.row}
              onPress={() => {
                hapticLight();
                void showLocalNotification({
                  title: 'Open-Connect',
                  subtitle: 'Test Alert',
                  body: 'Notifications are enabled and working!',
                });
              }}
            >
              <Text style={[styles.testNotifText, { color: colors.accent }]}>
                Send Test Notification
              </Text>
            </Pressable>
          </>
        ) : null}
      </View>

      <Text style={[styles.sectionHeader, { color: colors.textMuted }]}>SERVER CONNECTION</Text>
      <View style={[styles.group, { backgroundColor: colors.card }]}>
        <View style={styles.row}>
          <Wifi size={18} color={wsStatus === 'connected' ? colors.success : '#F59E0B'} />
          <Text style={[styles.rowLabel, { color: colors.text }]}>Realtime Status</Text>
          <Text style={[styles.rowValue, { color: colors.textSecondary }]}>{wsStatus}</Text>
        </View>
        <View style={[styles.sep, { backgroundColor: colors.border }]} />
        <View style={styles.inputRow}>
          <View style={styles.inputHeader}>
            <Server size={18} color={colors.accent} />
            <Text style={[styles.rowLabel, { color: colors.text }]}>Backend URL</Text>
          </View>
          <TextInput
            style={[styles.urlInput, { backgroundColor: colors.inputBg, color: colors.text }]}
            value={serverUrl}
            onChangeText={setServerUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="http://192.168.x.x:8120"
            placeholderTextColor={colors.textMuted}
          />
          <Pressable
            style={[styles.saveBtn, { backgroundColor: colors.accentSoft }]}
            onPress={() => void handleSaveServer()}
          >
            <Text style={styles.saveBtnText}>
              {savedNotice ? 'Saved ✓' : 'Update Server URL'}
            </Text>
          </Pressable>
        </View>
      </View>

      <Text style={[styles.sectionHeader, { color: colors.textMuted }]}>PLATFORM</Text>
      <View style={[styles.group, { backgroundColor: colors.card }]}>
        <View style={styles.row}>
          <Sparkles size={18} color="#A78BFA" />
          <Text style={[styles.rowLabel, { color: colors.text }]}>Liquid Glass UI</Text>
          <Text style={[styles.rowValue, { color: colors.textSecondary }]}>
            {isLiquidGlassSupported ? 'Active (Native iOS)' : `${Platform.OS} Translucent`}
          </Text>
        </View>
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.logoutCard,
          { backgroundColor: colors.card },
          pressed && styles.pressed,
        ]}
        onPress={confirmLogout}
      >
        <LogOut size={18} color={colors.danger} />
        <Text style={[styles.logoutText, { color: colors.danger }]}>Sign Out</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 110 },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 16,
    padding: 16,
    marginBottom: 22,
  },
  profileInfo: { flex: 1, gap: 2 },
  displayName: { fontSize: 18, fontWeight: '700' },
  handle: { fontSize: 13, fontWeight: '600' },
  email: { fontSize: 12 },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    marginBottom: 8,
    marginLeft: 12,
  },
  group: {
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 22,
  },
  themeRow: {
    flexDirection: 'row',
    gap: 10,
    padding: 10,
  },
  themeOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: 10,
  },
  themeLabel: { fontSize: 14, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  rowLabel: { flex: 1, fontSize: 15, fontWeight: '500' },
  rowValue: { fontSize: 14 },
  testNotifText: { fontSize: 14, fontWeight: '600' },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 44 },
  inputRow: { padding: 14, gap: 10 },
  inputHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  urlInput: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  saveBtn: {
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  saveBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  logoutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 14,
  },
  pressed: { opacity: 0.7 },
  logoutText: { fontSize: 15, fontWeight: '700' },
});
