import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { handleChatEvents } from './chat.handler';
import { emitBambupediaMembers, handleBambupediaEvents, startBambupediaEcosystemInfo, startBambupediaTips } from './bambupedia.handler';
import { handleTicketEvents } from './ticket.handler';
import { setupGameSocket } from '../games/sockets/gameSocket';
import { prisma } from '../utils/prisma';
import { pushNotificationService, PushDispatchPayload } from '../services/pushNotification.service';
import { normalizeAndValidateSdp } from '../utils/sdp';
import crypto from 'crypto';

export interface ActiveCallSession {
  callId: string;
  callerId: string;
  callerName: string;
  recipientId: string;
  roomId?: string;
  isVideo: boolean;
  status: 'ringing' | 'accepted' | 'rejected' | 'missed' | 'expired';
  signal?: any;
  iceCandidates: any[];
  createdAt: number;
  expiresAt: number;
  answeredAt?: number;
  endedAt?: number;
  timeoutHandle?: ReturnType<typeof setTimeout>;
}

export const CALL_RING_TTL_MS = 60_000;
let activeIoInstance: Server | null = null;

export function getActiveIo(): Server | null {
  return activeIoInstance;
}

export class CallNotificationTracker {
  private sessions = new Map<string, ActiveCallSession>();

  public startCall(params: {
    callId: string;
    callerId: string;
    callerName: string;
    recipientId: string;
    roomId?: string;
    isVideo: boolean;
    signal?: any;
  }): PushDispatchPayload {
    const now = Date.now();
    if (this.sessions.size > 1000) {
      for (const [k, s] of this.sessions.entries()) {
        if (now - s.createdAt > 10 * 60_000) this.sessions.delete(k);
      }
    }

    const existing = this.sessions.get(params.callId);
    if (existing?.timeoutHandle) {
      clearTimeout(existing.timeoutHandle);
    }

    const session: ActiveCallSession = {
      callId: params.callId,
      callerId: params.callerId,
      callerName: params.callerName,
      recipientId: params.recipientId,
      roomId: params.roomId,
      isVideo: params.isVideo,
      status: 'ringing',
      signal: params.signal,
      iceCandidates: [],
      createdAt: now,
      expiresAt: now + CALL_RING_TTL_MS,
    };

    const timer = setTimeout(() => {
      const s = this.sessions.get(params.callId);
      if (s && s.status === 'ringing') {
        s.status = 'expired';
        s.endedAt = Date.now();
        console.info('[Call] Lifecycle', {
          event: 'call_expired',
          callId: s.callId,
          callType: s.isVideo ? 'video' : 'voice',
          recipientUserId: s.recipientId,
          call_created_at: new Date(s.createdAt).toISOString(),
          call_ended_at: new Date(s.endedAt).toISOString(),
        });
      }
    }, CALL_RING_TTL_MS + 1_000);
    if (typeof (timer as any).unref === 'function') {
      (timer as any).unref();
    }
    session.timeoutHandle = timer;

    this.sessions.set(params.callId, session);

    console.info('[Call] Lifecycle', {
      event: 'call_created',
      callId: session.callId,
      callType: session.isVideo ? 'video' : 'voice',
      recipientUserId: session.recipientId,
      call_created_at: new Date(session.createdAt).toISOString(),
    });

    const query = new URLSearchParams({
      isCaller: 'false',
      callId: params.callId,
      isVideo: params.isVideo ? 'true' : 'false',
      name: params.callerName,
      ...(params.roomId ? { roomId: params.roomId } : {}),
    });

    const ttlSeconds = Math.ceil(CALL_RING_TTL_MS / 1000);
    const expirationEpochSec = Math.floor((now + CALL_RING_TTL_MS) / 1000);

    return {
      recipientUserId: params.recipientId,
      actorUserId: params.callerId,
      roomId: params.roomId,
      channelId: 'ngopi_calls',
      priority: 'high',
      ttlSeconds,
      expirationEpochSec,
      collapseKey: `call:${params.callId}`,
      categoryId: 'ngopi_incoming_call',
      interruptionLevel: 'time-sensitive',
      contentAvailable: true,
      mutableContent: true,
      callId: params.callId,
      callCreatedAt: now,
      maxRetries: 1,
      title: params.isVideo ? 'Panggilan video masuk' : 'Panggilan suara masuk',
      body: params.isVideo
        ? `${params.callerName} mengajak kamu melakukan video call`
        : `${params.callerName} sedang menelepon kamu`,
      titleEn: params.isVideo ? 'Incoming Video Call' : 'Incoming Voice Call',
      bodyEn: params.isVideo
        ? `${params.callerName} is inviting you to a video call`
        : `${params.callerName} is calling you`,
      data: {
        routePath: `/call/${params.callerId}?${query.toString()}`,
        type: params.isVideo ? 'incoming_video_call' : 'incoming_voice_call',
        callId: params.callId,
        senderId: params.callerId,
        callerId: params.callerId,
        callerName: params.callerName,
        isVideo: params.isVideo,
        roomId: params.roomId,
        callCreatedAt: now,
        expiresAt: session.expiresAt,
      },
      dedupKey: `call:${params.callId}`,
    };
  }

  public addIceCandidate(callId?: string, candidate?: any): void {
    if (!callId || !candidate) return;
    const session = this.sessions.get(callId);
    if (session && session.status === 'ringing' && session.iceCandidates.length < 30) {
      session.iceCandidates.push(candidate);
    }
  }

  public getIncomingCallForRecipient(callId: string, recipientId: string) {
    const session = this.sessions.get(callId);
    if (!session || session.recipientId !== recipientId) return null;
    if (session.status === 'ringing' && Date.now() > session.expiresAt) {
      session.status = 'expired';
    }
    return {
      callId: session.callId,
      callerId: session.callerId,
      callerName: session.callerName,
      roomId: session.roomId,
      isVideo: session.isVideo,
      status: session.status,
      signal: session.signal || null,
      iceCandidates: session.iceCandidates,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    };
  }

  public acceptCall(callId?: string): { session: ActiveCallSession | null; newlyAccepted: boolean } {
    if (!callId) return { session: null, newlyAccepted: false };
    const session = this.sessions.get(callId);
    if (!session) return { session: null, newlyAccepted: false };

    if (session.status === 'accepted') {
      // Idempotent: allow answer_call after POST /accept without failing
      return { session, newlyAccepted: false };
    }

    if (session.status !== 'ringing') return { session: null, newlyAccepted: false };

    if (session.timeoutHandle) {
      clearTimeout(session.timeoutHandle);
      session.timeoutHandle = undefined;
    }

    if (Date.now() > session.expiresAt) {
      session.status = 'expired';
      session.endedAt = Date.now();
      return { session: null, newlyAccepted: false };
    }

    session.status = 'accepted';
    session.answeredAt = Date.now();
    console.info('[Call] Lifecycle', {
      event: 'call_answered',
      callId: session.callId,
      callType: session.isVideo ? 'video' : 'voice',
      recipientUserId: session.recipientId,
      call_created_at: new Date(session.createdAt).toISOString(),
      call_answered_at: new Date(session.answeredAt).toISOString(),
      ring_to_answer_ms: session.answeredAt - session.createdAt,
    });
    return { session, newlyAccepted: true };
  }

  public endCall(params: {
    callId?: string;
    endedByUserId: string;
    reason?: string;
    rejected?: boolean;
  }): PushDispatchPayload | null {
    if (!params.callId) return null;
    const session = this.sessions.get(params.callId);
    if (!session || session.status !== 'ringing') {
      return null;
    }

    if (session.timeoutHandle) {
      clearTimeout(session.timeoutHandle);
      session.timeoutHandle = undefined;
    }

    const now = Date.now();
    session.endedAt = now;

    const isRejected =
      params.rejected === true ||
      params.reason === 'rejected' ||
      params.endedByUserId === session.recipientId;

    if (isRejected) {
      session.status = 'rejected';
      console.info('[Call] Lifecycle', {
        event: 'call_ended',
        status: 'rejected',
        reason: params.reason || 'rejected',
        callId: session.callId,
        callType: session.isVideo ? 'video' : 'voice',
        recipientUserId: session.recipientId,
        call_created_at: new Date(session.createdAt).toISOString(),
        call_ended_at: new Date(now).toISOString(),
      });
      return null;
    }

    session.status = 'missed';
    console.info('[Call] Lifecycle', {
      event: 'call_ended',
      status: 'missed',
      reason: params.reason || 'cancelled',
      callId: session.callId,
      callType: session.isVideo ? 'video' : 'voice',
      recipientUserId: session.recipientId,
      call_created_at: new Date(session.createdAt).toISOString(),
      call_ended_at: new Date(now).toISOString(),
    });
    return {
      recipientUserId: session.recipientId,
      actorUserId: session.callerId,
      roomId: session.roomId,
      channelId: 'ngopi_calls',
      priority: 'default',
      callId: session.callId,
      callCreatedAt: session.createdAt,
      title: session.isVideo ? 'Video call tak terjawab' : 'Panggilan tak terjawab',
      body: session.isVideo
        ? `${session.callerName} mencoba melakukan video call`
        : `${session.callerName} mencoba menelepon kamu`,
      titleEn: session.isVideo ? 'Missed Video Call' : 'Missed Voice Call',
      bodyEn: session.isVideo
        ? `${session.callerName} tried to video call you`
        : `${session.callerName} tried to call you`,
      data: {
        routePath: `/chat/${session.callerId}`,
        type: session.isVideo ? 'missed_video_call' : 'missed_voice_call',
        callId: session.callId,
        senderId: session.callerId,
        callerId: session.callerId,
        roomId: session.roomId,
      },
      dedupKey: `missed:${session.callId}`,
    };
  }

  public getSession(callId: string): ActiveCallSession | undefined {
    return this.sessions.get(callId);
  }
}

export const callNotificationTracker = new CallNotificationTracker();

const JWT_SECRET = process.env.JWT_SECRET || 'supersecret_fallback';
const DEFAULT_ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302'] },
  { urls: ['stun:stun1.l.google.com:19302'] },
  { urls: ['stun:stun2.l.google.com:19302'] },
  { urls: ['stun:stun3.l.google.com:19302'] },
  { urls: ['stun:stun4.l.google.com:19302'] },
  { urls: ['stun:stun.services.mozilla.com'] },
];

const createIceServers = (userId: string) => {
  const sharedSecret = process.env.TURN_SHARED_SECRET;
  const turnHost = process.env.TURN_HOST;
  if (!sharedSecret || !turnHost) return DEFAULT_ICE_SERVERS;

  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const username = expiresAt + ':' + userId;
  const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
  return [
    ...DEFAULT_ICE_SERVERS,
    {
      urls: [
        'turn:' + turnHost + ':3478?transport=udp',
        'turn:' + turnHost + ':3478?transport=tcp',
      ],
      username,
      credential,
    },
  ];
};

type SocketTokenPayload = {
  id: string;
  username: string;
  role?: string;
  token_type?: string;
};

const readSingleValue = (value: unknown) => {
  if (typeof value === 'string' && value.trim()) return value;
  if (Array.isArray(value)) {
    return value.find((item): item is string => typeof item === 'string' && item.trim().length > 0) || null;
  }
  return null;
};

const decodeCookieValue = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const getCookieValue = (cookieHeader: string | string[] | undefined, name: string) => {
  const header = Array.isArray(cookieHeader) ? cookieHeader.join(';') : cookieHeader;
  if (!header) return null;

  for (const cookie of header.split(';')) {
    const [rawName, ...rawValueParts] = cookie.trim().split('=');
    if (rawName === name && rawValueParts.length > 0) {
      return decodeCookieValue(rawValueParts.join('='));
    }
  }

  return null;
};

const getSocketAuthToken = (socket: Socket) => {
  const auth = socket.handshake.auth as Record<string, unknown> | undefined;
  const authToken = readSingleValue(auth?.token);
  const queryToken = readSingleValue(socket.handshake.query.token);
  const cookieToken = getCookieValue(socket.handshake.headers.cookie, 'token');
  return authToken || queryToken || cookieToken;
};

const broadcastOnlineList = async (io: Server) => {
  try {
    const onlineUsers = await prisma.user.findMany({
      where: { is_online: true },
      select: {
        id: true,
        username: true,
        display_name: true,
        avatar_url: true,
      }
    });
    io.emit('online_list', onlineUsers);
  } catch (e) {
    console.error('Error broadcasting online list:', e);
  }
};

let ioInstance: Server | null = null;

export const getSocketIO = (): Server | null => ioInstance;

export const setupSocket = (io: Server) => {
  activeIoInstance = io;
  ioInstance = io;
  const recentCallEvents = new Map<string, number>();
  // Start scheduled ecosystem platform messages and BambooChat usage tips for Bambupedia room
  startBambupediaEcosystemInfo(io);
  startBambupediaTips(io);
  // Setup Ngopi Games (/games) namespace
  setupGameSocket(io);
  // Middleware for authentication
  io.use((socket: Socket, next) => {
    const token = getSocketAuthToken(socket);

    if (!token) {
      return next(new Error('Authentication error: No token provided'));
    }

    try {
      const verifyOptions: jwt.VerifyOptions = {};
      if (process.env.JWT_ISSUER) verifyOptions.issuer = process.env.JWT_ISSUER;
      if (process.env.JWT_AUDIENCE) verifyOptions.audience = process.env.JWT_AUDIENCE;

      const decoded = jwt.verify(token, JWT_SECRET, verifyOptions) as SocketTokenPayload;
      if (!decoded || typeof decoded !== 'object' || typeof decoded.id !== 'string' || !decoded.id.trim()) {
        return next(new Error('Authentication error: Invalid token payload'));
      }
      if (decoded.token_type && decoded.token_type !== 'access') {
        return next(new Error('Authentication error: Invalid token type'));
      }

      // Attach verified user info to socket
      (socket as any).user = {
        ...decoded,
        id: decoded.id.trim(),
      };
      next();
    } catch (err: any) {
      if (err?.name === 'TokenExpiredError') {
        return next(new Error('Authentication error: Token expired'));
      }
      next(new Error('Authentication error: Invalid token'));
    }
  });

  io.on('connection', async (socket: Socket) => {
    const user = (socket as any).user;
    console.log(`User connected: ${user.username} (${socket.id})`);

    // Fetch full user profile for Bambupedia
    let fullUser: { id: string; username: string; display_name?: string | null; avatar_url?: string | null } = user;
    try {
      const dbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { id: true, username: true, display_name: true, avatar_url: true }
      });
      if (dbUser) fullUser = dbUser;
    } catch (e) {
      console.error('Error fetching user for bambupedia:', e);
    }

    // Let the user join a personal room with their own ID to receive direct messages easily
    socket.join(user.id);

    // Update online status
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { is_online: true },
      });
      io.emit('user_status_change', { user_id: user.id, is_online: true });
      // Broadcast updated online list
      await broadcastOnlineList(io);
      await emitBambupediaMembers(io);
    } catch (e) {
      console.error('Error updating online status:', e);
    }

    // Register chat handlers
    handleChatEvents(io, socket, user);
    handleTicketEvents(io, socket, user);

    // Register Bambupedia community lobby handler
    handleBambupediaEvents(io, socket, fullUser);

    // WebRTC Signaling
    socket.on('get_ice_servers', (callback) => {
      if (typeof callback === 'function') callback({ iceServers: createIceServers(user.id) });
    });

    socket.on('call_user', (data) => {
      const callId = typeof data?.call_id === 'string' ? data.call_id.trim() : '';
      const recipientId = typeof data?.userToCall === 'string' ? data.userToCall.trim() : '';
      if (!callId || !recipientId) return;
      const dedupeKey = `${user.id}:${recipientId}:${callId}`;
      const now = Date.now();
      if (now - (recentCallEvents.get(dedupeKey) || 0) < 3_000) return;
      recentCallEvents.set(dedupeKey, now);
      if (recentCallEvents.size > 1_000) {
        recentCallEvents.forEach((createdAt, key) => { if (now - createdAt > 10_000) recentCallEvents.delete(key); });
      }

      const validatedOffer = normalizeAndValidateSdp(data?.signalData, 'offer');
      if (!validatedOffer.ok) {
        console.warn('[Call] Invalid SDP offer rejected', { callId, callerId: user.id, reason: validatedOffer.error });
        socket.emit('call_error', { call_id: callId, error: validatedOffer.error });
        return;
      }

      console.info('[Call] Offer validated', { callId, ...validatedOffer.diagnostics });

      const callerName = fullUser?.display_name || user.username;
      const roomId = typeof data.room_id === 'string' ? data.room_id : undefined;
      const isVideo = Boolean(data.isVideo);

      // Emits to the recipient's personal room with normalized plain { type, sdp }
      socket.to(recipientId).emit('call_incoming', {
        signal: validatedOffer.description, 
        from: user.id, 
        name: user.username,
        room_id: data.room_id,
        isVideo: data.isVideo,
        call_id: callId
      });

      const callPushPayload = callNotificationTracker.startCall({
        callId,
        callerId: user.id,
        callerName,
        recipientId,
        roomId,
        isVideo,
        signal: validatedOffer.description,
      });
      pushNotificationService.sendToUser(callPushPayload).catch(() => {});
    });

    socket.on('answer_call', (data) => {
      const callId = typeof data?.call_id === 'string' ? data.call_id.trim() : undefined;
      const validatedAnswer = normalizeAndValidateSdp(data?.signal, 'answer');
      if (!validatedAnswer.ok) {
        console.warn('[Call] Invalid SDP answer rejected', { callId, userId: user.id, reason: validatedAnswer.error });
        socket.emit('call_error', { call_id: callId, error: validatedAnswer.error });
        return;
      }
      console.info('[Call] Answer validated', { callId, ...validatedAnswer.diagnostics });
      const { session: acceptedSession, newlyAccepted } = callNotificationTracker.acceptCall(callId);
      socket.to(data.to).emit('call_accepted', { signal: validatedAnswer.description, call_id: data.call_id, room_id: data.room_id });
      if (acceptedSession && newlyAccepted) {
        // Stop ringing on any other devices logged in as the same recipient
        socket.to(acceptedSession.recipientId).emit('call_ended', {
          call_id: acceptedSession.callId,
          reason: 'answered_elsewhere',
        });
      }
    });

    socket.on('restart_call', (data) => {
      const validatedOffer = normalizeAndValidateSdp(data?.signal, 'offer');
      if (!validatedOffer.ok) return;
      socket.to(data.to).emit('call_restart_offer', { signal: validatedOffer.description, call_id: data.call_id, room_id: data.room_id });
    });

    socket.on('answer_restart_call', (data) => {
      const validatedAnswer = normalizeAndValidateSdp(data?.signal, 'answer');
      if (!validatedAnswer.ok) return;
      socket.to(data.to).emit('call_restart_answer', { signal: validatedAnswer.description, call_id: data.call_id, room_id: data.room_id });
    });

    socket.on('end_call', (data) => {
      const callId = typeof data?.call_id === 'string' ? data.call_id : undefined;
      const reason = typeof data?.reason === 'string' ? data.reason : undefined;
      const existingSession = callId ? callNotificationTracker.getSession(callId) : undefined;
      socket.to(data.to).emit('call_ended', { call_id: data.call_id, reason });
      if (existingSession) {
        socket.to(existingSession.recipientId).emit('call_ended', { call_id: existingSession.callId, reason });
        socket.to(existingSession.callerId).emit('call_ended', { call_id: existingSession.callId, reason });
      }
      const missedPayload = callNotificationTracker.endCall({
        callId,
        endedByUserId: user.id,
        reason,
        rejected: Boolean(data?.rejected),
      });
      if (missedPayload) {
        pushNotificationService.sendToUser(missedPayload).catch(() => {});
      }
    });

    socket.on('ice_candidate', (data) => {
      if (typeof data?.call_id === 'string' && data?.candidate) {
        callNotificationTracker.addIceCandidate(data.call_id, data.candidate);
      }
      socket.to(data.to).emit('ice_candidate', { candidate: data.candidate, call_id: data.call_id, room_id: data.room_id });
    });

    // Jukebox Warung real-time events
    socket.on('jukebox:track_changed', (data: { warung_id: string; track: any }) => {
      io.to(data.warung_id).emit('jukebox:track_changed', data.track);
    });

    socket.on('jukebox:sync', (data: { warung_id: string; position: number; is_playing: boolean; track_id?: string }) => {
      socket.to(data.warung_id).emit('jukebox:sync', data);
    });

    // Real-time E2EE Key Renegotiation notify
    socket.on('keys:renegotiate', (data: { target_user_id: string; public_key?: string }) => {
      if (data.target_user_id) {
        socket.to(data.target_user_id).emit('keys:updated', {
          user_id: user.id,
          public_key: data.public_key,
        });
      }
    });

    // Request online list on demand
    socket.on('request_online_list', async () => {
      await broadcastOnlineList(io);
    });

    socket.on('disconnect', async () => {
      console.log(`User disconnected: ${user.username} (${socket.id})`);
      try {
        const lastSeen = new Date();
        await prisma.user.update({
          where: { id: user.id },
          data: { is_online: false, last_seen: lastSeen },
        });
        io.emit('user_status_change', { user_id: user.id, is_online: false, last_seen: lastSeen });
        // Broadcast updated online list
        await broadcastOnlineList(io);
        await emitBambupediaMembers(io);
      } catch (e) {
        console.error('Error updating offline status:', e);
      }
    });
  });
};
