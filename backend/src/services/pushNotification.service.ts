import axios from 'axios';
import crypto from 'crypto';
import { prisma } from '../utils/prisma';

export type NgopiNotificationChannel =
  | 'ngopi_messages'
  | 'ngopi_calls'
  | 'ngopi_community'
  | 'ngopi_activities'
  | 'ngopi_system';

export interface PushDispatchPayload {
  recipientUserId: string;
  actorUserId?: string;
  roomId?: string;
  channelId: NgopiNotificationChannel;
  category?: 'communication' | 'ngopinomic' | 'green' | 'pustaka' | 'community' | 'system';
  persistInbox?: boolean;
  title: string;
  body: string;
  titleEn?: string;
  bodyEn?: string;
  privateFallbackBody?: string;
  privateFallbackBodyEn?: string;
  data?: Record<string, any>;
  dedupKey?: string;
  priority?: 'default' | 'normal' | 'high';
  ttlSeconds?: number;
  expirationEpochSec?: number;
  collapseKey?: string;
  categoryId?: string;
  interruptionLevel?: 'passive' | 'active' | 'time-sensitive' | 'critical';
  contentAvailable?: boolean;
  mutableContent?: boolean;
  callId?: string;
  callCreatedAt?: number;
  maxRetries?: number;
}

function inferNotificationCategory(
  channelId: NgopiNotificationChannel,
  eventType: string,
  explicit?: PushDispatchPayload['category']
): string {
  if (explicit) return explicit;
  if (eventType.startsWith('green_')) return 'green';
  if (eventType.startsWith('library_') || eventType.startsWith('pustaka_')) return 'pustaka';
  if (eventType.startsWith('points_') || eventType.startsWith('ngopinomic_') || eventType === 'checkin_reminder') {
    return 'ngopinomic';
  }
  if (channelId === 'ngopi_messages' || channelId === 'ngopi_calls') return 'communication';
  if (channelId === 'ngopi_community') return 'community';
  if (channelId === 'ngopi_activities') return 'ngopinomic';
  return 'system';
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const RECENT_DEDUP = new Map<string, number>();

const ALLOWED_ROUTE_PREFIXES = [
  '/chat/',
  '/call/',
  '/warkop',
  '/ngopinomic',
  '/pustaka',
  '/green',
  '/contacts',
  '/help-center',
  '/mail',
  '/merchant',
  '/profile',
  '/settings',
];

export function sanitizeRoutePath(routePath?: string | null): string {
  const raw = String(routePath || '').trim();
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('://') || raw.includes('\\')) {
    return '/warkop';
  }
  const lower = raw.toLowerCase();
  if (lower.startsWith('/javascript:') || lower.startsWith('/data:')) {
    return '/warkop';
  }
  const allowed = ALLOWED_ROUTE_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix));
  return allowed ? raw : '/warkop';
}

function isValidExpoOrFcmToken(token: string): boolean {
  const t = String(token || '').trim();
  if (!t || t.length < 16 || t.length > 512) return false;
  return (
    t.startsWith('ExponentPushToken[') ||
    t.startsWith('ExpoPushToken[') ||
    /^[A-Za-z0-9:_-]{32,}$/.test(t)
  );
}

class PushNotificationService {
  public async registerDeviceToken(params: {
    userId: string;
    token: string;
    platform?: string;
    deviceName?: string | null;
    deviceModel?: string | null;
    osVersion?: string | null;
    appVersion?: string | null;
  }) {
    const cleanToken = String(params.token || '').trim();
    if (!isValidExpoOrFcmToken(cleanToken)) {
      throw new Error('Format push token perangkat tidak valid.');
    }

    const platform = ['android', 'ios', 'web'].includes(String(params.platform || '').toLowerCase())
      ? String(params.platform).toLowerCase()
      : 'android';

    const record = await prisma.devicePushToken.upsert({
      where: { token: cleanToken },
      create: {
        user_id: params.userId,
        token: cleanToken,
        platform,
        device_name: params.deviceName ? String(params.deviceName).slice(0, 120) : null,
        device_model: params.deviceModel ? String(params.deviceModel).slice(0, 120) : null,
        os_version: params.osVersion ? String(params.osVersion).slice(0, 60) : null,
        app_version: params.appVersion ? String(params.appVersion).slice(0, 40) : null,
        is_active: true,
        last_seen_at: new Date(),
      },
      update: {
        user_id: params.userId,
        platform,
        device_name: params.deviceName ? String(params.deviceName).slice(0, 120) : undefined,
        device_model: params.deviceModel ? String(params.deviceModel).slice(0, 120) : undefined,
        os_version: params.osVersion ? String(params.osVersion).slice(0, 60) : undefined,
        app_version: params.appVersion ? String(params.appVersion).slice(0, 40) : undefined,
        is_active: true,
        last_seen_at: new Date(),
      },
    });

    return record;
  }

  public async unregisterDeviceToken(userId: string, token: string): Promise<number> {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) return 0;

    const result = await prisma.devicePushToken.updateMany({
      where: {
        user_id: userId,
        token: cleanToken,
        is_active: true,
      },
      data: {
        is_active: false,
      },
    });
    return result.count;
  }

  public async getPreferences(userId: string) {
    const existing = await prisma.notificationPreference.findUnique({
      where: { user_id: userId },
    });
    if (existing) return existing;
    return prisma.notificationPreference.create({
      data: { user_id: userId },
    });
  }

  public async updatePreferences(
    userId: string,
    patch: Partial<{
      messages_enabled: boolean;
      calls_enabled: boolean;
      community_enabled: boolean;
      activities_enabled: boolean;
      system_enabled: boolean;
      show_message_preview: boolean;
      muted_rooms: string[];
      blocked_users: string[];
      checkin_reminder_enabled: boolean;
      checkin_reminder_time: string;
      checkin_reminder_timezone: string;
    }>
  ) {
    const current = await this.getPreferences(userId);
    const cleanTime =
      typeof patch.checkin_reminder_time === 'string' && /^\d{2}:\d{2}$/.test(patch.checkin_reminder_time.trim())
        ? patch.checkin_reminder_time.trim()
        : (current as any).checkin_reminder_time || '09:00';
    const cleanTz =
      typeof patch.checkin_reminder_timezone === 'string' && patch.checkin_reminder_timezone.trim()
        ? patch.checkin_reminder_timezone.trim().slice(0, 64)
        : (current as any).checkin_reminder_timezone || 'Asia/Jakarta';

    return prisma.notificationPreference.update({
      where: { user_id: current.user_id },
      data: {
        messages_enabled: patch.messages_enabled ?? current.messages_enabled,
        calls_enabled: patch.calls_enabled ?? current.calls_enabled,
        community_enabled: patch.community_enabled ?? current.community_enabled,
        activities_enabled: patch.activities_enabled ?? current.activities_enabled,
        system_enabled: patch.system_enabled ?? current.system_enabled,
        show_message_preview: patch.show_message_preview ?? current.show_message_preview,
        muted_rooms: Array.isArray(patch.muted_rooms) ? patch.muted_rooms.slice(0, 200) : (current.muted_rooms as any),
        blocked_users: Array.isArray(patch.blocked_users) ? patch.blocked_users.slice(0, 200) : (current.blocked_users as any),
        checkin_reminder_enabled:
          patch.checkin_reminder_enabled ?? (current as any).checkin_reminder_enabled ?? true,
        checkin_reminder_time: cleanTime,
        checkin_reminder_timezone: cleanTz,
      },
    });
  }

  public async getInbox(userId: string, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const [items, unreadCount] = await Promise.all([
      prisma.notificationItem.findMany({
        where: { user_id: userId },
        orderBy: { created_at: 'desc' },
        take: safeLimit,
      }),
      prisma.notificationItem.count({
        where: { user_id: userId, is_read: false },
      }),
    ]);
    return { items, unreadCount };
  }

  public async markInboxItemRead(userId: string, itemId: string) {
    const res = await prisma.notificationItem.updateMany({
      where: { id: itemId, user_id: userId, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
    return res.count;
  }

  public async markAllInboxRead(userId: string) {
    const res = await prisma.notificationItem.updateMany({
      where: { user_id: userId, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
    return res.count;
  }

  private isDuplicate(dedupKey?: string): boolean {
    if (!dedupKey) return false;
    const now = Date.now();
    const prev = RECENT_DEDUP.get(dedupKey);
    if (prev && now - prev < 10_000) return true;
    RECENT_DEDUP.set(dedupKey, now);
    if (RECENT_DEDUP.size > 5000) {
      for (const [k, ts] of RECENT_DEDUP.entries()) {
        if (now - ts > 30_000) RECENT_DEDUP.delete(k);
      }
    }
    return false;
  }

  public async getRecipientLocale(userId: string): Promise<'id' | 'en'> {
    try {
      const settings = await (prisma as any).userSettings?.findUnique?.({
        where: { user_id: userId },
        select: { preferred_language: true },
      });
      return settings?.preferred_language === 'en' ? 'en' : 'id';
    } catch {
      return 'id';
    }
  }

  private localizeSystemPhrase(text: string, locale: 'id' | 'en'): string {
    if (locale !== 'en' || !text) return text;
    const exactMap: Record<string, string> = {
      'Pesan baru masuk': 'New message received',
      'Pesan baru': 'New message',
      'Pesan baru di Warung Kopi': 'New message in Coffee Lounge',
      'Panggilan Suara Masuk': 'Incoming Voice Call',
      'Panggilan Video Masuk': 'Incoming Video Call',
      'Panggilan suara masuk': 'Incoming Voice Call',
      'Panggilan video masuk': 'Incoming Video Call',
      'Panggilan Suara Tak Terjawab': 'Missed Voice Call',
      'Panggilan Video Tak Terjawab': 'Missed Video Call',
      'Panggilan tak terjawab': 'Missed Voice Call',
      'Video call tak terjawab': 'Missed Video Call',
      'Check-in Harian Ngopi Berhasil ☕': 'Ngopi Daily Check-in Successful ☕',
      'Waktunya Check-in Harian Ngopi ☕': 'Time for Ngopi Daily Check-in ☕',
      'Transfer Poin Ngopi Diterima': 'Ngopi Points Transfer Received',
      'Apresiasi Karya di Ngopi Pustaka': 'Work Tipped in Ngopi Library',
      'Karya Diterbitkan di Ngopi Pustaka 📚': 'Work Published in Ngopi Library 📚',
      'Aksi Ngopi Green Disetujui 🌿': 'Ngopi Green Action Approved 🌿',
      'Pengajuan Ngopi Green Ditolak': 'Ngopi Green Submission Rejected',
      'Check-in Meja Cafe Berhasil ☕': 'Cafe Table Check-in Successful ☕',
    };
    if (exactMap[text]) return exactMap[text];
    return text
      .replace(/^Panggilan suara masuk dari /i, 'Incoming voice call from ')
      .replace(/^Panggilan video masuk dari /i, 'Incoming video call from ')
      .replace(/^Anda melewatkan panggilan suara dari /i, 'You missed a voice call from ')
      .replace(/^Anda melewatkan panggilan video dari /i, 'You missed a video call from ')
      .replace(/^Anda menerima \+/, 'You received +')
      .replace(/ Poin Ngopi dari /g, ' Ngopi Points from ')
      .replace(/^Anda mendapatkan \+/, 'You earned +')
      .replace(/ Poin Ngopi \(Streak hari ke-(\d+)\)\./g, ' Ngopi Points (Day $1 streak).')
      .replace(/mengirim \+([\d.,]+) Poin untuk /g, 'sent +$1 Points for ')
      .replace(/^"(.+)" berhasil terbit \(Nilai ([A-Z])\) dan meraih \+([\d.,]+) Poin Ngopi\.$/i, '"$1" was published (Grade $2) and earned +$3 Ngopi Points.');
  }

  public async sendToUser(payload: PushDispatchPayload): Promise<{
    sent: number;
    skippedReason?: string;
    errors?: string[];
  }> {
    const pushQueuedAt = Date.now();
    if (!payload.recipientUserId) return { sent: 0, skippedReason: 'missing_recipient' };
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{8}-/i.test(payload.recipientUserId)) {
      return { sent: 0, skippedReason: 'invalid_combined_recipient' };
    }
    if (payload.actorUserId && payload.actorUserId === payload.recipientUserId) {
      return { sent: 0, skippedReason: 'self_notification' };
    }
    if (this.isDuplicate(payload.dedupKey)) {
      return { sent: 0, skippedReason: 'deduplicated' };
    }

    const [prefs, recipientLocale, activeTokens] = await Promise.all([
      this.getPreferences(payload.recipientUserId),
      this.getRecipientLocale(payload.recipientUserId),
      prisma.devicePushToken.findMany({
        where: { user_id: payload.recipientUserId, is_active: true },
        select: { id: true, token: true },
      }),
    ]);

    // Check channel preference
    if (payload.channelId === 'ngopi_messages' && !prefs.messages_enabled) {
      return { sent: 0, skippedReason: 'messages_disabled' };
    }
    if (payload.channelId === 'ngopi_calls' && !prefs.calls_enabled) {
      return { sent: 0, skippedReason: 'calls_disabled' };
    }
    if (payload.channelId === 'ngopi_community' && !prefs.community_enabled) {
      return { sent: 0, skippedReason: 'community_disabled' };
    }
    if (payload.channelId === 'ngopi_activities' && !prefs.activities_enabled) {
      return { sent: 0, skippedReason: 'activities_disabled' };
    }
    if (payload.channelId === 'ngopi_system' && !prefs.system_enabled) {
      return { sent: 0, skippedReason: 'system_disabled' };
    }

    const mutedRooms = Array.isArray(prefs.muted_rooms) ? prefs.muted_rooms : [];
    if (payload.roomId && mutedRooms.includes(payload.roomId)) {
      return { sent: 0, skippedReason: 'room_muted' };
    }

    const blockedUsers = Array.isArray(prefs.blocked_users) ? prefs.blocked_users : [];
    if (payload.actorUserId && blockedUsers.includes(payload.actorUserId)) {
      return { sent: 0, skippedReason: 'sender_blocked' };
    }

    const safeRoutePath = sanitizeRoutePath(payload.data?.routePath);
    const eventType = String(payload.data?.type || payload.channelId);
    const isIncomingCall = eventType === 'incoming_voice_call' || eventType === 'incoming_video_call';
    const notificationId = crypto.randomUUID();
    const category = inferNotificationCategory(payload.channelId, eventType, payload.category);

    const localizedTitle =
      recipientLocale === 'en'
        ? payload.titleEn || this.localizeSystemPhrase(payload.title, 'en')
        : payload.title;
    const localizedBody =
      recipientLocale === 'en'
        ? payload.bodyEn || this.localizeSystemPhrase(payload.body, 'en')
        : payload.body;
    const localizedFallback =
      recipientLocale === 'en'
        ? payload.privateFallbackBodyEn ||
          (payload.privateFallbackBody ? this.localizeSystemPhrase(payload.privateFallbackBody, 'en') : undefined)
        : payload.privateFallbackBody;

    // Privacy default: hide private chat content on lock screen unless user opted into previews
    const effectiveBody =
      localizedFallback && !prefs.show_message_preview ? localizedFallback : localizedBody;

    if (activeTokens.length === 0) {
      if ((payload.persistInbox ?? !isIncomingCall) && (prisma as any).notificationItem?.create) {
        (prisma as any).notificationItem
          .create({
            data: {
              id: notificationId,
              user_id: payload.recipientUserId,
              category,
              event_type: eventType,
              channel_id: payload.channelId,
              title: localizedTitle,
              body: effectiveBody,
              route_path: safeRoutePath,
              metadata: {
                ...(payload.data || {}),
                routePath: safeRoutePath,
                type: eventType,
              },
              dedup_key: payload.dedupKey || null,
            },
          })
          .catch(() => {});
      }
      return { sent: 0, skippedReason: 'no_active_devices' };
    }

    const ttlSeconds = payload.ttlSeconds ?? (isIncomingCall ? 60 : undefined);
    const expirationEpochSec =
      payload.expirationEpochSec ??
      (ttlSeconds ? Math.floor(Date.now() / 1000) + ttlSeconds : undefined);

    const expoMessages = activeTokens
      .filter((t: { id: string; token: string }) => t.token.startsWith('ExponentPushToken[') || t.token.startsWith('ExpoPushToken['))
      .map((t: { id: string; token: string }) => ({
        to: t.token,
        sound: 'default',
        title: localizedTitle,
        body: effectiveBody,
        channelId: payload.channelId,
        priority: payload.priority || (payload.channelId === 'ngopi_calls' ? 'high' : 'default'),
        ...(ttlSeconds !== undefined ? { ttl: ttlSeconds } : {}),
        ...(expirationEpochSec !== undefined ? { expiration: expirationEpochSec } : {}),
        ...(payload.collapseKey ? { collapseKey: payload.collapseKey } : {}),
        ...(payload.categoryId ? { categoryId: payload.categoryId } : {}),
        ...(payload.interruptionLevel ? { interruptionLevel: payload.interruptionLevel } : {}),
        ...(payload.contentAvailable ? { _contentAvailable: true } : {}),
        ...(payload.mutableContent ? { mutableContent: true } : {}),
        data: {
          ...(payload.data || {}),
          routePath: safeRoutePath,
          channelId: payload.channelId,
          notificationId,
          type: eventType,
          pushQueuedAt,
        },
      }));

    if (expoMessages.length === 0) {
      return { sent: 0, skippedReason: 'no_expo_push_tokens' };
    }

    // Persist to Notification Inbox asynchronously so DB write never delays push delivery
    const shouldPersistInbox =
      payload.persistInbox !== undefined
        ? payload.persistInbox
        : !isIncomingCall;

    if (shouldPersistInbox && (prisma as any).notificationItem?.create) {
      (prisma as any).notificationItem
        .create({
          data: {
            id: notificationId,
            user_id: payload.recipientUserId,
            category,
            event_type: eventType,
            channel_id: payload.channelId,
            title: localizedTitle,
            body: effectiveBody,
            route_path: safeRoutePath,
            metadata: {
              ...(payload.data || {}),
              routePath: safeRoutePath,
              type: eventType,
            },
            dedup_key: payload.dedupKey || null,
          },
        })
        .catch(() => {});
    }

    const errors: string[] = [];
    const ticketTokenMap = new Map<string, string>();
    let sentCount = 0;
    let retryCount = 0;
    const maxRetries = payload.maxRetries ?? (isIncomingCall ? 1 : 0);
    const pushSentAt = Date.now();
    let pushProviderAcceptedAt: number | undefined;

    // Send in batches of 100 per Expo Push API spec
    for (let i = 0; i < expoMessages.length; i += 100) {
      const chunk = expoMessages.slice(i, i + 100);
      let attempt = 0;
      let deliveredChunk = false;

      while (attempt <= maxRetries && !deliveredChunk) {
        if (attempt > 0) {
          retryCount++;
          await new Promise((r) => setTimeout(r, 300));
          if (isIncomingCall && ttlSeconds && Date.now() - pushQueuedAt > ttlSeconds * 1000) {
            errors.push('call_ttl_expired_before_retry');
            break;
          }
        }
        attempt++;

        try {
          const res = await axios.post(EXPO_PUSH_URL, chunk, {
            headers: {
              Accept: 'application/json',
              'Accept-Encoding': 'gzip, deflate',
              'Content-Type': 'application/json',
              ...(process.env.EXPO_ACCESS_TOKEN
                ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` }
                : {}),
            },
            timeout: isIncomingCall ? 5000 : 10000,
          });

          pushProviderAcceptedAt = Date.now();
          deliveredChunk = true;

          const tickets = Array.isArray(res.data?.data) ? res.data.data : [];
          for (let j = 0; j < tickets.length; j++) {
            const ticket = tickets[j];
            const targetToken = chunk[j]?.to;
            if (ticket?.status === 'ok') {
              sentCount++;
              if (ticket?.id && targetToken) {
                ticketTokenMap.set(String(ticket.id), targetToken);
              }
            } else if (ticket?.status === 'error') {
              const errCode = ticket?.details?.error;
              errors.push(String(errCode || ticket?.message || 'expo_push_error'));
              if (targetToken && (errCode === 'DeviceNotRegistered' || errCode === 'InvalidCredentials')) {
                await prisma.devicePushToken
                  .updateMany({ where: { token: targetToken }, data: { is_active: false } })
                  .catch(() => {});
              }
            }
          }
        } catch (err: any) {
          const status = err?.response?.status;
          const isRetryable = !status || status >= 500 || status === 429;
          if (!isRetryable || attempt > maxRetries) {
            errors.push(err?.message || 'expo_push_network_error');
          }
        }
      }
    }

    console.info('[Push] Dispatch', {
      notificationId,
      callId: payload.callId || payload.data?.callId || undefined,
      recipientUserId: payload.recipientUserId,
      eventType,
      targetDeviceCount: expoMessages.length,
      deviceIds: activeTokens.map((t: { id: string; token: string }) => t.id),
      ticketIds: Array.from(ticketTokenMap.keys()),
      sentCount,
      retryCount,
      call_created_at: payload.callCreatedAt ? new Date(payload.callCreatedAt).toISOString() : undefined,
      push_queued_at: new Date(pushQueuedAt).toISOString(),
      push_sent_at: new Date(pushSentAt).toISOString(),
      push_provider_accepted_at: pushProviderAcceptedAt ? new Date(pushProviderAcceptedAt).toISOString() : undefined,
      queue_to_send_ms: pushSentAt - pushQueuedAt,
      provider_latency_ms: pushProviderAcceptedAt ? pushProviderAcceptedAt - pushSentAt : undefined,
      errorCodes: errors.length > 0 ? errors : undefined,
    });

    if (ticketTokenMap.size > 0) {
      const receiptDelayMs = isIncomingCall ? 6_000 : 15_000;
      const timer = setTimeout(() => {
        this.checkExpoReceipts(notificationId, eventType, payload.recipientUserId, ticketTokenMap, {
          callId: payload.callId || payload.data?.callId,
          pushSentAt,
        }).catch(() => {});
      }, receiptDelayMs);
      if (typeof (timer as any).unref === 'function') {
        (timer as any).unref();
      }
    }

    return {
      sent: sentCount,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  public async checkExpoReceipts(
    notificationId: string,
    eventType: string,
    recipientUserId: string,
    ticketTokenMap: Map<string, string>,
    meta?: { callId?: string; pushSentAt?: number }
  ): Promise<Record<string, { status: string; errorCode?: string }>> {
    const ids = Array.from(ticketTokenMap.keys());
    if (ids.length === 0) return {};
    const summary: Record<string, { status: string; errorCode?: string }> = {};

    try {
      const res = await axios.post(
        EXPO_RECEIPTS_URL,
        { ids },
        {
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...(process.env.EXPO_ACCESS_TOKEN
              ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` }
              : {}),
          },
          timeout: 10000,
        }
      );

      const receipts = res.data?.data || {};
      for (const receiptId of ids) {
        const receipt = receipts[receiptId];
        if (!receipt) continue;
        const status = String(receipt.status || 'unknown');
        const errCode = receipt?.details?.error ? String(receipt.details.error) : undefined;
        summary[receiptId] = { status, errorCode: errCode };

        if (status === 'error' && errCode) {
          const targetToken = ticketTokenMap.get(receiptId);
          if (targetToken && (errCode === 'DeviceNotRegistered' || errCode === 'InvalidCredentials')) {
            await prisma.devicePushToken
              .updateMany({ where: { token: targetToken }, data: { is_active: false } })
              .catch(() => {});
          }
        }
      }

      const pushDeliveryReceiptAt = Date.now();
      console.info('[Push] Receipts', {
        notificationId,
        callId: meta?.callId,
        recipientUserId,
        eventType,
        push_delivery_receipt_at: new Date(pushDeliveryReceiptAt).toISOString(),
        receipt_latency_ms: meta?.pushSentAt ? pushDeliveryReceiptAt - meta.pushSentAt : undefined,
        receipts: summary,
      });
    } catch (err: any) {
      console.warn('[Push] Receipt check failed', {
        notificationId,
        recipientUserId,
        eventType,
        error: err?.message || 'receipt_fetch_error',
      });
    }

    return summary;
  }

  public async sendSystemAnnouncement(params: {
    title: string;
    body: string;
    routePath?: string;
  }): Promise<{ totalUsersTargeted: number; totalSent: number }> {
    const activeUsers = await prisma.devicePushToken.findMany({
      where: { is_active: true },
      distinct: ['user_id'],
      select: { user_id: true },
    });

    let totalSent = 0;
    for (const row of activeUsers) {
      const res = await this.sendToUser({
        recipientUserId: row.user_id,
        channelId: 'ngopi_system',
        title: params.title,
        body: params.body,
        data: { routePath: params.routePath || '/warkop' },
      });
      totalSent += res.sent;
    }

    return { totalUsersTargeted: activeUsers.length, totalSent };
  }
}

export const pushNotificationService = new PushNotificationService();
