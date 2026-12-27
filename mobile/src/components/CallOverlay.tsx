import {
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
} from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RTCView } from 'react-native-webrtc';
import { Avatar } from './Avatar';
import { GlassSurface } from './GlassSurface';
import { useCallStore } from '../store/useCallStore';
import { hapticLight, hapticMedium, hapticSuccess } from '../utils/haptics';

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
        <GlassSurface style={styles.toastPill} effect="regular" forceDark>
          <Text style={styles.toastText}>{notice}</Text>
        </GlassSurface>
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
            <View style={styles.avatarRing}>
              <Avatar name={peerName} size={96} />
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
          <View style={styles.topOverlayWrap}>
            <GlassSurface style={styles.topOverlay} effect="clear" forceDark>
              <Text style={styles.topName}>{peerName}</Text>
              <Text style={styles.topTime}>
                {status === 'connected' ? formatDuration(connectedAt, now) : status}
              </Text>
            </GlassSurface>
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

        <View style={styles.controlsWrap}>
          <GlassSurface style={styles.controlsPill} effect="regular" interactive forceDark>
            {status === 'incoming' ? (
              <>
                <Pressable
                  style={[styles.circleBtn, styles.declineBtn]}
                  onPress={() => {
                    hapticMedium();
                    rejectCall();
                  }}
                >
                  <PhoneOff size={24} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  style={[styles.circleBtn, styles.acceptBtn]}
                  onPress={() => {
                    hapticSuccess();
                    void acceptCall();
                  }}
                >
                  <Phone size={24} color="#FFFFFF" />
                </Pressable>
              </>
            ) : (
              <>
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
                  style={[styles.circleBtn, styles.declineBtn]}
                  onPress={() => {
                    hapticMedium();
                    endCall();
                  }}
                >
                  <PhoneOff size={22} color="#FFFFFF" />
                </Pressable>
              </>
            )}
          </GlassSurface>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0B0F' },
  remoteVideo: StyleSheet.absoluteFill,
  audioCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  avatarRing: {
    padding: 8,
    borderRadius: 60,
    backgroundColor: 'rgba(99, 102, 241, 0.18)',
  },
  peerName: { color: '#F4F4F5', fontSize: 26, fontWeight: '700' },
  statusLabel: { color: '#A1A1AA', fontSize: 15 },
  topOverlayWrap: { position: 'absolute', top: 58, alignSelf: 'center' },
  topOverlay: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 99,
    alignItems: 'center',
    overflow: 'hidden',
  },
  topName: { color: '#F4F4F5', fontSize: 14, fontWeight: '700' },
  topTime: { color: '#D4D4D8', fontSize: 11 },
  pipBox: {
    position: 'absolute',
    top: 66,
    right: 16,
    width: 112,
    height: 158,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: '#1E2028',
  },
  pipVideo: { width: '100%', height: '100%' },
  controlsWrap: {
    position: 'absolute',
    bottom: 36,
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
  acceptBtn: { backgroundColor: '#16A34A', width: 62, height: 62, borderRadius: 31 },
  declineBtn: { backgroundColor: '#DC2626' },
  toastWrap: {
    position: 'absolute',
    bottom: 96,
    alignSelf: 'center',
  },
  toastPill: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 99,
    overflow: 'hidden',
  },
  toastText: { color: '#F4F4F5', fontSize: 13, fontWeight: '600' },
});
