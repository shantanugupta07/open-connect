import { useEffect, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { ChatPane } from './components/ChatPane';
import { SearchModal } from './components/SearchModal';
import { Sidebar } from './components/Sidebar';
import { useChatStore } from './store/useChatStore';

export function App() {
  const user = useChatStore((s) => s.user);
  const initSession = useChatStore((s) => s.initSession);
  const [searchOpen, setSearchOpen] = useState(false);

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
    <div className="flex h-full w-full overflow-hidden bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <Sidebar onOpenSearch={() => setSearchOpen(true)} />
      <ChatPane />
      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

export default App;
