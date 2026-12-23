export type ChannelType = 'DM' | 'GROUP' | 'PUBLIC' | 'PRIVATE';
export type ChannelRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type AttachmentStatus = 'PENDING' | 'READY' | 'ATTACHED';

export interface User {
  id: string;
  username: string;
  email: string;
  displayName: string;
  avatarKey: string | null;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string;
  user: User;
}

export interface WsTicketResponse {
  ticket: string;
  expiresInSeconds: number;
}

export interface ChannelSummary {
  id: string;
  type: ChannelType;
  name: string | null;
  description: string | null;
  createdBy: string;
  unreadCount: number;
  archived?: boolean;
  dmPeer: UserSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelMember {
  userId: string;
  username: string;
  displayName: string;
  avatarKey: string | null;
  role: ChannelRole;
  online: boolean;
  joinedAt: string;
}

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarKey: string | null;
  online: boolean;
}

export interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  status: AttachmentStatus;
  createdAt: string;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
}

export interface Message {
  id: string;
  channelId: string;
  senderId: string;
  clientMsgId: string;
  threadRootId: string | null;
  body: string | null;
  attachments: Attachment[];
  reactions?: ReactionSummary[];
  editedAt: string | null;
  createdAt: string;
  /** Client-only optimistic state */
  pending?: boolean;
}

export interface MessagePage {
  items: Message[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PresignUploadResponse {
  attachmentId: string;
  uploadUrl: string;
  expiresInSeconds: number;
}

export interface DownloadUrlResponse {
  attachmentId: string;
  filename: string;
  downloadUrl: string;
  expiresInSeconds: number;
}

export type CallMediaType = 'AUDIO' | 'VIDEO';

export interface CallPeerInfo {
  id: string;
  username: string;
  displayName: string;
}

export interface RoomParticipantInfo {
  userId: string;
  username: string;
  displayName: string;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
}

export interface ActiveRoomSummary {
  channelId: string;
  roomId: string;
  participantCount: number;
  mediaType: CallMediaType;
}

export type WsIncomingEvent =
  | { type: 'msg.ack'; clientMsgId: string; messageId: string; channelId: string; createdAt: string }
  | { type: 'msg.new'; message: Message }
  | { type: 'msg.updated'; messageId: string; channelId: string; body: string; editedAt: string }
  | { type: 'msg.deleted'; messageId: string; channelId: string }
  | { type: 'typing'; channelId: string; userId: string; expiresAt: string }
  | { type: 'presence.update'; userId: string; status: 'ONLINE' | 'OFFLINE'; lastSeenAt: string | null }
  | { type: 'error'; code: string; message: string; refClientMsgId: string | null }
  | { type: 'pong'; serverTime: string }
  | { type: 'channel.sync'; channelId: string; action: 'ADDED' | 'REMOVED' }
  | { type: 'reaction.updated'; messageId: string; channelId: string; reactions: ReactionSummary[] }
  | { type: 'call.ringing'; callId: string; channelId: string; callee: CallPeerInfo; mediaType?: CallMediaType }
  | { type: 'call.incoming'; callId: string; channelId: string; caller: CallPeerInfo; mediaType?: CallMediaType }
  | { type: 'call.accepted'; callId: string; channelId: string }
  | { type: 'call.handled'; callId: string }
  | { type: 'call.offer'; callId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'call.answer'; callId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'call.ice'; callId: string; candidate: RTCIceCandidateInit }
  | { type: 'call.media'; callId: string; videoEnabled: boolean; screenSharing: boolean }
  | { type: 'call.control.request'; callId: string }
  | { type: 'call.control.grant'; callId: string; granted: boolean }
  | { type: 'call.control.revoke'; callId: string; reason: string }
  | { type: 'call.ended'; callId: string; channelId: string | null; reason: string }
  | {
      type: 'call.escalated';
      oldCallId: string;
      newChannelId: string;
      newChannelName: string;
      roomId: string;
      mediaType: CallMediaType;
      invitedUser: CallPeerInfo;
    }
  | {
      type: 'room.state';
      roomId: string;
      channelId: string;
      channelName: string;
      mediaType: CallMediaType;
      participants: RoomParticipantInfo[];
    }
  | { type: 'room.participant.joined'; roomId: string; channelId: string; participant: RoomParticipantInfo }
  | { type: 'room.participant.left'; roomId: string; channelId: string; userId: string }
  | {
      type: 'room.media';
      roomId: string;
      channelId: string;
      userId: string;
      muted: boolean;
      videoEnabled: boolean;
      screenSharing: boolean;
    }
  | {
      type: 'room.active';
      channelId: string;
      roomId: string;
      participantCount: number;
      mediaType: CallMediaType;
    }
  | {
      type: 'room.invite';
      roomId: string;
      channelId: string;
      channelName: string;
      inviter: CallPeerInfo;
      mediaType: CallMediaType;
    }
  | { type: 'room.offer'; roomId: string; channelId: string; fromUserId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'room.answer'; roomId: string; channelId: string; fromUserId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'room.ice'; roomId: string; channelId: string; fromUserId: string; candidate: RTCIceCandidateInit }
  | {
      type: 'p2p.pending';
      transferId: string;
      channelId: string;
      receiver: CallPeerInfo;
      fileName: string;
      fileSize: number;
      mimeType: string;
    }
  | {
      type: 'p2p.incoming';
      transferId: string;
      channelId: string;
      sender: CallPeerInfo;
      fileName: string;
      fileSize: number;
      mimeType: string;
    }
  | { type: 'p2p.accepted'; transferId: string }
  | { type: 'p2p.handled'; transferId: string }
  | { type: 'p2p.sdp.offer'; transferId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'p2p.sdp.answer'; transferId: string; sdp: RTCSessionDescriptionInit }
  | { type: 'p2p.ice'; transferId: string; candidate: RTCIceCandidateInit }
  | { type: 'p2p.ended'; transferId: string; reason: string };
