import {
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
} from 'lucide-react-native';
import React from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RTCView } from 'react-native-webrtc';
import { Avatar } from './Avatar';
import { GlassSurface } from './GlassSurface';
import { useChatStore } from '../store/useChatStore';
import { useGroupCallStore } from '../store/useGroupCallStore';
import { hapticLight, hapticMedium, hapticSuccess } from '../utils/haptics';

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
      <View style={styles.inviteWrap}>
        <GlassSurface style={styles.inviteBanner} effect="regular">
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
              <Text style={styles.btnText}>Dismiss</Text>
            </Pressable>
            <Pressable
              style={styles.joinBtn}
              onPress={() => {
                hapticSuccess();
                void joinRoom(
                  incomingInvite.channelId,
                  incomingInvite.channelName,
                  incomingInvite.mediaType
                );
              }}
            >
              <Text style={styles.btnText}>Join</Text>
            </Pressable>
          </View>
        </GlassSurface>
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
              (isMe
                ? videoEnabled || screenSharing
                : item.videoEnabled ||
                  item.screenSharing ||
                  (stream?.getVideoTracks().length ?? 0) > 0);
            const name = item.displayName || item.username;
            return (
              <View style={styles.tile}>
                {showVideo && stream ? (
                  <RTCView
                    streamURL={stream.toURL()}
                    style={styles.tileVideo}
                    objectFit={item.screenSharing ? 'contain' : 'cover'}
                    mirror={isMe && !screenSharing}
                  />
                ) : (
                  <Avatar name={name} size={62} />
                )}
                <View style={styles.tileLabel}>
                  <Text style={styles.tileName} numberOfLines={1}>
                    {name}
                    {isMe ? ' (You)' : ''}
                  </Text>
                  {item.muted ? <MicOff size={12} color="#F87171" /> : null}
                </View>
              </View>
            );
          }}
        />

        <View style={styles.controlsWrap}>
          <GlassSurface style={styles.controlsPill} effect="regular" interactive forceDark>
            <Pressable
              style={[styles.circleBtn, muted && styles.ctrlActive]}
              onPress={() => {
                hapticLight();
                toggleMute();
              }}
            >
              {muted ? <MicOff size={22} color="#FFFFFF" /> : <Mic size={22} color="#FFFFFF" />}
            </Pressable>
            <Pressable
              style={[styles.circleBtn, videoEnabled && styles.ctrlActive]}
              onPress={() => {
                hapticLight();
                void toggleCamera();
              }}
            >
              {videoEnabled ? (
                <Video size={22} color="#FFFFFF" />
              ) : (
                <VideoOff size={22} color="#FFFFFF" />
              )}
            </Pressable>
            <Pressable
              style={[styles.circleBtn, screenSharing && styles.ctrlActive]}
              onPress={() => {
                hapticLight();
                void toggleScreenShare();
              }}
            >
              <MonitorUp size={22} color="#FFFFFF" />
            </Pressable>
            {videoEnabled && !screenSharing ? (
              <Pressable
                style={styles.circleBtn}
                onPress={() => {
                  hapticLight();
                  switchCamera();
                }}
              >
                <RefreshCw size={20} color="#FFFFFF" />
              </Pressable>
            ) : null}
            <Pressable
              style={[styles.circleBtn, styles.leaveBtn]}
              onPress={() => {
                hapticMedium();
                leaveRoom();
              }}
            >
              <PhoneOff size={22} color="#FFFFFF" />
            </Pressable>
          </GlassSurface>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0B0F' },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
  },
  headerTitle: { color: '#F4F4F5', fontSize: 17, fontWeight: '700' },
  headerSub: { color: '#A1A1AA', fontSize: 12, marginTop: 2 },
  grid: { padding: 12, gap: 10, paddingBottom: 120 },
  gridRow: { gap: 10 },
  tile: {
    flex: 1,
    height: 210,
    borderRadius: 18,
    backgroundColor: '#171923',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  tileVideo: StyleSheet.absoluteFill,
  tileLabel: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(10,11,15,0.72)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  tileName: { flex: 1, color: '#F4F4F5', fontSize: 12, fontWeight: '600' },
  controlsWrap: {
    position: 'absolute',
    bottom: 34,
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  controlsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 40,
    overflow: 'hidden',
  },
  circleBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlActive: { backgroundColor: '#6366F1' },
  leaveBtn: { backgroundColor: '#DC2626' },
  inviteWrap: { position: 'absolute', top: 58, left: 14, right: 14 },
  inviteBanner: {
    borderRadius: 18,
    padding: 14,
    gap: 10,
    overflow: 'hidden',
  },
  inviteInfo: { gap: 2 },
  inviteTitle: { color: '#F4F4F5', fontSize: 14, fontWeight: '700' },
  inviteSub: { color: '#A1A1AA', fontSize: 12 },
  inviteActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  dismissBtn: { backgroundColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  joinBtn: { backgroundColor: '#16A34A', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10 },
  btnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
});
