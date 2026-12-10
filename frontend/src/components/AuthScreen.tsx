import { useEffect, useState, type FormEvent } from 'react';
import { ArrowBigUpDash, Eye, EyeOff, Loader2, MessageSquare, Moon, Server, Sun } from 'lucide-react';
import { api, ApiError, getSavedServerUrl, setSavedServerUrl } from '../api/client';
import { isDesktopApp } from '../rtc/desktopBridge';
import { useChatStore } from '../store/useChatStore';
import { useThemeStore } from '../store/useThemeStore';

export function AuthScreen() {
  const setAuth = useChatStore((s) => s.setAuth);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [showServerUrl, setShowServerUrl] = useState(isDesktopApp);
  const [serverUrl, setServerUrl] = useState(getSavedServerUrl);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const syncCapsLock = (e: KeyboardEvent | MouseEvent) => {
      if (typeof e.getModifierState === 'function') {
        setCapsLockOn(e.getModifierState('CapsLock'));
      }
    };
    window.addEventListener('keydown', syncCapsLock);
    window.addEventListener('keyup', syncCapsLock);
    window.addEventListener('mousedown', syncCapsLock);
    return () => {
      window.removeEventListener('keydown', syncCapsLock);
      window.removeEventListener('keyup', syncCapsLock);
      window.removeEventListener('mousedown', syncCapsLock);
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (showServerUrl || isDesktopApp()) {
        setSavedServerUrl(serverUrl);
      }
      const auth =
        mode === 'login'
          ? await api.login({ identifier, password })
          : await api.register({ username, email, displayName, password });
      await setAuth(auth);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reach server');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden bg-[#F4F5F8] p-4 dark:bg-[#111216]">
      {/* Subtle Ambient Glow */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[38rem] -translate-x-1/2 rounded-full bg-indigo-500/15 blur-3xl dark:bg-indigo-500/10" />

      <button
        type="button"
        onClick={toggleTheme}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        className="absolute top-4 right-4 rounded-xl border border-zinc-200 bg-white/90 p-2 text-zinc-600 shadow-xs transition hover:bg-white hover:text-zinc-900 dark:border-white/[0.08] dark:bg-[#1A1C23] dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="relative w-full max-w-sm rounded-2xl border border-zinc-200/90 bg-white p-7 shadow-xl shadow-zinc-900/5 dark:border-white/[0.08] dark:bg-[#1A1C23] dark:shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/25">
            <MessageSquare className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Open-Connect</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Fast, lightweight team messaging</p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-xl bg-zinc-100 p-1 text-xs font-medium dark:bg-[#111216]">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === 'login'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-[#22242E] dark:text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`rounded-lg py-2 transition ${
              mode === 'register'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-[#22242E] dark:text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'login' ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Username or email
              </label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="alice or alice@company.com"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">Username</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="alice"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">Display name</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alice Johnson"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alice@company.com"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
              </div>
            </>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Password</label>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide transition ${
                  capsLockOn
                    ? 'border-amber-500/35 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-zinc-200/80 bg-zinc-100 text-zinc-500 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-zinc-400'
                }`}
              >
                <ArrowBigUpDash className="h-3 w-3" />
                {capsLockOn ? 'Caps Lock: ON' : 'Caps Lock: OFF'}
              </span>
            </div>
            <div className="flex items-center rounded-xl border border-zinc-300 bg-white pr-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216]">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                onClick={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                placeholder="Minimum 8 characters"
                className="w-full bg-transparent px-3.5 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-600"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                title={showPassword ? 'Hide password' : 'Show password'}
                className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500 disabled:opacity-50"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </button>

          <div className="pt-2 border-t border-zinc-200/70 dark:border-white/[0.06]">
            <button
              type="button"
              onClick={() => setShowServerUrl((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300"
            >
              <Server className="h-3.5 w-3.5" />
              <span>{showServerUrl ? 'Hide server URL' : 'Configure server URL'}</span>
            </button>
            {showServerUrl && (
              <div className="mt-2">
                <input
                  type="url"
                  value={serverUrl}
                  onChange={(e) => {
                    setServerUrl(e.target.value);
                    setSavedServerUrl(e.target.value);
                  }}
                  placeholder="http://192.168.100.104:8120"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100"
                />
                <p className="mt-1 text-[10px] text-zinc-400">
                  Leave blank in browser dev mode; set your backend URL in the desktop app.
                </p>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
