import crypto from 'crypto';
import { prisma } from './prisma';
import { centralPointsService } from '../services/centralPoints.service';

/**
 * Compatibility Adapter for legacy PointsManager callers.
 * PostgreSQL (`ngopinomic_points_accounts` + `ngopinomic_points_transactions`) is the
 * Single Source of Truth. Legacy JSON file (`warkop_points.json`) is NEVER written to.
 */
const userPointsCache = new Map<string, number>();

async function persistDeltaToPostgres(
  key: string,
  amount: number,
  reason?: string
): Promise<void> {
  if (!key || !Number.isFinite(amount) || amount === 0) return;
  const user = await prisma.user.findFirst({
    where: { OR: [{ id: key }, { username: key }] },
    select: { id: true, username: true },
  });
  if (!user) return;

  const intAmount = Math.trunc(Math.abs(amount));
  if (intAmount <= 0) return;

  const idempotencyKey = `pm:${user.id}:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`;
  if (amount > 0) {
    const res = await centralPointsService.awardPoints({
      userId: user.id,
      amount: intAmount,
      category: 'warkop',
      activityCode: 'warkop_activity',
      idempotencyKey,
      description: reason || 'Poin aktivitas permainan/interaksi Warkop',
    });
    userPointsCache.set(user.id, res.balance);
    userPointsCache.set(user.username, res.balance);
  } else {
    const res = await centralPointsService.redeemPoints({
      userId: user.id,
      amount: intAmount,
      category: 'redemption',
      activityCode: 'warkop_adjustment',
      idempotencyKey,
      description: reason || 'Penyesuaian poin aktivitas Warkop',
    });
    userPointsCache.set(user.id, res.balance);
    userPointsCache.set(user.username, res.balance);
  }
}

export class PointsManager {
  public static async refreshAllBalancesFromDb(): Promise<number> {
    const accounts = await prisma.pointsAccount.findMany({
      select: { user_id: true, balance: true },
    });
    const userIds = accounts.map((a: { user_id: string }) => a.user_id);
    const users =
      userIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, username: true },
          })
        : [];
    const usernameById = new Map<string, string>(
      users.map((u: { id: string; username: string }) => [u.id, u.username])
    );

    for (const acc of accounts) {
      const bal = Number(acc.balance || 0);
      userPointsCache.set(acc.user_id, bal);
      const uname = usernameById.get(acc.user_id);
      if (uname) {
        userPointsCache.set(uname, bal);
      }
    }
    return accounts.length;
  }

  public static getPoints(key: string): number {
    if (!key) return 0;
    return userPointsCache.get(key) || 0;
  }

  public static setPoints(
    key: string,
    balance: number,
    allowNegative: boolean = false,
    _skipSync: boolean = false
  ): number {
    if (!key) return 0;
    const finalBalance = allowNegative ? balance : Math.max(0, balance);
    userPointsCache.set(key, finalBalance);
    return finalBalance;
  }

  public static addPoints(
    key: string,
    amount: number,
    allowNegative: boolean = false,
    _skipSync: boolean = false
  ): number {
    if (!key) return 0;
    const current = userPointsCache.get(key) || 0;
    const updated = allowNegative ? current + amount : Math.max(0, current + amount);
    userPointsCache.set(key, updated);

    persistDeltaToPostgres(
      key,
      amount,
      amount > 0 ? 'Poin aktivitas permainan/tebak-tebakan warkop' : 'Penyesuaian poin aktivitas warkop'
    ).catch((err) => {
      console.warn('[PointsManager] PostgreSQL persist failed (no JSON fallback):', err?.message || err);
    });

    return updated;
  }

  public static getAllPoints(): Record<string, number> {
    return Object.fromEntries(userPointsCache);
  }
}
