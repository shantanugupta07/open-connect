import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { AtSign, FileText, Loader2, Paperclip, SendHorizontal, Smile, UploadCloud, Users, X } from 'lucide-react';
import { api, ApiError, MAX_FILE_SIZE_BYTES, sha256Hex } from '../api/client';
import type { Attachment, ChannelMember } from '../api/types';
import { useChatStore } from '../store/useChatStore';
import { getAvatarGradient, getInitials } from '../utils/avatar';
import { EmojiPicker } from './EmojiPicker';

const EMPTY_MEMBERS: ChannelMember[] = [];

function formatShortBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface MentionOption {
  id: string;
  handle: string;
  label: string;
  isGlobal?: boolean;
}

export function Composer({ channelId, channelName }: { channelId: string; channelName: string }) {
  const sendMessage = useChatStore((s) => s.sendMessage);
  const sendTyping = useChatStore((s) => s.sendTyping);
  const membersByChannel = useChatStore((s) => s.membersByChannel);
  const members = membersByChannel[channelId] ?? EMPTY_MEMBERS;
  const currentUser = useChatStore((s) => s.user);

  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  // @Mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number>(0);
  const [mentionIdx, setMentionIdx] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const mentionOptions = useMemo<MentionOption[]>(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const list: MentionOption[] = members
      .filter((m) => m.userId !== currentUser?.id)
      .filter((m) => m.username.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q))
      .map((m) => ({ id: m.userId, handle: m.username, label: m.displayName }));

    if ('everyone'.includes(q)) {
      list.push({ id: '__everyone__', handle: 'everyone', label: 'Notify everyone in this channel', isGlobal: true });
    }
    return list.slice(0, 6);
  }, [mentionQuery, members, currentUser?.id]);

  function detectMention(value: string, caret: number) {
    const before = value.slice(0, caret);
    const match = before.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
    if (match) {
      const start = caret - match[1].length - 1;
      setMentionQuery(match[1]);
      setMentionStart(start);
      setMentionIdx(0);
    } else {
      setMentionQuery(null);
    }
  }

  function insertMention(option: MentionOption) {
    const el = textareaRef.current;
    const caret = el?.selectionStart ?? body.length;
    const prefix = body.slice(0, mentionStart);
    const suffix = body.slice(caret);
    const inserted = `@${option.handle} `;
    const next = prefix + inserted + suffix;
    setBody(next);
    setMentionQuery(null);
    window.requestAnimationFrame(() => {
      if (el) {
        const pos = prefix.length + inserted.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  }

  function insertEmoji(emoji: string) {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    const next = body.slice(0, start) + emoji + body.slice(end);
    setBody(next);
    window.requestAnimationFrame(() => {
      if (el) {
        const pos = start + emoji.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  }

  async function processFiles(files: FileList | File[]) {
    setError(null);
    const list = Array.from(files);
    if (attachments.length + list.length > 5) {
      setError('Maximum 5 attachments per message.');
      return;
    }

    setUploading(true);
    try {
      const uploaded: Attachment[] = [];
      for (const file of list) {
        if (file.size <= 0) {
          setError(`"${file.name}" is empty.`);
          continue;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
          setError(`"${file.name}" exceeds the 5 MB limit.`);
          continue;
        }
        const sha256 = await sha256Hex(file);
        const presign = await api.presignUpload({
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          sha256,
        });
        await api.uploadToStorage(presign.uploadUrl, file);
        const completed = await api.completeUpload(presign.attachmentId);
        uploaded.push(completed);
      }
      if (uploaded.length > 0) {
        setAttachments((prev) => [...prev, ...uploaded]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleSend() {
    if (uploading) return;
    if (!body.trim() && attachments.length === 0) return;
    sendMessage(channelId, body, attachments);
    setBody('');
    setAttachments([]);
    setMentionQuery(null);
    setError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (mentionOptions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIdx((i) => (i + 1) % mentionOptions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIdx((i) => (i - 1 + mentionOptions.length) % mentionOptions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(mentionOptions[mentionIdx] ?? mentionOptions[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleInputChange(value: string, caret: number) {
    setBody(value);
    sendTyping(channelId);
    detectMention(value, caret);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 144) + 'px';
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className="relative px-5 pt-1 pb-4"
    >
      {/* @Mention Autocomplete Popover */}
      {mentionOptions.length > 0 && (
        <div className="absolute right-5 bottom-full left-5 z-30 mb-1 max-w-sm overflow-hidden rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-2xl dark:border-white/[0.1] dark:bg-[#1E2029]">
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Mention someone
          </div>
          {mentionOptions.map((opt, idx) => (
            <button
              key={opt.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(opt);
              }}
              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                idx === mentionIdx
                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/[0.06]'
              }`}
            >
              {opt.isGlobal ? (
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  <Users className="h-3.5 w-3.5" />
                </div>
              ) : (
                <div
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(
                    opt.id
                  )}`}
                >
                  {getInitials(opt.label)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{opt.isGlobal ? '@everyone' : opt.label}</div>
                <div className="truncate text-[10.5px] text-zinc-500">
                  {opt.isGlobal ? opt.label : `@${opt.handle}`}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Emoji Picker Popover */}
      {showEmojiPicker && (
        <div className="absolute bottom-full left-5 z-40 mb-2">
          <EmojiPicker onSelect={insertEmoji} onClose={() => setShowEmojiPicker(false)} />
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-x-5 inset-y-1 z-20 flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-indigo-500 bg-indigo-500/10 text-xs font-medium text-indigo-600 backdrop-blur-xs dark:text-indigo-300">
          <UploadCloud className="h-5 w-5" />
          <span>Drop documents to attach (up to 5 MB)</span>
        </div>
      )}

      {error && (
        <div className="mb-2 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-zinc-200 bg-zinc-50/90 shadow-xs transition focus-within:border-indigo-500/60 focus-within:bg-white focus-within:ring-4 focus-within:ring-indigo-500/10 dark:border-white/[0.08] dark:bg-[#1C1E26] dark:focus-within:border-indigo-500/50 dark:focus-within:bg-[#1E2029]">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-zinc-200/70 px-3.5 py-2.5 dark:border-white/[0.06]">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 shadow-2xs dark:border-white/[0.08] dark:bg-[#16171C] dark:text-zinc-200"
              >
                <FileText className="h-3.5 w-3.5 text-indigo-500" />
                <span className="max-w-[160px] truncate font-medium">{att.filename}</span>
                <span className="text-[10px] text-zinc-400">{formatShortBytes(att.sizeBytes)}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/[0.08] dark:hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-end gap-1.5 px-3 py-2.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void processFiles(e.target.files);
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            title="Attach document (max 5 MB)"
            className="mb-0.5 rounded-xl p-2 text-zinc-500 transition hover:bg-zinc-200/70 hover:text-zinc-900 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin text-indigo-500" /> : <Paperclip className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowEmojiPicker((v) => !v)}
            title="Insert emoji"
            className={`mb-0.5 rounded-xl p-2 transition ${
              showEmojiPicker
                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100'
            }`}
          >
            <Smile className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? body.length;
              const prefix = body.slice(0, start);
              const needsSpace = prefix.length > 0 && !prefix.endsWith(' ');
              const insert = (needsSpace ? ' ' : '') + '@';
              const next = prefix + insert + body.slice(start);
              const pos = prefix.length + insert.length;
              setBody(next);
              detectMention(next, pos);
              window.requestAnimationFrame(() => {
                if (el) {
                  el.focus();
                  el.setSelectionRange(pos, pos);
                }
              });
            }}
            title="Mention someone (@)"
            className="mb-0.5 rounded-xl p-2 text-zinc-500 transition hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
          >
            <AtSign className="h-4 w-4" />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={body}
            onChange={(e) => handleInputChange(e.target.value, e.target.selectionStart)}
            onKeyDown={handleKeyDown}
            placeholder={`Message ${channelName}... type @ to mention`}
            className="max-h-36 flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />

          <button
            type="button"
            onClick={handleSend}
            disabled={uploading || (!body.trim() && attachments.length === 0)}
            title="Send message (Enter)"
            className="mb-0.5 flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-500 disabled:bg-zinc-200 disabled:text-zinc-400 disabled:shadow-none dark:disabled:bg-white/[0.06] dark:disabled:text-zinc-600"
          >
            <SendHorizontal className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-1.5 flex items-center justify-between px-1 text-[10.5px] text-zinc-400 dark:text-zinc-500">
        <span>Type @ to mention · Drop docs up to 5 MB</span>
        <span>
          <kbd className="font-medium text-zinc-500 dark:text-zinc-400">Enter</kbd> to send ·{' '}
          <kbd className="font-medium text-zinc-500 dark:text-zinc-400">Shift + Enter</kbd> new line
        </span>
      </div>
    </div>
  );
}
