import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RTCView } from 'react-native-webrtc';
import { useCallStore } from '../store/useCallStore';

function formatDuration(startedAt: number | null, now: number): string {
  if (!startedAt) return '00:00';
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000));
  const m = String(Math.floor(secs / 60)).padStart(2, '0');
  const s = String(secs % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function CallOverlay() {
  const status = useCallStore((s) => s.status);
  const mediaType = useCallStore((s) => s.mediaType);
  const peer = useCallStore((s) => s.peer);
  const muted = useCallStore((s) => s.muted);
  const videoEnabled = useCallStore((s) => s.videoEnabled);
  const screenSharing = useCallStore((s) => s.screenSharing);
  const remoteVideoEnabled = useCallStore((s) => s.remoteVideoEnabled);
  const remoteScreenSharing = useCallStore((s) => s.remoteScreenSharing);
  const localStream = useCallStore((s) => s.localStream);
  const remoteStream = useCallStore((s) => s.remoteStream);
  const connectedAt = useCallStore((s) => s.connectedAt);
  const notice = useCallStore((s) => s.notice);

  const acceptCall = useCallStore((s) => s.acceptCall);
  const rejectCall = useCallStore((s) => s.rejectCall);
  const endCall = useCallStore((s) => s.endCall);
  const toggleMute = useCallStore((s) => s.toggleMute);
  const toggleCamera = useCallStore((s) => s.toggleCamera);
  const toggleScreenShare = useCallStore((s) => s.toggleScreenShare);
  const switchCamera = useCallStore((s) => s.switchCamera);

  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (status !== 'connected') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  if (status === 'idle') {
    if (!notice) return null;
    return (
      <View style={styles.toastWrap} pointerEvents="none">
        <Text style={styles.toastText}>{notice}</Text>
      </View>
    );
  }

  const peerName = peer?.displayName || peer?.username || 'Caller';
  const showRemoteVideo =
    Boolean(remoteStream) &&
    (remoteVideoEnabled || remoteScreenSharing || (remoteStream?.getVideoTracks().length ?? 0) > 0);
  const showLocalVideo = Boolean(localStream) && videoEnabled;

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen">
      <SafeAreaView style={styles.container}>
        {showRemoteVideo && remoteStream ? (
          <RTCView
            streamURL={remoteStream.toURL()}
            style={styles.remoteVideo}
            objectFit={remoteScreenSharing ? 'contain' : 'cover'}
          />
        ) : (
          <View style={styles.audioCenter}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{peerName.slice(0, 1).toUpperCase()}</Text>
            </View>
            <Text style={styles.peerName}>{peerName}</Text>
            <Text style={styles.statusLabel}>
              {status === 'incoming'
                ? `Incoming ${mediaType === 'VIDEO' ? 'video' : 'voice'} call…`
                : status === 'outgoing'
                  ? 'Ringing…'
                  : status === 'connecting'
                    ? 'Connecting…'
                    : formatDuration(connectedAt, now)}
            </Text>
          </View>
        )}

        {showRemoteVideo ? (
          <View style={styles.topOverlay}>
            <Text style={styles.topName}>{peerName}</Text>
            <Text style={styles.topTime}>
              {status === 'connected' ? formatDuration(connectedAt, now) : status}
            </Text>
          </View>
        ) : null}

        {showLocalVideo && localStream ? (
          <View style={styles.pipBox}>
            <RTCView
              streamURL={localStream.toURL()}
              style={styles.pipVideo}
              objectFit="cover"
              mirror
              zOrder={1}
            />
          </View>
        ) : null}

        <View style={styles.controls}>
          {status === 'incoming' ? (
            <>
              <Pressable style={[styles.ctrlBtn, styles.declineBtn]} onPress={rejectCall}>
                <Text style={styles.ctrlText}>Decline</Text>
              </Pressable>
              <Pressable
                style={[styles.ctrlBtn, styles.acceptBtn]}
                onPress={() => void acceptCall()}
              >
                <Text style={styles.ctrlText}>Accept</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                style={[styles.ctrlBtn, muted && styles.ctrlActive]}
                onPress={toggleMute}
              >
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
              <Pressable style={[styles.ctrlBtn, styles.declineBtn]} onPress={endCall}>
                <Text style={styles.ctrlText}>End</Text>
              </Pressable>
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F1015' },
  remoteVideo: StyleSheet.absoluteFill,
  audioCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  avatar: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: '#4F46E5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#FFFFFF', fontSize: 38, fontWeight: '800' },
  peerName: { color: '#F4F4F5', fontSize: 24, fontWeight: '700' },
  statusLabel: { color: '#A1A1AA', fontSize: 15 },
  topOverlay: {
    position: 'absolute',
    top: 56,
    alignSelf: 'center',
    backgroundColor: 'rgba(15,16,21,0.7)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 12,
    alignItems: 'center',
  },
  topName: { color: '#F4F4F5', fontSize: 15, fontWeight: '700' },
  topTime: { color: '#D4D4D8', fontSize: 12 },
  pipBox: {
    position: 'absolute',
    top: 64,
    right: 16,
    width: 112,
    height: 156,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#6366F1',
    backgroundColor: '#1E2028',
  },
  pipVideo: { width: '100%', height: '100%' },
  controls: {
    position: 'absolute',
    bottom: 40,
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 12,
  },
  ctrlBtn: {
    backgroundColor: 'rgba(39,41,52,0.9)',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 28,
    minWidth: 78,
    alignItems: 'center',
  },
  ctrlActive: { backgroundColor: '#6366F1' },
  acceptBtn: { backgroundColor: '#16A34A', minWidth: 110 },
  declineBtn: { backgroundColor: '#DC2626', minWidth: 96 },
  ctrlText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  toastWrap: {
    position: 'absolute',
    bottom: 90,
    alignSelf: 'center',
    backgroundColor: '#272934',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  toastText: { color: '#F4F4F5', fontSize: 13, fontWeight: '600' },
});
