import React, { useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../api/client';
import type { ChannelSummary, UserSummary } from '../api/types';
import { useChatStore } from '../store/useChatStore';

function channelTitle(ch: ChannelSummary): string {
  if (ch.type === 'DM') {
    return ch.dmPeer?.displayName || ch.dmPeer?.username || 'Direct Message';
  }
  return ch.name || 'Unnamed Channel';
}

export function ChannelListScreen() {
  const user = useChatStore((s) => s.user);
  const channels = useChatStore((s) => s.channels);
  const wsStatus = useChatStore((s) => s.wsStatus);
  const refreshChannels = useChatStore((s) => s.refreshChannels);
  const selectChannel = useChatStore((s) => s.selectChannel);
  const createChannel = useChatStore((s) => s.createChannel);
  const startDm = useChatStore((s) => s.startDm);
  const logout = useChatStore((s) => s.logout);

  const [refreshing, setRefreshing] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [tab, setTab] = useState<'dm' | 'channel'>('dm');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [newChannelName, setNewChannelName] = useState('');

  const visibleChannels = channels.filter((c) => !c.archived);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshChannels();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSearchUsers = async (q: string) => {
    setSearchQuery(q);
    if (!q.trim()) {
      setSearchResults([]);
      return;
    }
    try {
      const res = await api.searchUsers(q.trim());
      setSearchResults(res.filter((u) => u.id !== user?.id));
    } catch {
      setSearchResults([]);
    }
  };

  const handleCreateChannel = async () => {
    if (!newChannelName.trim()) return;
    await createChannel(newChannelName.trim(), 'PUBLIC');
    setNewChannelName('');
    setNewModalOpen(false);
  };

  const statusColor =
    wsStatus === 'connected' ? '#22C55E' : wsStatus === 'connecting' ? '#F59E0B' : '#EF4444';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Open-Connect</Text>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
            <Text style={styles.statusText}>
              {user?.displayName || user?.username} · {wsStatus}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <Pressable style={styles.iconBtn} onPress={() => setNewModalOpen(true)}>
            <Text style={styles.iconBtnText}>+</Text>
          </Pressable>
          <Pressable style={styles.logoutBtn} onPress={() => void logout()}>
            <Text style={styles.logoutText}>Logout</Text>
          </Pressable>
        </View>
      </View>

      <FlatList
        data={visibleChannels}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#818CF8" />
        }
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>No channels or DMs yet.</Text>
            <Text style={styles.emptySub}>Tap + above to start a conversation.</Text>
          </View>
        }
        renderItem={({ item }) => {
          const isDm = item.type === 'DM';
          const isOnline = isDm && Boolean(item.dmPeer?.online);
          return (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => void selectChannel(item.id)}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {isDm ? channelTitle(item).slice(0, 1).toUpperCase() : '#'}
                </Text>
                {isDm ? (
                  <View
                    style={[
                      styles.onlineDot,
                      { backgroundColor: isOnline ? '#22C55E' : '#52525B' },
                    ]}
                  />
                ) : null}
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {channelTitle(item)}
                </Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {item.type === 'DM' ? `@${item.dmPeer?.username ?? ''}` : item.type}
                </Text>
              </View>
              {item.unreadCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{item.unreadCount}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />

      <Modal visible={newModalOpen} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Conversation</Text>
              <Pressable onPress={() => setNewModalOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>

            <View style={styles.tabRow}>
              <Pressable
                style={[styles.tabBtn, tab === 'dm' && styles.tabBtnActive]}
                onPress={() => setTab('dm')}
              >
                <Text style={styles.tabText}>Direct Message</Text>
              </Pressable>
              <Pressable
                style={[styles.tabBtn, tab === 'channel' && styles.tabBtnActive]}
                onPress={() => setTab('channel')}
              >
                <Text style={styles.tabText}>Public Channel</Text>
              </Pressable>
            </View>

            {tab === 'dm' ? (
              <>
                <TextInput
                  style={styles.input}
                  value={searchQuery}
                  onChangeText={(t) => void handleSearchUsers(t)}
                  placeholder="Search users by name or username..."
                  placeholderTextColor="#71717A"
                  autoCapitalize="none"
                />
                <FlatList
                  data={searchResults}
                  keyExtractor={(u) => u.id}
                  style={styles.searchList}
                  renderItem={({ item: u }) => (
                    <Pressable
                      style={styles.userRow}
                      onPress={async () => {
                        setNewModalOpen(false);
                        setSearchQuery('');
                        setSearchResults([]);
                        await startDm(u.id);
                      }}
                    >
                      <Text style={styles.userName}>{u.displayName}</Text>
                      <Text style={styles.userHandle}>@{u.username}</Text>
                    </Pressable>
                  )}
                />
              </>
            ) : (
              <>
                <TextInput
                  style={styles.input}
                  value={newChannelName}
                  onChangeText={setNewChannelName}
                  placeholder="Channel name (e.g. general)"
                  placeholderTextColor="#71717A"
                  autoCapitalize="none"
                />
                <Pressable style={styles.createBtn} onPress={() => void handleCreateChannel()}>
                  <Text style={styles.createBtnText}>Create Channel</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#16171C' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#272934',
  },
  headerTitle: { color: '#F4F4F5', fontSize: 20, fontWeight: '800' },
  statusRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  statusDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  statusText: { color: '#A1A1AA', fontSize: 12 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#6366F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnText: { color: '#FFFFFF', fontSize: 20, fontWeight: '700', lineHeight: 22 },
  logoutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#272934',
  },
  logoutText: { color: '#D4D4D8', fontSize: 12, fontWeight: '600' },
  listContent: { paddingVertical: 8 },
  emptyBox: { alignItems: 'center', paddingTop: 64 },
  emptyText: { color: '#A1A1AA', fontSize: 15, fontWeight: '600' },
  emptySub: { color: '#71717A', fontSize: 13, marginTop: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowPressed: { backgroundColor: '#1E2028' },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#272934',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: { color: '#E4E4E7', fontSize: 17, fontWeight: '700' },
  onlineDot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#16171C',
  },
  rowBody: { flex: 1 },
  rowTitle: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  rowMeta: { color: '#71717A', fontSize: 12, marginTop: 2 },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#6366F1',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#1E2028',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    minHeight: 340,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: { color: '#F4F4F5', fontSize: 17, fontWeight: '700' },
  closeText: { color: '#818CF8', fontSize: 14, fontWeight: '600' },
  tabRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#14151A',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#6366F1' },
  tabText: { color: '#F4F4F5', fontSize: 13, fontWeight: '600' },
  input: {
    backgroundColor: '#14151A',
    borderWidth: 1,
    borderColor: '#2E313D',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#F4F4F5',
    fontSize: 15,
  },
  searchList: { maxHeight: 200, marginTop: 10 },
  userRow: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#272934',
  },
  userName: { color: '#F4F4F5', fontSize: 14, fontWeight: '600' },
  userHandle: { color: '#71717A', fontSize: 12 },
  createBtn: {
    backgroundColor: '#6366F1',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 14,
  },
  createBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
