import { useCallback, useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { CallOverlay } from './components/CallOverlay';
import { ChatPane } from './components/ChatPane';
import { P2pTransferOverlay } from './components/P2pTransferOverlay';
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
  const isBootstrapping = useChatStore((s) => s.isBootstrapping);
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

  if (isBootstrapping) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-white dark:bg-[#16171C]">
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-11 w-11 animate-pulse items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/20">
            <MessageSquare className="h-5 w-5" />
          </div>
          <span className="text-xs font-medium text-zinc-400 dark:text-zinc-500">Loading workspace...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-white text-zinc-900 dark:bg-[#16171C] dark:text-zinc-100">
      <Sidebar onOpenSearch={openSearch} onOpenSettings={openSettings} />
      <ChatPane chatLayout={chatLayout} />
      <SearchModal open={searchOpen} onClose={closeSearch} />
      <SettingsModal
        open={settingsOpen}
        onClose={closeSettings}
        chatLayout={chatLayout}
        onChangeLayout={setChatLayout}
      />
      <CallOverlay />
      <P2pTransferOverlay />
    </div>
  );
}

export default App;
