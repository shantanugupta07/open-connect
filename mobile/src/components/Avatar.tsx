import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useThemeStore } from '../store/useThemeStore';

const PALETTE = [
  '#6366F1',
  '#8B5CF6',
  '#EC4899',
  '#F43F5E',
  '#F59E0B',
  '#10B981',
  '#06B6D4',
  '#3B82F6',
];

function colorForSeed(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

interface AvatarProps {
  name: string;
  size?: number;
  online?: boolean;
  isChannel?: boolean;
}

export function Avatar({ name, size = 44, online, isChannel }: AvatarProps) {
  const colors = useThemeStore((s) => s.colors);
  const bg = isChannel ? colors.avatarChannelBg : colorForSeed(name || 'user');
  const textColor = isChannel ? colors.text : '#FFFFFF';
  const initials = isChannel
    ? '#'
    : (name || '?')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() ?? '')
        .join('');

  const dotSize = Math.max(10, Math.round(size * 0.27));

  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: isChannel ? Math.round(size * 0.3) : size / 2,
          backgroundColor: bg,
        },
      ]}
    >
      <Text style={[styles.text, { fontSize: Math.round(size * 0.38), color: textColor }]}>
        {initials}
      </Text>
      {typeof online === 'boolean' ? (
        <View
          style={[
            styles.dot,
            {
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              backgroundColor: online ? '#22C55E' : '#52525B',
              borderColor: colors.avatarDotBorder,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  dot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    borderWidth: 2,
  },
});
