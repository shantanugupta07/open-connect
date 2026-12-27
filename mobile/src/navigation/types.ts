export type MainTabParamList = {
  Chats: undefined;
  Channels: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  MainTabs: undefined;
  Chat: { channelId: string; title: string };
  NewConversation: { initialTab?: 'dm' | 'channel' } | undefined;
};
