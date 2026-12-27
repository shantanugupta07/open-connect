import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ArrowUp, Paperclip, Phone, Trash2, Video } from 'lucide-react-native';
import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Message } from '../api/types';
import { GlassSurface } from '../components/GlassSurface';
import type { RootStackParamList } from '../navigation/types';
import { useCallStore } from '../store/useCallStore';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { useP2pStore } from '../store/useP2pStore';
import { useThemeStore } from '../store/useThemeStore';
import { hapticLight, hapticMedium, hapticSelection } from '../utils/haptics';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '😮'];

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const msgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (msgDay === today) return 'Today';
  if (msgDay === today - 86_400_000) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ChatScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Chat'>>();
  const insets = useSafeAreaInsets();
  const { channelId } = route.params;

  const user = useChatStore((s) => s.user);
  const channels = useChatStore((s) => s.channels);
  const messagesByChannel = useChatStore((s) => s.messagesByChannel);
  const membersByChannel = useChatStore((s) => s.membersByChannel);
  const typingByChannel = useChatStore((s) => s.typingByChannel);
  const selectChannel = useChatStore((s) => s.selectChannel);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const sendTyping = useChatStore((s) => s.sendTyping);
  const toggleReaction = useChatStore((s) => s.toggleReaction);
  const deleteMessage = useChatStore((s) => s.deleteMessage);

  const startCall = useCallStore((s) => s.startCall);
  const joinRoom = useGroupCallStore((s) => s.joinRoom);
  const activeRoomsByChannel = useGroupCallStore((s) => s.activeRoomsByChannel);
  const pickAndSendFile = useP2pStore((s) => s.pickAndSendFile);
  const colors = useThemeStore((s) => s.colors);

  const [draft, setDraft] = useState('');
  const [selectedMsg, setSelectedMsg] = useState<Message | null>(null);

  useEffect(() => {
    void selectChannel(channelId);
    return () => {
      void selectChannel(null);
    };
  }, [channelId, selectChannel]);

  const channel = channels.find((c) => c.id === channelId) ?? null;
  const messages = messagesByChannel[channelId] ?? [];
  const members = membersByChannel[channelId] ?? [];
  const activeRoom = activeRoomsByChannel[channelId];

  const title =
    channel?.type === 'DM'
      ? channel.dmPeer?.displayName || channel.dmPeer?.username || route.params.title
      : channel?.name
        ? `# ${channel.name}`
        : route.params.title;

  useLayoutEffect(() => {
    const handleCall = (mediaType: 'AUDIO' | 'VIDEO') => {
      hapticLight();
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

    navigation.setOptions({
      title,
      headerRight: () => (
        <View style={styles.headerActions}>
          {channel?.type === 'DM' && channel.dmPeer ? (
            <Pressable
              hitSlop={8}
              style={styles.headerIconBtn}
              onPress={() => {
                hapticLight();
                void pickAndSendFile(channel.id, {
                  id: channel.dmPeer!.id,
                  username: channel.dmPeer!.username,
                  displayName: channel.dmPeer!.displayName,
                });
              }}
            >
              <Paperclip size={19} color={colors.text} />
            </Pressable>
          ) : null}
          <Pressable
            hitSlop={8}
            style={[styles.headerIconBtn, activeRoom && styles.headerIconLive]}
            onPress={() => handleCall('AUDIO')}
          >
            <Phone size={18} color={activeRoom ? '#FFFFFF' : colors.text} />
            {activeRoom ? <Text style={styles.liveCount}>{activeRoom.participantCount}</Text> : null}
          </Pressable>
          <Pressable hitSlop={8} style={styles.headerIconBtn} onPress={() => handleCall('VIDEO')}>
            <Video size={20} color={colors.text} />
          </Pressable>
        </View>
      ),
    });
  }, [navigation, title, channel, activeRoom, startCall, joinRoom, pickAndSendFile, colors.text]);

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

  // Inverted list data (newest at index 0)
  const invertedMessages = useMemo(() => [...messages].reverse(), [messages]);

  const typingUsers = useMemo(() => {
    const map = typingByChannel[channelId] ?? {};
    const now = Date.now();
    return Object.entries(map)
      .filter(([, exp]) => exp > now)
      .map(([uid]) => memberNameMap[uid] || 'Someone');
  }, [channelId, typingByChannel, memberNameMap]);

  const handleSend = () => {
    if (!draft.trim()) return;
    hapticLight();
    sendMessage(draft);
    setDraft('');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
      >
        <FlatList
          data={invertedMessages}
          inverted
          keyExtractor={(m) => m.id}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[
            styles.listContent,
            { paddingTop: 12, paddingBottom: 16 },
          ]}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>No messages yet. Say hello!</Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const isMine = item.senderId === user?.id;
            const sender = memberNameMap[item.senderId] || 'User';
            const prevOlder = invertedMessages[index + 1];
            const sameSenderAsPrev =
              prevOlder &&
              prevOlder.senderId === item.senderId &&
              Date.parse(item.createdAt) - Date.parse(prevOlder.createdAt) < 180_000;

            const currentDay = formatDayLabel(item.createdAt);
            const prevDay = prevOlder ? formatDayLabel(prevOlder.createdAt) : null;
            const showDayDivider = currentDay !== prevDay;

            return (
              <View>
                {showDayDivider ? (
                  <View style={styles.dayDividerWrap}>
                    <GlassSurface style={styles.dayPill} effect="clear">
                      <Text style={styles.dayText}>{currentDay}</Text>
                    </GlassSurface>
                  </View>
                ) : null}

                <Pressable
                  onLongPress={() => {
                    hapticMedium();
                    setSelectedMsg(item);
                  }}
                  style={[
                    styles.msgRow,
                    isMine ? styles.msgMine : styles.msgTheirs,
                    sameSenderAsPrev ? styles.msgGrouped : styles.msgNewGroup,
                  ]}
                >
                  <View
                    style={[
                      styles.bubble,
                      { backgroundColor: isMine ? colors.bubbleMine : colors.bubbleTheirs },
                      isMine ? styles.bubbleMineRadius : styles.bubbleTheirsRadius,
                    ]}
                  >
                    {!isMine && !sameSenderAsPrev ? (
                      <Text style={[styles.senderName, { color: colors.accent }]}>{sender}</Text>
                    ) : null}
                    {item.body ? (
                      <Text
                        style={[
                          styles.msgBody,
                          { color: isMine ? '#FFFFFF' : colors.bubbleTheirsText },
                        ]}
                      >
                        {item.body}
                      </Text>
                    ) : null}
                    {item.attachments?.length > 0 ? (
                      <Text style={styles.attachmentNote}>
                        {item.attachments.map((a) => a.filename).join(', ')}
                      </Text>
                    ) : null}
                    <Text
                      style={[
                        styles.msgTime,
                        { color: isMine ? colors.bubbleTimeMine : colors.bubbleTimeTheirs },
                      ]}
                    >
                      {formatTime(item.createdAt)}
                      {item.pending ? ' · sending' : item.editedAt ? ' · edited' : ''}
                    </Text>
                  </View>
                </Pressable>

                {item.reactions && item.reactions.length > 0 ? (
                  <View style={[styles.reactionRow, isMine ? styles.msgMine : styles.msgTheirs]}>
                    {item.reactions.map((r) => (
                      <Pressable
                        key={r.emoji}
                        style={styles.reactionChip}
                        onPress={() => {
                          hapticSelection();
                          toggleReaction(item.id, r.emoji);
                        }}
                      >
                        <Text style={styles.reactionText}>
                          {r.emoji} {r.count}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          }}
        />

        {typingUsers.length > 0 ? (
          <Text style={styles.typingText}>{typingUsers.join(', ')} typing…</Text>
        ) : null}

        <View style={[styles.composerOuter, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <GlassSurface style={styles.composerPill} effect="regular" interactive>
            <TextInput
              style={[styles.input, { color: colors.text }]}
              value={draft}
              onChangeText={(text) => {
                setDraft(text);
                sendTyping();
              }}
              placeholder={`Message ${title}`}
              placeholderTextColor={colors.textMuted}
              multiline
            />
            <Pressable
              style={[styles.sendBtn, !draft.trim() && styles.sendBtnDisabled]}
              onPress={handleSend}
              disabled={!draft.trim()}
            >
              <ArrowUp size={18} color="#FFFFFF" strokeWidth={2.6} />
            </Pressable>
          </GlassSurface>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={selectedMsg !== null} transparent animationType="fade">
        <Pressable style={styles.menuBackdrop} onPress={() => setSelectedMsg(null)}>
          <GlassSurface style={styles.menuSheet} effect="regular">
            <View style={styles.quickReactRow}>
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  style={styles.quickReactBtn}
                  onPress={() => {
                    if (selectedMsg) {
                      hapticSelection();
                      toggleReaction(selectedMsg.id, emoji);
                    }
                    setSelectedMsg(null);
                  }}
                >
                  <Text style={styles.quickReactEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
            {selectedMsg && selectedMsg.senderId === user?.id && !selectedMsg.pending ? (
              <Pressable
                style={styles.deleteBtn}
                onPress={() => {
                  hapticMedium();
                  deleteMessage(selectedMsg.id);
                  setSelectedMsg(null);
                }}
              >
                <Trash2 size={17} color="#F87171" />
                <Text style={styles.deleteText}>Delete Message</Text>
              </Pressable>
            ) : null}
          </GlassSurface>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0E0F14' },
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerIconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 99,
  },
  headerIconLive: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 9,
  },
  liveCount: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  listContent: { paddingHorizontal: 14 },
  emptyBox: { alignItems: 'center', paddingVertical: 64 },
  emptyText: { color: '#71717A', fontSize: 14 },
  dayDividerWrap: { alignItems: 'center', marginVertical: 14 },
  dayPill: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 99, overflow: 'hidden' },
  dayText: { color: '#A1A1AA', fontSize: 11, fontWeight: '600' },
  msgRow: { flexDirection: 'row' },
  msgMine: { justifyContent: 'flex-end' },
  msgTheirs: { justifyContent: 'flex-start' },
  msgNewGroup: { marginTop: 10 },
  msgGrouped: { marginTop: 3 },
  bubble: {
    maxWidth: '80%',
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  bubbleMine: { backgroundColor: '#4F46E5' },
  bubbleTheirs: { backgroundColor: '#1F222E' },
  bubbleMineRadius: { borderRadius: 18, borderBottomRightRadius: 5 },
  bubbleTheirsRadius: { borderRadius: 18, borderBottomLeftRadius: 5 },
  senderName: { color: '#A5B4FC', fontSize: 11, fontWeight: '700', marginBottom: 2 },
  msgBody: { color: '#F4F4F5', fontSize: 15.5, lineHeight: 21 },
  attachmentNote: { color: '#C7D2FE', fontSize: 12, marginTop: 4 },
  msgTime: { color: 'rgba(244,244,245,0.6)', fontSize: 10, marginTop: 3, alignSelf: 'flex-end' },
  reactionRow: { flexDirection: 'row', gap: 5, marginTop: 4, marginBottom: 2 },
  reactionChip: {
    backgroundColor: '#1C1E28',
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  reactionText: { color: '#E4E4E7', fontSize: 12 },
  typingText: { color: '#818CF8', fontSize: 12, paddingHorizontal: 18, paddingBottom: 4 },
  composerOuter: {
    paddingHorizontal: 12,
    paddingTop: 6,
  },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    borderRadius: 24,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    maxHeight: 110,
    color: '#F4F4F5',
    fontSize: 15.5,
    paddingTop: Platform.OS === 'ios' ? 7 : 4,
    paddingBottom: Platform.OS === 'ios' ? 7 : 4,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#6366F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.35 },
  menuBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  menuSheet: {
    borderRadius: 22,
    padding: 14,
    gap: 12,
    minWidth: 260,
    overflow: 'hidden',
  },
  quickReactRow: { flexDirection: 'row', justifyContent: 'space-around' },
  quickReactBtn: { padding: 6 },
  quickReactEmoji: { fontSize: 26 },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  deleteText: { color: '#F87171', fontSize: 14, fontWeight: '600' },
});
