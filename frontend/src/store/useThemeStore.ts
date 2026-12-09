import { create, type StoreApi, type UseBoundStore } from 'zustand';

export type Theme = 'dark' | 'light';
export type ChatLayout = 'single' | 'split';

const THEME_KEY = 'open_connect_theme';
const LAYOUT_KEY = 'open_connect_chat_layout';

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

function getInitialLayout(): ChatLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved === 'single' || saved === 'split') return saved;
  } catch {
    // ignore
  }
  return 'single';
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

interface PreferencesState {
  theme: Theme;
  chatLayout: ChatLayout;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
  setChatLayout: (layout: ChatLayout) => void;
}

const globalForStore = globalThis as unknown as {
  __openConnectPrefsStore?: UseBoundStore<StoreApi<PreferencesState>>;
};

function createPreferencesStore(): UseBoundStore<StoreApi<PreferencesState>> {
  return create<PreferencesState>((set, get) => ({
    theme: getInitialTheme(),
    chatLayout: getInitialLayout(),
    toggleTheme: () => {
      const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      set({ theme: next });
    },
    setTheme: (theme) => {
      applyTheme(theme);
      set({ theme });
    },
    setChatLayout: (chatLayout) => {
      try {
        localStorage.setItem(LAYOUT_KEY, chatLayout);
      } catch {
        // ignore
      }
      set({ chatLayout });
    },
  }));
}

export const useThemeStore: UseBoundStore<StoreApi<PreferencesState>> =
  globalForStore.__openConnectPrefsStore ?? (globalForStore.__openConnectPrefsStore = createPreferencesStore());
