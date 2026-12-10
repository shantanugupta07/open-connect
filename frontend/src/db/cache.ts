import Dexie, { type Table } from 'dexie';
import type { ChannelSummary, Message } from '../api/types';

class OpenConnectDb extends Dexie {
  channels!: Table<ChannelSummary, string>;
  messages!: Table<Message, string>;

  constructor() {
    super('open_connect_cache_v1');
    this.version(1).stores({
      channels: 'id, updatedAt',
      messages: 'id, channelId, [channelId+id]',
    });
  }
}

export const localDb = new OpenConnectDb();

export async function cacheChannels(channels: ChannelSummary[]) {
  try {
    await localDb.channels.bulkPut(channels);
  } catch {
    // IndexedDB unavailable (e.g. private browsing)
  }
}

export async function readCachedChannels(): Promise<ChannelSummary[]> {
  try {
    return await localDb.channels.orderBy('updatedAt').reverse().toArray();
  } catch {
    return [];
  }
}

export async function cacheMessages(messages: Message[]) {
  try {
    await localDb.messages.bulkPut(messages.filter((m) => !m.pending));
  } catch {
    // ignore
  }
}

export async function readCachedMessages(channelId: string): Promise<Message[]> {
  try {
    return await localDb.messages
      .where('[channelId+id]')
      .between([channelId, Dexie.minKey], [channelId, Dexie.maxKey])
      .toArray();
  } catch {
    return [];
  }
}

export async function deleteCachedMessage(messageId: string) {
  try {
    await localDb.messages.delete(messageId);
  } catch {
    // ignore
  }
}

export async function deleteCachedChannelData(channelId: string) {
  try {
    await Promise.all([
      localDb.channels.delete(channelId),
      localDb.messages.where('channelId').equals(channelId).delete(),
    ]);
  } catch {
    // ignore
  }
}

export async function clearLocalCache() {
  try {
    await Promise.all([localDb.channels.clear(), localDb.messages.clear()]);
  } catch {
    // ignore
  }
}
