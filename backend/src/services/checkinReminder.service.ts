import { prisma } from '../utils/prisma';
import { pushNotificationService } from './pushNotification.service';

export function getDateAndTimeInZone(date = new Date(), timeZone = 'Asia/Jakarta'): {
  dateStr: string;
  timeStr: string;
} {
  let safeTz = timeZone || 'Asia/Jakarta';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: safeTz }).format(date);
  } catch {
    safeTz = 'Asia/Jakarta';
  }

  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (parts: Intl.DateTimeFormatPart[], type: string) =>
    parts.find((p) => p.type === type)?.value || '00';

  const dateStr = `${get(dateParts, 'year')}-${get(dateParts, 'month')}-${get(dateParts, 'day')}`;
  const timeStr = `${get(timeParts, 'hour')}:${get(timeParts, 'minute')}`;
  return { dateStr, timeStr };
}

class CheckinReminderService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.runDueReminders().catch((err) => {
        console.warn('[CheckinReminder] Scheduler cycle error:', err?.message || err);
      });
    }, intervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
    console.info('[CheckinReminder] Scheduler started (Asia/Jakarta default)');
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async hasCheckedInToday(userId: string, timeZone = 'Asia/Jakarta', now = new Date()): Promise<boolean> {
    const { dateStr } = getDateAndTimeInZone(now, timeZone);
    const utcDateStr = now.toISOString().slice(0, 10);
    const keys = Array.from(new Set([`checkin:${userId}:${dateStr}`, `checkin:${userId}:${utcDateStr}`]));

    const existing = await prisma.pointsTransaction.findFirst({
      where: {
        user_id: userId,
        idempotency_key: { in: keys },
      },
      select: { id: true },
    });
    return Boolean(existing);
  }

  public async getStatusForUser(userId: string) {
    const prefs = await pushNotificationService.getPreferences(userId);
    const tz = (prefs as any).checkin_reminder_timezone || 'Asia/Jakarta';
    const checkedInToday = await this.hasCheckedInToday(userId, tz);
    return {
      enabled: Boolean((prefs as any).checkin_reminder_enabled ?? true),
      time: String((prefs as any).checkin_reminder_time || '09:00'),
      timezone: String(tz),
      lastReminderDate: (prefs as any).last_checkin_reminder_date || null,
      checkedInToday,
    };
  }

  public async runDueReminders(now = new Date()): Promise<{
    evaluated: number;
    reminded: number;
    skippedCheckedIn: number;
  }> {
    if (this.running) return { evaluated: 0, reminded: 0, skippedCheckedIn: 0 };
    this.running = true;

    let evaluated = 0;
    let reminded = 0;
    let skippedCheckedIn = 0;

    try {
      const candidates = await prisma.notificationPreference.findMany({
        where: {
          checkin_reminder_enabled: true,
          activities_enabled: true,
        },
        take: 500,
      });

      for (const pref of candidates) {
        evaluated++;
        const tz = (pref as any).checkin_reminder_timezone || 'Asia/Jakarta';
        const targetTime = String((pref as any).checkin_reminder_time || '09:00');
        const { dateStr, timeStr } = getDateAndTimeInZone(now, tz);

        if ((pref as any).last_checkin_reminder_date === dateStr) continue;
        if (timeStr < targetTime) continue;

        const checkedIn = await this.hasCheckedInToday(pref.user_id, tz, now);
        if (checkedIn) {
          skippedCheckedIn++;
          // Mark today so we don't re-query repeatedly on this date
          await prisma.notificationPreference
            .update({
              where: { user_id: pref.user_id },
              data: { last_checkin_reminder_date: dateStr },
            })
            .catch(() => {});
          continue;
        }

        // Only remind users who actually have at least 1 active push device
        const hasDevice = await prisma.devicePushToken.findFirst({
          where: { user_id: pref.user_id, is_active: true },
          select: { id: true },
        });
        if (!hasDevice) continue;

        let res = await pushNotificationService.sendToUser({
          recipientUserId: pref.user_id,
          channelId: 'ngopi_activities',
          category: 'ngopinomic',
          title: 'Waktunya Check-in Harian Ngopi ☕',
          body: 'Jangan lewatkan streak Poin Ngopi hari ini! Ketuk untuk check-in.',
          titleEn: 'Time for Ngopi Daily Check-in ☕',
          bodyEn: "Don't miss your Ngopi Points streak today! Tap to check in.",
          data: {
            routePath: '/ngopinomic',
            type: 'checkin_reminder',
            date: dateStr,
          },
          dedupKey: `checkin-reminder:${pref.user_id}:${dateStr}`,
        });

        // One retry on transient Expo Push error
        if (res.sent === 0 && res.errors && res.errors.some((e) => e.includes('network') || e.includes('503'))) {
          res = await pushNotificationService.sendToUser({
            recipientUserId: pref.user_id,
            channelId: 'ngopi_activities',
            category: 'ngopinomic',
            persistInbox: false,
            title: 'Waktunya Check-in Harian Ngopi ☕',
            body: 'Jangan lewatkan streak Poin Ngopi hari ini! Ketuk untuk check-in.',
            titleEn: 'Time for Ngopi Daily Check-in ☕',
            bodyEn: "Don't miss your Ngopi Points streak today! Tap to check in.",
            data: {
              routePath: '/ngopinomic',
              type: 'checkin_reminder',
              date: dateStr,
            },
            dedupKey: `checkin-reminder-retry:${pref.user_id}:${dateStr}`,
          });
        }

        if (res.sent > 0) {
          reminded++;
          await prisma.notificationPreference
            .update({
              where: { user_id: pref.user_id },
              data: { last_checkin_reminder_date: dateStr },
            })
            .catch(() => {});
        }
      }
    } finally {
      this.running = false;
    }

    return { evaluated, reminded, skippedCheckedIn };
  }
}

export const checkinReminderService = new CheckinReminderService();
