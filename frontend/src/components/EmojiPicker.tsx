import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '🔥'];

interface EmojiEntry {
  char: string;
  keywords: string;
}

const CATEGORIES: { id: string; label: string; icon: string; emojis: EmojiEntry[] }[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emojis: [
      { char: '😀', keywords: 'grinning happy smile' },
      { char: '😄', keywords: 'smile happy joy' },
      { char: '😁', keywords: 'grin beam' },
      { char: '😂', keywords: 'laugh lol tears joy' },
      { char: '🤣', keywords: 'rofl laugh' },
      { char: '😊', keywords: 'blush warm smile' },
      { char: '😉', keywords: 'wink' },
      { char: '😍', keywords: 'heart eyes love' },
      { char: '🥳', keywords: 'party celebrate' },
      { char: '😎', keywords: 'cool sunglasses' },
      { char: '🤔', keywords: 'thinking hmm' },
      { char: '😮', keywords: 'wow surprised' },
      { char: '😢', keywords: 'sad cry' },
      { char: '😅', keywords: 'sweat nervous relief' },
      { char: '🙏', keywords: 'thanks please pray' },
      { char: '🫡', keywords: 'salute respect' },
      { char: '🤯', keywords: 'mind blown shocked' },
      { char: '😴', keywords: 'sleep tired' },
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    icon: '👍',
    emojis: [
      { char: '👍', keywords: 'thumbs up yes ok approve' },
      { char: '👎', keywords: 'thumbs down no' },
      { char: '👏', keywords: 'clap applause bravo' },
      { char: '🙌', keywords: 'hooray hands up' },
      { char: '🤝', keywords: 'handshake deal agree' },
      { char: '👌', keywords: 'ok perfect' },
      { char: '✌️', keywords: 'peace victory' },
      { char: '🤞', keywords: 'fingers crossed luck' },
      { char: '💪', keywords: 'strong muscle' },
      { char: '👋', keywords: 'wave hello hi bye' },
      { char: '👀', keywords: 'eyes looking review' },
      { char: '🫶', keywords: 'heart hands love' },
    ],
  },
  {
    id: 'celebrate',
    label: 'Celebrate',
    icon: '🎉',
    emojis: [
      { char: '🎉', keywords: 'party tada celebrate' },
      { char: '🚀', keywords: 'rocket launch ship deploy' },
      { char: '🔥', keywords: 'fire lit hot' },
      { char: '✨', keywords: 'sparkles magic shine' },
      { char: '💯', keywords: '100 hundred perfect' },
      { char: '🏆', keywords: 'trophy win award' },
      { char: '❤️', keywords: 'red heart love' },
      { char: '💙', keywords: 'blue heart' },
      { char: '💚', keywords: 'green heart' },
      { char: '⭐', keywords: 'star favorite' },
      { char: '🎯', keywords: 'target bullseye goal' },
      { char: '💡', keywords: 'idea bulb' },
    ],
  },
  {
    id: 'work',
    label: 'Work & Tech',
    icon: '💻',
    emojis: [
      { char: '💻', keywords: 'laptop code computer' },
      { char: '🐛', keywords: 'bug issue debug' },
      { char: '🔧', keywords: 'wrench fix tool' },
      { char: '⚡', keywords: 'zap fast lightning' },
      { char: '📦', keywords: 'package release box' },
      { char: '📄', keywords: 'document file page' },
      { char: '📌', keywords: 'pin important' },
      { char: '📅', keywords: 'calendar schedule date' },
      { char: '⏰', keywords: 'alarm clock time' },
      { char: '🔒', keywords: 'lock security private' },
      { char: '☕', keywords: 'coffee break' },
      { char: '📝', keywords: 'memo note write' },
    ],
  },
  {
    id: 'symbols',
    label: 'Symbols',
    icon: '✅',
    emojis: [
      { char: '✅', keywords: 'check done complete yes' },
      { char: '❌', keywords: 'cross no wrong fail' },
      { char: '⚠️', keywords: 'warning alert caution' },
      { char: '❓', keywords: 'question help' },
      { char: '❗', keywords: 'exclamation important' },
      { char: '➕', keywords: 'plus add' },
      { char: '🔄', keywords: 'sync refresh reload' },
      { char: '➡️', keywords: 'arrow right next' },
    ],
  },
];

const ALL_EMOJIS = CATEGORIES.flatMap((c) => c.emojis);

export function EmojiPicker({
  onSelect,
  onClose,
  align = 'left',
}: {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  align?: 'left' | 'right';
}) {
  const [category, setCategory] = useState(CATEGORIES[0].id);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [onClose]);

  const trimmed = query.trim().toLowerCase();
  const visible = trimmed
    ? ALL_EMOJIS.filter((e) => e.keywords.includes(trimmed) || e.char === trimmed)
    : (CATEGORIES.find((c) => c.id === category)?.emojis ?? []);

  return (
    <div
      ref={ref}
      className={`z-40 w-64 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#1E2029] ${
        align === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      <div className="flex items-center gap-1.5 border-b border-zinc-200/80 px-2.5 py-2 dark:border-white/[0.07]">
        <Search className="h-3.5 w-3.5 text-zinc-400" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search emoji..."
          className="w-full bg-transparent text-xs text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
      </div>

      {!trimmed && (
        <div className="flex items-center justify-around border-b border-zinc-200/70 px-1 py-1 dark:border-white/[0.06]">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              title={c.label}
              onClick={() => setCategory(c.id)}
              className={`rounded-lg px-2 py-1 text-sm transition ${
                category === c.id
                  ? 'bg-indigo-500/15'
                  : 'opacity-65 hover:bg-zinc-100 hover:opacity-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              {c.icon}
            </button>
          ))}
        </div>
      )}

      <div className="grid max-h-48 grid-cols-6 gap-1 overflow-y-auto p-2">
        {visible.map((e) => (
          <button
            key={e.char}
            type="button"
            onClick={() => {
              onSelect(e.char);
              onClose();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg transition hover:scale-110 hover:bg-zinc-100 dark:hover:bg-white/[0.08]"
          >
            {e.char}
          </button>
        ))}
        {visible.length === 0 && (
          <div className="col-span-6 py-6 text-center text-xs text-zinc-400">No matching emojis</div>
        )}
      </div>
    </div>
  );
}
