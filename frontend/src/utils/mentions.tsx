import type { ReactNode } from 'react';

const MENTION_REGEX = /(@[a-zA-Z0-9._-]+)/g;

export function messageMentionsUser(body: string | null | undefined, username: string | undefined): boolean {
  if (!body || !username) return false;
  const lower = body.toLowerCase();
  const target = `@${username.toLowerCase()}`;
  const regex = new RegExp(`(^|\\s)(${escapeRegex(target)}|@everyone|@channel)(?=$|\\s|[.,!?:;)])`, 'i');
  return regex.test(lower);
}

export function renderMessageWithMentions(
  body: string,
  currentUsername: string | undefined,
  memberUsernames: Set<string>,
  onIndigoBubble = false
): ReactNode[] {
  const parts = body.split(MENTION_REGEX);
  const myLower = currentUsername?.toLowerCase();

  return parts.map((part, idx) => {
    if (!part.startsWith('@') || part.length < 2) {
      return part;
    }
    const handle = part.slice(1).toLowerCase();
    const isGlobal = handle === 'everyone' || handle === 'channel';
    const isMe = myLower !== undefined && handle === myLower;
    const isKnown = isGlobal || isMe || memberUsernames.has(handle);

    if (!isKnown) {
      return part;
    }

    const pillClass = onIndigoBubble
      ? isMe || isGlobal
        ? 'bg-white/25 text-white font-semibold'
        : 'bg-white/15 text-indigo-50 font-medium'
      : isMe || isGlobal
        ? 'bg-amber-500/20 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300 font-semibold'
        : 'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-300 font-medium';

    return (
      <span key={idx} className={`inline-block rounded-md px-1 py-0.25 ${pillClass}`}>
        {part}
      </span>
    );
  });
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
