import { ArrowDownCircle, ArrowUpCircle, Share2, X } from 'lucide-react-native';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GlassSurface } from './GlassSurface';
import { useP2pStore } from '../store/useP2pStore';
import { hapticLight } from '../utils/haptics';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function P2pTransferOverlay() {
  const transfers = useP2pStore((s) => s.transfers);
  const acceptTransfer = useP2pStore((s) => s.acceptTransfer);
  const rejectTransfer = useP2pStore((s) => s.rejectTransfer);
  const cancelTransfer = useP2pStore((s) => s.cancelTransfer);
  const dismissTransfer = useP2pStore((s) => s.dismissTransfer);
  const shareSavedFile = useP2pStore((s) => s.shareSavedFile);

  if (transfers.length === 0) return null;

  return (
    <View style={styles.container} pointerEvents="box-none">
      {transfers.slice(0, 3).map((item) => {
        const pct =
          item.fileSize > 0
            ? Math.min(100, Math.round((item.bytesTransferred / item.fileSize) * 100))
            : 0;
        const peerName = item.peer.displayName || item.peer.username;

        return (
          <GlassSurface key={item.id} style={styles.card} effect="regular">
            <View style={styles.row}>
              {item.direction === 'send' ? (
                <ArrowUpCircle size={20} color="#818CF8" />
              ) : (
                <ArrowDownCircle size={20} color="#34D399" />
              )}
              <View style={styles.info}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {item.fileName}
                </Text>
                <Text style={styles.meta}>
                  {peerName} · {formatBytes(item.fileSize)}
                  {item.status === 'transferring'
                    ? ` · ${pct}% (${formatBytes(item.speedBps)}/s)`
                    : ` · ${item.status}`}
                </Text>
              </View>
            </View>

            {item.status === 'transferring' ? (
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
            ) : null}

            {item.error ? <Text style={styles.errorText}>{item.error}</Text> : null}

            <View style={styles.actions}>
              {item.status === 'incoming' ? (
                <>
                  <Pressable style={styles.secondaryBtn} onPress={() => rejectTransfer(item.id)}>
                    <Text style={styles.btnText}>Decline</Text>
                  </Pressable>
                  <Pressable
                    style={styles.acceptBtn}
                    onPress={() => {
                      hapticLight();
                      acceptTransfer(item.id);
                    }}
                  >
                    <Text style={styles.btnText}>Accept</Text>
                  </Pressable>
                </>
              ) : item.status === 'pending' ||
                item.status === 'connecting' ||
                item.status === 'transferring' ? (
                <Pressable style={styles.dangerBtn} onPress={() => cancelTransfer(item.id)}>
                  <X size={14} color="#FFFFFF" />
                  <Text style={styles.btnText}>Cancel</Text>
                </Pressable>
              ) : (
                <>
                  {item.status === 'completed' && item.savedPath ? (
                    <Pressable
                      style={styles.acceptBtn}
                      onPress={() => {
                        hapticLight();
                        void shareSavedFile(item.id);
                      }}
                    >
                      <Share2 size={14} color="#FFFFFF" />
                      <Text style={styles.btnText}>Save / Share</Text>
                    </Pressable>
                  ) : null}
                  <Pressable style={styles.secondaryBtn} onPress={() => dismissTransfer(item.id)}>
                    <Text style={styles.btnText}>Dismiss</Text>
                  </Pressable>
                </>
              )}
            </View>
          </GlassSurface>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 92,
    left: 14,
    right: 14,
    gap: 8,
  },
  card: {
    borderRadius: 18,
    padding: 13,
    gap: 9,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  info: { flex: 1 },
  fileName: { color: '#F4F4F5', fontSize: 14, fontWeight: '700' },
  meta: { color: '#A1A1AA', fontSize: 12, marginTop: 2 },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: '#6366F1' },
  errorText: { color: '#F87171', fontSize: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  acceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#6366F1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  secondaryBtn: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DC2626',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  btnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
});
