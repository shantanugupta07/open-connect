import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowBigUpDash,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  Palette,
  Settings,
  Shield,
  Sun,
  Volume2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useChatStore } from '../store/useChatStore';
import { useThemeStore, type ChatLayout, type Theme } from '../store/useThemeStore';
import {
  getBrowserNotificationPermission,
  getNotificationPrefs,
  requestNotificationPermission,
  saveNotificationPrefs,
  sendTestNotification,
  type NotificationMode,
  type NotificationPrefs,
} from '../utils/notifications';

export function SettingsModal({
  open,
  onClose,
  chatLayout,
  onChangeLayout,
}: {
  open: boolean;
  onClose: () => void;
  chatLayout: ChatLayout;
  onChangeLayout: (layout: ChatLayout) => void;
}) {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const updateTokens = useChatStore((s) => s.updateTokens);

  const [tab, setTab] = useState<'appearance' | 'notifications' | 'security'>('appearance');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => getNotificationPrefs());
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [testNotice, setTestNotice] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError(null);
      setSuccess(null);
      setTestNotice(null);
      setShowCurrent(false);
      setShowNew(false);
    } else {
      setNotifPrefs(getNotificationPrefs());
      setNotifPermission(getBrowserNotificationPermission());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (typeof e.getModifierState === 'function') {
        setCapsLockOn(e.getModifierState('CapsLock'));
      }
    }
    function onPointerOrKeyUp(e: KeyboardEvent | MouseEvent) {
      if (typeof e.getModifierState === 'function') {
        setCapsLockOn(e.getModifierState('CapsLock'));
      }
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onPointerOrKeyUp);
    window.addEventListener('mousedown', onPointerOrKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onPointerOrKeyUp);
      window.removeEventListener('mousedown', onPointerOrKeyUp);
    };
  }, [open, onClose]);

  if (!open) return null;

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your current password.');
      return;
    }

    setSaving(true);
    try {
      const updated = await api.changePassword({ currentPassword, newPassword });
      updateTokens(updated);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password updated — other devices have been signed out.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update password');
    } finally {
      setSaving(false);
    }
  }

  const layoutOptions: { id: ChatLayout; title: string; subtitle: string }[] = [
    {
      id: 'single',
      title: 'Single-side',
      subtitle: 'All messages aligned left (Slack style)',
    },
    {
      id: 'split',
      title: 'Both sides',
      subtitle: 'Your messages on right, others on left (WhatsApp style)',
    },
  ];

  const themeOptions: { id: Theme; label: string; icon: typeof Sun }[] = [
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'light', label: 'Light', icon: Sun },
  ];

  const updateNotifPrefs = (patch: Partial<NotificationPrefs>) => {
    const next = { ...notifPrefs, ...patch };
    setNotifPrefs(next);
    saveNotificationPrefs(next);
  };

  const handleToggleEnabled = async () => {
    const nextEnabled = !notifPrefs.enabled;
    updateNotifPrefs({ enabled: nextEnabled });
    if (nextEnabled) {
      const perm = await requestNotificationPermission();
      setNotifPermission(perm);
    }
  };

  const handleSendTest = async () => {
    setTestNotice(null);
    const result = await sendTestNotification();
    setNotifPermission(getBrowserNotificationPermission());
    if (result === 'sent') {
      setTestNotice('Test notification sent.');
    } else if (result === 'denied') {
      setTestNotice('Blocked by browser — allow notifications in your browser site settings.');
    } else {
      setTestNotice('OS notifications are not supported in this environment.');
    }
  };

  const notifModeOptions: { id: NotificationMode; title: string; subtitle: string }[] = [
    {
      id: 'mentions',
      title: 'DMs & @mentions only',
      subtitle: 'Recommended — alerts for direct messages, @mentions, calls, and P2P files',
    },
    {
      id: 'all',
      title: 'All messages',
      subtitle: 'Notify for every new message in all channels when unfocused',
    },
    {
      id: 'dnd',
      title: 'Do Not Disturb',
      subtitle: 'Mute all desktop banners and notification chimes',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-white/[0.08] dark:bg-[#1A1C23]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/80 px-5 py-4 dark:border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
              <Settings className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Settings</h2>
              <p className="text-[11px] text-zinc-500">Preferences &amp; account security</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="border-b border-zinc-200/80 px-5 py-2.5 dark:border-white/[0.07]">
          <div className="grid grid-cols-3 rounded-xl bg-zinc-100 p-1 text-xs font-medium dark:bg-[#111216]">
            <button
              type="button"
              onClick={() => setTab('appearance')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                tab === 'appearance'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-[#22242E] dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>Appearance</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('notifications')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                tab === 'notifications'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-[#22242E] dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              <span>Notifications</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('security')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                tab === 'security'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-[#22242E] dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Security</span>
            </button>
          </div>
        </div>

        {/* Body */}
        {tab === 'appearance' ? (
          <div className="space-y-6 p-5">
            {/* Chat Layout */}
            <div>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Chat Layout
              </h3>
              <div className="grid grid-cols-2 gap-3">
                {layoutOptions.map((opt) => {
                  const selected = chatLayout === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeLayout(opt.id)}
                      className={`relative flex flex-col rounded-xl border p-3 text-left transition ${
                        selected
                          ? 'border-indigo-500 bg-indigo-500/8 ring-2 ring-indigo-500/20 dark:bg-indigo-500/12'
                          : 'border-zinc-200 bg-zinc-50/70 hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#111216] dark:hover:border-white/[0.15]'
                      }`}
                    >
                      {selected && (
                        <span className="absolute top-2.5 right-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-white">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}

                      <div className="mb-3 flex h-16 flex-col justify-center gap-1.5 rounded-lg border border-zinc-200/80 bg-white p-2 dark:border-white/[0.06] dark:bg-[#16171C]">
                        {opt.id === 'single' ? (
                          <>
                            <div className="flex items-center gap-1.5">
                              <span className="h-3 w-3 shrink-0 rounded-full bg-emerald-500/70" />
                              <span className="h-2 w-20 rounded-full bg-zinc-300 dark:bg-zinc-600" />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="h-3 w-3 shrink-0 rounded-full bg-indigo-500/80" />
                              <span className="h-2 w-16 rounded-full bg-indigo-400/70" />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="h-3 w-3 shrink-0 rounded-full bg-emerald-500/70" />
                              <span className="h-2 w-24 rounded-full bg-zinc-300 dark:bg-zinc-600" />
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex justify-start">
                              <span className="h-3 w-16 rounded-lg rounded-tl-xs bg-zinc-200 dark:bg-zinc-700" />
                            </div>
                            <div className="flex justify-end">
                              <span className="h-3 w-14 rounded-lg rounded-tr-xs bg-indigo-500" />
                            </div>
                            <div className="flex justify-start">
                              <span className="h-3 w-20 rounded-lg rounded-tl-xs bg-zinc-200 dark:bg-zinc-700" />
                            </div>
                          </>
                        )}
                      </div>

                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{opt.title}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">{opt.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Theme */}
            <div>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Theme
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {themeOptions.map(({ id, label, icon: Icon }) => {
                  const selected = theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTheme(id)}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium transition ${
                        selected
                          ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 ring-2 ring-indigo-500/20 dark:text-indigo-300'
                          : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-white/[0.08] dark:text-zinc-400 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : tab === 'notifications' ? (
          <div className="space-y-5 p-5">
            {notifPermission === 'denied' && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                <BellOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Browser notifications are blocked for this site. Enable them in your browser&apos;s site settings to
                  see OS banners.
                </span>
              </div>
            )}

            {/* Toggles */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#111216]">
                <div className="flex items-center gap-2.5">
                  <Bell className="h-4 w-4 text-indigo-500" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Desktop notifications</div>
                    <div className="text-[11px] text-zinc-500">Show OS banners when the app is unfocused</div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={notifPrefs.enabled}
                  onClick={() => void handleToggleEnabled()}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                    notifPrefs.enabled ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition ${
                      notifPrefs.enabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#111216]">
                <div className="flex items-center gap-2.5">
                  <Volume2 className="h-4 w-4 text-indigo-500" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Notification chime</div>
                    <div className="text-[11px] text-zinc-500">Play a gentle sound for new alerts</div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={notifPrefs.soundEnabled}
                  disabled={!notifPrefs.enabled}
                  onClick={() => updateNotifPrefs({ soundEnabled: !notifPrefs.soundEnabled })}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-40 ${
                    notifPrefs.soundEnabled ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition ${
                      notifPrefs.soundEnabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Notification Mode */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Notify me about</h3>
              <div className="space-y-2">
                {notifModeOptions.map((opt) => {
                  const selected = notifPrefs.mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!notifPrefs.enabled}
                      onClick={() => updateNotifPrefs({ mode: opt.id })}
                      className={`flex w-full items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition disabled:opacity-40 ${
                        selected
                          ? 'border-indigo-500 bg-indigo-500/8 ring-2 ring-indigo-500/20 dark:bg-indigo-500/12'
                          : 'border-zinc-200 bg-zinc-50/70 hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#111216] dark:hover:border-white/[0.15]'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{opt.title}</div>
                        <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">{opt.subtitle}</div>
                      </div>
                      {selected && (
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Test Notification */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-zinc-500">
                {testNotice ?? 'Verify OS banners & chime work on this device.'}
              </div>
              <button
                type="button"
                onClick={() => void handleSendTest()}
                className="shrink-0 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 dark:border-white/[0.12] dark:bg-[#22242E] dark:text-zinc-200 dark:hover:bg-white/[0.08]"
              >
                Send test
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePasswordSubmit} className="space-y-4 p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Change Password</h3>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Changing your password signs out all other logged-in devices.
                </p>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide transition ${
                  capsLockOn
                    ? 'border-amber-500/35 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-zinc-200/80 bg-zinc-100 text-zinc-500 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-zinc-400'
                }`}
              >
                <ArrowBigUpDash className="h-3 w-3" />
                {capsLockOn ? 'Caps: ON' : 'Caps: OFF'}
              </span>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Current password
              </label>
              <div className="flex items-center rounded-xl border border-zinc-300 bg-white pr-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216]">
                <input
                  type={showCurrent ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full bg-transparent px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((v) => !v)}
                  className="rounded p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                New password
              </label>
              <div className="flex items-center rounded-xl border border-zinc-300 bg-white pr-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216]">
                <input
                  type={showNew ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full bg-transparent px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-600"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  className="rounded p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Confirm new password
              </label>
              <input
                type={showNew ? 'text' : 'password'}
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-white/[0.1] dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-600"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
                {error}
              </div>
            )}

            {success && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{success}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Update Password
            </button>
          </form>
        )}

        {/* Footer */}
        <div className="flex justify-end border-t border-zinc-200/80 bg-zinc-50/80 px-5 py-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-zinc-200/80 px-4 py-1.5 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-300/80 dark:bg-white/[0.08] dark:text-zinc-200 dark:hover:bg-white/[0.14]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
