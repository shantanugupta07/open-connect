import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { isLiquidGlassSupported, LiquidGlassView } from '@callstack/liquid-glass';
import { useThemeStore } from '../store/useThemeStore';

interface GlassSurfaceProps {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  effect?: 'clear' | 'regular' | 'none';
  interactive?: boolean;
  tintColor?: string;
  forceDark?: boolean;
}

export function GlassSurface({
  children,
  style,
  effect = 'regular',
  interactive = false,
  tintColor,
  forceDark = false,
}: GlassSurfaceProps) {
  const mode = useThemeStore((s) => s.mode);
  const scheme = forceDark ? 'dark' : mode;

  if (isLiquidGlassSupported) {
    return (
      <LiquidGlassView
        style={style}
        effect={effect}
        interactive={interactive}
        colorScheme={scheme}
        tintColor={tintColor}
      >
        {children}
      </LiquidGlassView>
    );
  }

  return (
    <View style={[scheme === 'dark' ? styles.fallbackDark : styles.fallbackLight, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fallbackDark: {
    backgroundColor: 'rgba(28, 30, 38, 0.9)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  fallbackLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.1)',
  },
});
