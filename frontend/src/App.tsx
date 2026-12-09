import { useCallback, useEffect, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { CallOverlay } from './components/CallOverlay';
import { ChatPane } from './components/ChatPane';
import { SearchModal } from './components/SearchModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { useChatStore } from './store/useChatStore';
import type { ChatLayout } from './store/useThemeStore';

const LAYOUT_KEY = 'open_connect_chat_layout';

function readSavedLayout(): ChatLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved === 'single' || saved === 'split') return saved;
  } catch {
    // ignore
  }
  return 'single';
}

export function App() {
  const user = useChatStore((s) => s.user);
  const initSession = useChatStore((s) => s.initSession);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatLayout, setChatLayoutState] = useState<ChatLayout>(readSavedLayout);

  const openSearch = useCallback(() => setSearchOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const setChatLayout = useCallback((next: ChatLayout) => {
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // ignore
    }
    setChatLayoutState(next);
  }, []);

  useEffect(() => {
    void initSession();
  }, [initSession]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!user) {
    return <AuthScreen />;
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-white text-zinc-900 dark:bg-[#16171C] dark:text-zinc-100">
      <Sidebar onOpenSearch={openSearch} onOpenSettings={openSettings} />
      <ChatPane chatLayout={chatLayout} onChangeLayout={setChatLayout} />
      <SearchModal open={searchOpen} onClose={closeSearch} />
      <SettingsModal
        open={settingsOpen}
        onClose={closeSettings}
        chatLayout={chatLayout}
        onChangeLayout={setChatLayout}
      />
      <CallOverlay />
    </div>
  );
}

export default App;
