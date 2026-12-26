import React, { useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Message } from '../api/types';
import { useCallStore } from '../store/useCallStore';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { useP2pStore } from '../store/useP2pStore';

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatScreen() {
  const user = useChatStore((s) => s.user);
  const channels = useChatStore((s) => s.channels);
  const activeChannelId = useChatStore((s) => s.activeChannelId);
  const messagesByChannel = useChatStore((s) => s.messagesByChannel);
  const membersByChannel = useChatStore((s) => s.membersByChannel);
  const typingByChannel = useChatStore((s) => s.typingByChannel);
  const selectChannel = useChatStore((s) => s.selectChannel);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const sendTyping = useChatStore((s) => s.sendTyping);
  const startCall = useCallStore((s) => s.startCall);
  const joinRoom = useGroupCallStore((s) => s.joinRoom);
  const activeRoomsByChannel = useGroupCallStore((s) => s.activeRoomsByChannel);
  const pickAndSendFile = useP2pStore((s) => s.pickAndSendFile);

  const [draft, setDraft] = useState('');
  const listRef = useRef<FlatList<Message>>(null);

  const channel = channels.find((c) => c.id === activeChannelId) ?? null;
  const messages = activeChannelId ? messagesByChannel[activeChannelId] ?? [] : [];
  const members = activeChannelId ? membersByChannel[activeChannelId] ?? [] : [];

  const memberNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of members) {
      map[m.userId] = m.displayName || m.username;
    }
    if (user) {
      map[user.id] = user.displayName || user.username;
    }
    return map;
  }, [members, user]);

  const title =
    channel?.type === 'DM'
      ? channel.dmPeer?.displayName || channel.dmPeer?.username || 'Direct Message'
      : `# ${channel?.name || 'Channel'}`;

  const typingUsers = useMemo(() => {
    if (!activeChannelId) return [];
    const map = typingByChannel[activeChannelId] ?? {};
    const now = Date.now();
    return Object.entries(map)
      .filter(([, exp]) => exp > now)
      .map(([uid]) => memberNameMap[uid] || 'Someone');
  }, [activeChannelId, typingByChannel, memberNameMap]);

  const handleSend = () => {
    if (!draft.trim()) return;
    sendMessage(draft);
    setDraft('');
  };

  const activeRoom = activeChannelId ? activeRoomsByChannel[activeChannelId] : undefined;

  const handleCallPress = (mediaType: 'AUDIO' | 'VIDEO') => {
    if (!channel) return;
    if (channel.type === 'DM' && channel.dmPeer) {
      void startCall(
        channel.id,
        {
          id: channel.dmPeer.id,
          username: channel.dmPeer.username,
          displayName: channel.dmPeer.displayName,
        },
        mediaType
      );
    } else {
      void joinRoom(channel.id, channel.name || 'Channel', mediaType);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={() => void selectChannel(null)}>
          <Text style={styles.backText}>← Back</Text>
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {title}
        </Text>
        <View style={styles.callActions}>
          {channel?.type === 'DM' && channel.dmPeer ? (
            <Pressable
              style={styles.callBtn}
              onPress={() =>
                void pickAndSendFile(channel.id, {
                  id: channel.dmPeer!.id,
                  username: channel.dmPeer!.username,
                  displayName: channel.dmPeer!.displayName,
                })
              }
            >
              <Text style={styles.callBtnText}>📎</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.callBtn} onPress={() => handleCallPress('AUDIO')}>
            <Text style={styles.callBtnText}>
              {activeRoom ? `📞 ${activeRoom.participantCount}` : '📞'}
            </Text>
          </Pressable>
          <Pressable style={styles.callBtn} onPress={() => handleCallPress('VIDEO')}>
            <Text style={styles.callBtnText}>📹</Text>
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.listContent}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>No messages yet. Say hello!</Text>
            </View>
          }
          renderItem={({ item }) => {
            const isMine = item.senderId === user?.id;
            const sender = memberNameMap[item.senderId] || 'User';
            return (
              <View style={[styles.msgRow, isMine ? styles.msgMine : styles.msgTheirs]}>
                <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs]}>
                  {!isMine ? <Text style={styles.senderName}>{sender}</Text> : null}
                  {item.body ? <Text style={styles.msgBody}>{item.body}</Text> : null}
                  {item.attachments?.length > 0 ? (
                    <Text style={styles.attachmentNote}>
                      📎 {item.attachments.map((a) => a.filename).join(', ')}
                    </Text>
                  ) : null}
                  <Text style={styles.msgTime}>
                    {formatTime(item.createdAt)}
                    {item.pending ? ' · sending…' : item.editedAt ? ' · edited' : ''}
                  </Text>
                </View>
              </View>
            );
          }}
        />

        {typingUsers.length > 0 ? (
          <Text style={styles.typingText}>{typingUsers.join(', ')} typing…</Text>
        ) : null}

        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={(text) => {
              setDraft(text);
              sendTyping();
            }}
            placeholder={`Message ${title}`}
            placeholderTextColor="#71717A"
            multiline
          />
          <Pressable
            style={[styles.sendBtn, !draft.trim() && styles.sendBtnDisabled]}
            onPress={handleSend}
            disabled={!draft.trim()}
          >
            <Text style={styles.sendText}>Send</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#16171C' },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#272934',
  },
  backBtn: { paddingVertical: 4, paddingRight: 10 },
  backText: { color: '#818CF8', fontSize: 15, fontWeight: '600' },
  headerTitle: { flex: 1, textAlign: 'center', color: '#F4F4F5', fontSize: 16, fontWeight: '700' },
  callActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  callBtn: {
    backgroundColor: '#272934',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  callBtnText: { color: '#F4F4F5', fontSize: 13, fontWeight: '700' },
  listContent: { padding: 14, gap: 8 },
  emptyBox: { alignItems: 'center', paddingTop: 48 },
  emptyText: { color: '#71717A', fontSize: 14 },
  msgRow: { flexDirection: 'row' },
  msgMine: { justifyContent: 'flex-end' },
  msgTheirs: { justifyContent: 'flex-start' },
  bubble: {
    maxWidth: '82%',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  bubbleMine: { backgroundColor: '#4F46E5' },
  bubbleTheirs: { backgroundColor: '#232631' },
  senderName: { color: '#A5B4FC', fontSize: 11, fontWeight: '700', marginBottom: 2 },
  msgBody: { color: '#F4F4F5', fontSize: 15, lineHeight: 20 },
  attachmentNote: { color: '#C7D2FE', fontSize: 12, marginTop: 4 },
  msgTime: { color: 'rgba(244,244,245,0.65)', fontSize: 10, marginTop: 4, alignSelf: 'flex-end' },
  typingText: { color: '#818CF8', fontSize: 12, paddingHorizontal: 16, paddingBottom: 4 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#272934',
    backgroundColor: '#1B1D24',
  },
  input: {
    flex: 1,
    maxHeight: 110,
    backgroundColor: '#14151A',
    borderWidth: 1,
    borderColor: '#2E313D',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#F4F4F5',
    fontSize: 15,
  },
  sendBtn: {
    backgroundColor: '#6366F1',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sendBtnDisabled: { opacity: 0.45 },
  sendText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
