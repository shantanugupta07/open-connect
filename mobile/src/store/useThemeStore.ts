import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

export type AppThemeMode = 'dark' | 'light';

export interface ThemeColors {
  mode: AppThemeMode;
  bg: string;
  card: string;
  inputBg: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  accent: string;
  accentSoft: string;
  bubbleMine: string;
  bubbleTheirs: string;
  bubbleTheirsText: string;
  bubbleTimeMine: string;
  bubbleTimeTheirs: string;
  avatarChannelBg: string;
  avatarDotBorder: string;
  pressed: string;
  danger: string;
  success: string;
}

export const DARK_COLORS: ThemeColors = {
  mode: 'dark',
  bg: '#0E0F14',
  card: '#171923',
  inputBg: '#1B1D26',
  text: '#F4F4F5',
  textSecondary: '#A1A1AA',
  textMuted: '#71717A',
  border: 'rgba(255,255,255,0.09)',
  accent: '#818CF8',
  accentSoft: '#6366F1',
  bubbleMine: '#4F46E5',
  bubbleTheirs: '#1F222E',
  bubbleTheirsText: '#F4F4F5',
  bubbleTimeMine: 'rgba(244,244,245,0.65)',
  bubbleTimeTheirs: 'rgba(244,244,245,0.55)',
  avatarChannelBg: '#272936',
  avatarDotBorder: '#0E0F14',
  pressed: 'rgba(255,255,255,0.05)',
  danger: '#F87171',
  success: '#22C55E',
};

export const LIGHT_COLORS: ThemeColors = {
  mode: 'light',
  bg: '#F2F3F7',
  card: '#FFFFFF',
  inputBg: '#E6E8F0',
  text: '#111827',
  textSecondary: '#4B5563',
  textMuted: '#6B7280',
  border: 'rgba(0,0,0,0.08)',
  accent: '#4F46E5',
  accentSoft: '#4F46E5',
  bubbleMine: '#4F46E5',
  bubbleTheirs: '#FFFFFF',
  bubbleTheirsText: '#111827',
  bubbleTimeMine: 'rgba(255,255,255,0.75)',
  bubbleTimeTheirs: 'rgba(17,24,39,0.48)',
  avatarChannelBg: '#E0E3EE',
  avatarDotBorder: '#F2F3F7',
  pressed: 'rgba(0,0,0,0.04)',
  danger: '#DC2626',
  success: '#16A34A',
};

const THEME_STORAGE_KEY = 'open_connect_mobile_theme';

interface ThemeState {
  mode: AppThemeMode;
  colors: ThemeColors;
  loadTheme: () => Promise<void>;
  setMode: (mode: AppThemeMode) => Promise<void>;
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: 'dark',
  colors: DARK_COLORS,

  loadTheme: async () => {
    try {
      const saved = await AsyncStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') {
        set({ mode: saved, colors: saved === 'light' ? LIGHT_COLORS : DARK_COLORS });
      }
    } catch {
      // ignore
    }
  },

  setMode: async (mode) => {
    set({ mode, colors: mode === 'light' ? LIGHT_COLORS : DARK_COLORS });
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  },
}));
