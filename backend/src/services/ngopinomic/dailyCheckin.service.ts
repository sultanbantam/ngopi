import { prisma as defaultPrisma } from '../../utils/prisma';
import { earnPoints } from './ngopinomicEconomy.service';

async function readPointsBalance(db: any, userId: string): Promise<number> {
  const acc = await db.pointsAccount.findUnique({
    where: { user_id: userId },
    select: { balance: true },
  });
  return Number(acc?.balance ?? 0);
}

const STREAK_REWARD_TABLE: Record<number, number> = {
  1: 1,
  2: 3,
  3: 5,
  4: 7,
  5: 9,
  6: 11,
  7: 20,
};

export function getJakartaDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function getPreviousJakartaDateString(jakartaDateStr: string, daysBack = 1): string {
  const [y, m, d] = jakartaDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) - daysBack));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getStreakRewardPoints(streakDay: number): number {
  const safeDay = Math.max(1, Math.floor(streakDay));
  const cycleDay = ((safeDay - 1) % 7) + 1;
  return STREAK_REWARD_TABLE[cycleDay] ?? 1;
}

function extractTxJakartaDate(tx: { created_at?: Date | string; metadata?: any }): string | null {
  const metaDate = tx?.metadata?.date;
  if (typeof metaDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(metaDate) && tx?.metadata?.timezone === 'Asia/Jakarta') {
    return metaDate;
  }
  if (tx?.created_at) {
    return getJakartaDateString(new Date(tx.created_at));
  }
  if (typeof metaDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(metaDate)) {
    return metaDate;
  }
  return null;
}

export async function getCheckinStatus(
  db: any = defaultPrisma,
  userId: string,
  now = new Date()
): Promise<{
  todayDate: string;
  checkedInToday: boolean;
  streak: number;
  todayTransaction: any | null;
}> {
  const todayDate = getJakartaDateString(now);
  const yesterdayDate = getPreviousJakartaDateString(todayDate, 1);

  const txs = await db.pointsTransaction.findMany({
    where: {
      user_id: userId,
      activity_code: 'daily_checkin',
    },
    orderBy: { created_at: 'desc' },
    take: 60,
  });

  const dateToTx = new Map<string, any>();
  for (const tx of txs || []) {
    const d = extractTxJakartaDate(tx);
    if (d && !dateToTx.has(d)) {
      dateToTx.set(d, tx);
    }
  }

  const todayTx = dateToTx.get(todayDate) || null;
  const checkedInToday = Boolean(todayTx);

  if (checkedInToday) {
    let consecutive = 0;
    let cursor = todayDate;
    while (dateToTx.has(cursor)) {
      consecutive++;
      cursor = getPreviousJakartaDateString(cursor, 1);
    }
    const metaStreak = Number(todayTx?.metadata?.streak || 0);
    return {
      todayDate,
      checkedInToday: true,
      streak: Math.max(consecutive, Number.isFinite(metaStreak) ? metaStreak : 0, 1),
      todayTransaction: todayTx,
    };
  }

  // Not checked in today: count consecutive days ending yesterday
  let consecutiveBeforeToday = 0;
  let cursor = yesterdayDate;
  while (dateToTx.has(cursor)) {
    consecutiveBeforeToday++;
    cursor = getPreviousJakartaDateString(cursor, 1);
  }

  const yesterdayTx = dateToTx.get(yesterdayDate);
  const yesterdayMetaStreak = yesterdayTx ? Number(yesterdayTx?.metadata?.streak || 0) : 0;
  const streak = consecutiveBeforeToday > 0
    ? Math.max(consecutiveBeforeToday, Number.isFinite(yesterdayMetaStreak) ? yesterdayMetaStreak : 0)
    : 0;

  return {
    todayDate,
    checkedInToday: false,
    streak,
    todayTransaction: null,
  };
}

export async function claimDailyCheckinAtomic(
  db: any = defaultPrisma,
  userId: string,
  now = new Date()
): Promise<{
  success: boolean;
  awarded: boolean;
  idempotent: boolean;
  checkedInToday: boolean;
  todayDate: string;
  streak: number;
  pointsAdded: number;
  newBalance: number;
  message: string;
  transaction: any | null;
}> {
  const todayDate = getJakartaDateString(now);
  const idempotencyKey = `checkin:${userId}:${todayDate}`;

  const runInTx = async (tx: any) => {
    const status = await getCheckinStatus(tx, userId, now);
    if (status.checkedInToday) {
      const bal = await readPointsBalance(tx, userId);
      return {
        success: true,
        awarded: false,
        idempotent: true,
        checkedInToday: true,
        todayDate,
        streak: status.streak,
        pointsAdded: 0,
        newBalance: bal,
        message: `Check-in hari ini (${todayDate} WIB) sudah diklaim. Streak: ${status.streak} hari.`,
        transaction: status.todayTransaction,
      };
    }

    const nextStreak = status.streak + 1;
    const pointsToAward = getStreakRewardPoints(nextStreak);
    const description = `Selamat! Check-in Hari ke-${nextStreak} berhasil (+${pointsToAward} Poin Ngopi).`;

    const earnRes = await earnPoints(tx, {
      userId,
      activityCode: 'daily_checkin',
      amount: pointsToAward,
      idempotencyKey,
      description,
      metadata: {
        date: todayDate,
        timezone: 'Asia/Jakarta',
        streak: nextStreak,
        source: 'ekonomi_ngopi_streak',
      },
    });

    const bal = await readPointsBalance(tx, userId);

    if (earnRes.idempotent) {
      const metaStreak = Number(earnRes.transaction?.metadata?.streak || nextStreak);
      return {
        success: true,
        awarded: false,
        idempotent: true,
        checkedInToday: true,
        todayDate,
        streak: metaStreak,
        pointsAdded: 0,
        newBalance: bal,
        message: `Check-in hari ini (${todayDate} WIB) sudah diklaim.`,
        transaction: earnRes.transaction,
      };
    }

    return {
      success: true,
      awarded: true,
      idempotent: false,
      checkedInToday: true,
      todayDate,
      streak: nextStreak,
      pointsAdded: pointsToAward,
      newBalance: bal,
      message: description,
      transaction: earnRes.transaction,
    };
  };

  try {
    if (typeof db.$transaction === 'function') {
      return await db.$transaction(async (tx: any) => runInTx(tx));
    }
    return await runInTx(db);
  } catch (err: any) {
    // Handle unique constraint race condition (P2002 on idempotency_key)
    if (err?.code === 'P2002') {
      const existing = await db.pointsTransaction.findUnique({
        where: { idempotency_key: idempotencyKey },
      });
      const bal = await readPointsBalance(db, userId);
      const streak = Number(existing?.metadata?.streak || 1);
      return {
        success: true,
        awarded: false,
        idempotent: true,
        checkedInToday: true,
        todayDate,
        streak,
        pointsAdded: 0,
        newBalance: bal,
        message: `Check-in hari ini (${todayDate} WIB) sudah diklaim.`,
        transaction: existing,
      };
    }
    throw err;
  }
}
