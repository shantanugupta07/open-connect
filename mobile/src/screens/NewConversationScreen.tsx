import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Search } from 'lucide-react-native';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api } from '../api/client';
import type { ChannelType, UserSummary } from '../api/types';
import { Avatar } from '../components/Avatar';
import type { RootStackParamList } from '../navigation/types';
import { useChatStore } from '../store/useChatStore';
import { useThemeStore } from '../store/useThemeStore';
import { hapticLight, hapticSuccess } from '../utils/haptics';

export function NewConversationScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'NewConversation'>>();
  const user = useChatStore((s) => s.user);
  const startDm = useChatStore((s) => s.startDm);
  const createChannel = useChatStore((s) => s.createChannel);
  const colors = useThemeStore((s) => s.colors);

  const [tab, setTab] = useState<'dm' | 'channel'>(route.params?.initialTab ?? 'dm');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

  const [channelName, setChannelName] = useState('');
  const [channelDesc, setChannelDesc] = useState('');
  const [channelType, setChannelType] = useState<ChannelType>('PUBLIC');
  const [creating, setCreating] = useState(false);

  const handleSearch = async (text: string) => {
    setQuery(text);
    if (!text.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const list = await api.searchUsers(text.trim());
      setResults(list.filter((u) => u.id !== user?.id));
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleOpenDm = async (target: UserSummary) => {
    hapticLight();
    const dm = await startDm(target.id);
    navigation.replace('Chat', {
      channelId: dm.id,
      title: target.displayName || target.username,
    });
  };

  const handleCreateChannel = async () => {
    if (!channelName.trim() || creating) return;
    setCreating(true);
    try {
      const created = await createChannel(
        channelName.trim(),
        channelType,
        channelDesc.trim() || undefined
      );
      hapticSuccess();
      navigation.replace('Chat', {
        channelId: created.id,
        title: `# ${created.name || channelName.trim()}`,
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <View style={[styles.segmented, { backgroundColor: colors.inputBg }]}>
        <Pressable
          style={[styles.segBtn, tab === 'dm' && styles.segBtnActive]}
          onPress={() => {
            hapticLight();
            setTab('dm');
          }}
        >
          <Text style={[styles.segText, tab === 'dm' && styles.segTextActive]}>Direct Message</Text>
        </Pressable>
        <Pressable
          style={[styles.segBtn, tab === 'channel' && styles.segBtnActive]}
          onPress={() => {
            hapticLight();
            setTab('channel');
          }}
        >
          <Text style={[styles.segText, tab === 'channel' && styles.segTextActive]}>
            New Channel
          </Text>
        </Pressable>
      </View>

      {tab === 'dm' ? (
        <View style={styles.section}>
          <View style={styles.searchBox}>
            <Search size={16} color="#71717A" />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={(t) => void handleSearch(t)}
              placeholder="Search teammates by name or username…"
              placeholderTextColor="#71717A"
              autoCapitalize="none"
              autoFocus
            />
            {searching ? <ActivityIndicator size="small" color="#818CF8" /> : null}
          </View>
          <FlatList
            data={results}
            keyExtractor={(u) => u.id}
            ItemSeparatorComponent={() => <View style={styles.sep} />}
            ListEmptyComponent={
              query.trim().length > 0 && !searching ? (
                <Text style={styles.emptyHint}>No matching users found.</Text>
              ) : (
                <Text style={styles.emptyHint}>Type a username to start a direct chat.</Text>
              )
            }
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.userRow, pressed && styles.rowPressed]}
                onPress={() => void handleOpenDm(item)}
              >
                <Avatar name={item.displayName || item.username} size={40} online={item.online} />
                <View>
                  <Text style={styles.userName}>{item.displayName}</Text>
                  <Text style={styles.userHandle}>@{item.username}</Text>
                </View>
              </Pressable>
            )}
          />
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.label}>Channel Name</Text>
          <TextInput
            style={styles.input}
            value={channelName}
            onChangeText={setChannelName}
            placeholder="e.g. engineering"
            placeholderTextColor="#71717A"
            autoCapitalize="none"
          />
          <Text style={styles.label}>Description (optional)</Text>
          <TextInput
            style={styles.input}
            value={channelDesc}
            onChangeText={setChannelDesc}
            placeholder="What is this channel about?"
            placeholderTextColor="#71717A"
          />
          <Text style={styles.label}>Visibility</Text>
          <View style={styles.segmented}>
            <Pressable
              style={[styles.segBtn, channelType === 'PUBLIC' && styles.segBtnActive]}
              onPress={() => setChannelType('PUBLIC')}
            >
              <Text style={[styles.segText, channelType === 'PUBLIC' && styles.segTextActive]}>
                Public
              </Text>
            </Pressable>
            <Pressable
              style={[styles.segBtn, channelType === 'PRIVATE' && styles.segBtnActive]}
              onPress={() => setChannelType('PRIVATE')}
            >
              <Text style={[styles.segText, channelType === 'PRIVATE' && styles.segTextActive]}>
                Private
              </Text>
            </Pressable>
          </View>
          <Pressable
            style={[styles.primaryBtn, (!channelName.trim() || creating) && styles.btnDisabled]}
            disabled={!channelName.trim() || creating}
            onPress={() => void handleCreateChannel()}
          >
            {creating ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryBtnText}>Create Channel</Text>
            )}
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#12131A', padding: 16 },
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#1C1E28',
    borderRadius: 10,
    padding: 3,
    marginBottom: 16,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  segBtnActive: { backgroundColor: '#6366F1' },
  segText: { color: '#A1A1AA', fontSize: 13, fontWeight: '600' },
  segTextActive: { color: '#FFFFFF' },
  section: { flex: 1 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#1C1E28',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  searchInput: { flex: 1, color: '#F4F4F5', fontSize: 15, padding: 0 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.08)', marginLeft: 52 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  rowPressed: { opacity: 0.7 },
  userName: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  userHandle: { color: '#8E8E93', fontSize: 12, marginTop: 1 },
  emptyHint: { color: '#71717A', fontSize: 13, textAlign: 'center', marginTop: 28 },
  label: { color: '#A1A1AA', fontSize: 12, fontWeight: '600', marginBottom: 6, marginTop: 10 },
  input: {
    backgroundColor: '#1C1E28',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#F4F4F5',
    fontSize: 15,
  },
  primaryBtn: {
    backgroundColor: '#6366F1',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 18,
  },
  btnDisabled: { opacity: 0.5 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
