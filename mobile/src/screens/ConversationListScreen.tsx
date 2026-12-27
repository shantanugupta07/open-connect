import { useHeaderHeight } from '@react-navigation/elements';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Phone, Plus, Search } from 'lucide-react-native';
import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ChannelSummary } from '../api/types';
import { Avatar } from '../components/Avatar';
import type { RootStackParamList } from '../navigation/types';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { useThemeStore } from '../store/useThemeStore';
import { hapticLight, hapticSelection } from '../utils/haptics';

function channelTitle(ch: ChannelSummary): string {
  if (ch.type === 'DM') {
    return ch.dmPeer?.displayName || ch.dmPeer?.username || 'Direct Message';
  }
  return ch.name || 'Unnamed Channel';
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

interface ConversationListScreenProps {
  mode: 'chats' | 'channels';
}

export function ConversationListScreen({ mode }: ConversationListScreenProps) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const headerHeight = useHeaderHeight();
  const colors = useThemeStore((s) => s.colors);
  const channels = useChatStore((s) => s.channels);
  const wsStatus = useChatStore((s) => s.wsStatus);
  const refreshChannels = useChatStore((s) => s.refreshChannels);
  const activeRoomsByChannel = useGroupCallStore((s) => s.activeRoomsByChannel);

  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable
          hitSlop={10}
          style={styles.headerActionBtn}
          onPress={() => {
            hapticLight();
            navigation.navigate('NewConversation', {
              initialTab: mode === 'chats' ? 'dm' : 'channel',
            });
          }}
        >
          <Plus size={22} color={colors.accent} strokeWidth={2.4} />
        </Pressable>
      ),
    });
  }, [navigation, mode, colors.accent]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return channels
      .filter((c) => {
        if (c.archived) return false;
        const isChat = c.type === 'DM' || c.type === 'GROUP';
        if (mode === 'chats' && !isChat) return false;
        if (mode === 'channels' && isChat) return false;
        if (!q) return true;
        return (
          channelTitle(c).toLowerCase().includes(q) ||
          (c.dmPeer?.username.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [channels, mode, query]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshChannels();
    } finally {
      setRefreshing(false);
    }
  };

  const statusColor =
    wsStatus === 'connected' ? '#22C55E' : wsStatus === 'connecting' ? '#F59E0B' : '#EF4444';

  const topOffset = Platform.OS === 'ios' ? headerHeight : 0;

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.listContent, { paddingTop: topOffset + 8 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
            progressViewOffset={topOffset}
          />
        }
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={[styles.searchBar, { backgroundColor: colors.inputBg }]}>
              <Search size={16} color={colors.textMuted} />
              <TextInput
                style={[styles.searchInput, { color: colors.text }]}
                value={query}
                onChangeText={setQuery}
                placeholder={mode === 'chats' ? 'Search chats…' : 'Search channels…'}
                placeholderTextColor={colors.textMuted}
                clearButtonMode="while-editing"
                autoCorrect={false}
              />
            </View>
            {wsStatus !== 'connected' ? (
              <View style={[styles.statusPill, { backgroundColor: colors.inputBg }]}>
                <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                <Text style={[styles.statusText, { color: colors.textSecondary }]}>
                  {wsStatus === 'connecting' ? 'Connecting to server…' : 'Offline — reconnecting'}
                </Text>
              </View>
            ) : null}
          </View>
        }
        ItemSeparatorComponent={() => (
          <View style={[styles.separator, { backgroundColor: colors.border }]} />
        )}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>
              {mode === 'chats' ? 'No Direct Messages yet' : 'No Channels yet'}
            </Text>
            <Text style={[styles.emptySub, { color: colors.textMuted }]}>
              Tap the + button in the top right to start one.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isDm = item.type === 'DM';
          const title = channelTitle(item);
          const activeRoom = activeRoomsByChannel[item.id];

          return (
            <Pressable
              style={({ pressed }) => [
                styles.row,
                pressed && { backgroundColor: colors.pressed },
              ]}
              onPress={() => {
                hapticSelection();
                navigation.navigate('Chat', {
                  channelId: item.id,
                  title: isDm ? title : `# ${title}`,
                });
              }}
            >
              <Avatar
                name={title}
                size={46}
                online={isDm ? Boolean(item.dmPeer?.online) : undefined}
                isChannel={!isDm}
              />
              <View style={styles.rowBody}>
                <View style={styles.rowTop}>
                  <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={[styles.rowTime, { color: colors.textMuted }]}>
                    {formatShortDate(item.updatedAt)}
                  </Text>
                </View>
                <View style={styles.rowBottom}>
                  <Text
                    style={[styles.rowSubtitle, { color: colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {isDm
                      ? `@${item.dmPeer?.username ?? ''}`
                      : item.description || `${item.type.toLowerCase()} channel`}
                  </Text>
                  <View style={styles.rowRightBadges}>
                    {activeRoom ? (
                      <View style={styles.liveCallBadge}>
                        <Phone size={11} color="#FFFFFF" />
                        <Text style={styles.liveCallText}>{activeRoom.participantCount}</Text>
                      </View>
                    ) : null}
                    {item.unreadCount > 0 ? (
                      <View style={[styles.unreadBadge, { backgroundColor: colors.accentSoft }]}>
                        <Text style={styles.unreadText}>
                          {item.unreadCount > 99 ? '99+' : item.unreadCount}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

export function ChatsTabScreen() {
  return <ConversationListScreen mode="chats" />;
}

export function ChannelsTabScreen() {
  return <ConversationListScreen mode="channels" />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingBottom: Platform.OS === 'ios' ? 110 : 88,
  },
  headerBlock: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 10 : 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    padding: 0,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 12, fontWeight: '500' },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 74,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 11,
    gap: 12,
  },
  rowBody: { flex: 1, gap: 3 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowTitle: { flex: 1, fontSize: 16, fontWeight: '600' },
  rowTime: { fontSize: 12 },
  rowBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowSubtitle: { flex: 1, fontSize: 13 },
  rowRightBadges: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveCallBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#16A34A',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 99,
  },
  liveCallText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  unreadBadge: {
    minWidth: 21,
    height: 21,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  unreadText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  emptyBox: { alignItems: 'center', paddingTop: 80, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 16, fontWeight: '600' },
  emptySub: { fontSize: 13, marginTop: 6, textAlign: 'center' },
});
