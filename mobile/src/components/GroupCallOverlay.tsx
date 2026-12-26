import React from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RTCView } from 'react-native-webrtc';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';

export function GroupCallOverlay() {
  const me = useChatStore((s) => s.user);
  const status = useGroupCallStore((s) => s.status);
  const channelName = useGroupCallStore((s) => s.channelName);
  const participants = useGroupCallStore((s) => s.participants);
  const remoteStreams = useGroupCallStore((s) => s.remoteStreams);
  const localStream = useGroupCallStore((s) => s.localStream);
  const muted = useGroupCallStore((s) => s.muted);
  const videoEnabled = useGroupCallStore((s) => s.videoEnabled);
  const screenSharing = useGroupCallStore((s) => s.screenSharing);
  const incomingInvite = useGroupCallStore((s) => s.incomingInvite);

  const joinRoom = useGroupCallStore((s) => s.joinRoom);
  const leaveRoom = useGroupCallStore((s) => s.leaveRoom);
  const toggleMute = useGroupCallStore((s) => s.toggleMute);
  const toggleCamera = useGroupCallStore((s) => s.toggleCamera);
  const toggleScreenShare = useGroupCallStore((s) => s.toggleScreenShare);
  const switchCamera = useGroupCallStore((s) => s.switchCamera);
  const dismissInvite = useGroupCallStore((s) => s.dismissInvite);

  if (status === 'idle') {
    if (!incomingInvite) return null;
    return (
      <View style={styles.inviteBanner}>
        <View style={styles.inviteInfo}>
          <Text style={styles.inviteTitle}>
            {incomingInvite.inviter.displayName} invited you to #{incomingInvite.channelName}
          </Text>
          <Text style={styles.inviteSub}>
            Group {incomingInvite.mediaType === 'VIDEO' ? 'video' : 'voice'} call
          </Text>
        </View>
        <View style={styles.inviteActions}>
          <Pressable style={styles.dismissBtn} onPress={dismissInvite}>
            <Text style={styles.ctrlText}>Dismiss</Text>
          </Pressable>
          <Pressable
            style={styles.joinBtn}
            onPress={() =>
              void joinRoom(
                incomingInvite.channelId,
                incomingInvite.channelName,
                incomingInvite.mediaType
              )
            }
          >
            <Text style={styles.ctrlText}>Join</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen">
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}># {channelName || 'Group Call'}</Text>
          <Text style={styles.headerSub}>
            {status === 'joining' ? 'Joining…' : `${participants.length} in call`}
          </Text>
        </View>

        <FlatList
          data={participants}
          keyExtractor={(p) => p.userId}
          numColumns={2}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={styles.gridRow}
          renderItem={({ item }) => {
            const isMe = item.userId === me?.id;
            const stream = isMe ? localStream : remoteStreams[item.userId];
            const showVideo =
              Boolean(stream) &&
              (isMe ? videoEnabled : item.videoEnabled || item.screenSharing || (stream?.getVideoTracks().length ?? 0) > 0);
            return (
              <View style={styles.tile}>
                {showVideo && stream ? (
                  <RTCView
                    streamURL={stream.toURL()}
                    style={styles.tileVideo}
                    objectFit={item.screenSharing ? 'contain' : 'cover'}
                    mirror={isMe}
                  />
                ) : (
                  <View style={styles.tileAvatar}>
                    <Text style={styles.tileAvatarText}>
                      {(item.displayName || item.username).slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={styles.tileLabel}>
                  <Text style={styles.tileName} numberOfLines={1}>
                    {item.displayName || item.username}
                    {isMe ? ' (You)' : ''}
                    {item.muted ? ' 🔇' : ''}
                  </Text>
                </View>
              </View>
            );
          }}
        />

        <View style={styles.controls}>
          <Pressable style={[styles.ctrlBtn, muted && styles.ctrlActive]} onPress={toggleMute}>
            <Text style={styles.ctrlText}>{muted ? 'Unmute' : 'Mute'}</Text>
          </Pressable>
          <Pressable
            style={[styles.ctrlBtn, videoEnabled && styles.ctrlActive]}
            onPress={() => void toggleCamera()}
          >
            <Text style={styles.ctrlText}>{videoEnabled ? 'Cam Off' : 'Cam On'}</Text>
          </Pressable>
          <Pressable
            style={[styles.ctrlBtn, screenSharing && styles.ctrlActive]}
            onPress={() => void toggleScreenShare()}
          >
            <Text style={styles.ctrlText}>{screenSharing ? 'Stop Share' : 'Share'}</Text>
          </Pressable>
          {videoEnabled && !screenSharing ? (
            <Pressable style={styles.ctrlBtn} onPress={switchCamera}>
              <Text style={styles.ctrlText}>Flip</Text>
            </Pressable>
          ) : null}
          <Pressable style={[styles.ctrlBtn, styles.leaveBtn]} onPress={leaveRoom}>
            <Text style={styles.ctrlText}>Leave</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F1015' },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#272934',
    alignItems: 'center',
  },
  headerTitle: { color: '#F4F4F5', fontSize: 17, fontWeight: '700' },
  headerSub: { color: '#A1A1AA', fontSize: 12, marginTop: 2 },
  grid: { padding: 12, gap: 10 },
  gridRow: { gap: 10 },
  tile: {
    flex: 1,
    height: 200,
    borderRadius: 14,
    backgroundColor: '#1E2028',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2E313D',
  },
  tileVideo: StyleSheet.absoluteFill,
  tileAvatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#4F46E5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileAvatarText: { color: '#FFFFFF', fontSize: 24, fontWeight: '700' },
  tileLabel: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    right: 8,
    backgroundColor: 'rgba(15,16,21,0.72)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  tileName: { color: '#F4F4F5', fontSize: 12, fontWeight: '600' },
  controls: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 10,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#272934',
  },
  ctrlBtn: {
    backgroundColor: '#272934',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 24,
    minWidth: 76,
    alignItems: 'center',
  },
  ctrlActive: { backgroundColor: '#6366F1' },
  leaveBtn: { backgroundColor: '#DC2626' },
  ctrlText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  inviteBanner: {
    position: 'absolute',
    top: 56,
    left: 14,
    right: 14,
    backgroundColor: '#1E2028',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#6366F1',
    gap: 10,
  },
  inviteInfo: { gap: 2 },
  inviteTitle: { color: '#F4F4F5', fontSize: 14, fontWeight: '700' },
  inviteSub: { color: '#A1A1AA', fontSize: 12 },
  inviteActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  dismissBtn: { backgroundColor: '#272934', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  joinBtn: { backgroundColor: '#16A34A', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10 },
});
