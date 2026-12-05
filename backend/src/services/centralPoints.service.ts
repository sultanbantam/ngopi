import { prisma as defaultPrisma } from '../utils/prisma';
import { earnPoints, redeemPoints as economyRedeemPoints } from './ngopinomic/ngopinomicEconomy.service';
import { claimDailyCheckinAtomic, getCheckinStatus } from './ngopinomic/dailyCheckin.service';

export type PointsCategory =
  | 'daily_checkin'
  | 'referral'
  | 'game'
  | 'warkop'
  | 'community'
  | 'green'
  | 'pustaka'
  | 'ngopinomic'
  | 'redemption'
  | 'reconciliation';

export interface AwardPointsInput {
  userId: string;
  amount: number;
  category: PointsCategory;
  activityCode: string;
  idempotencyKey: string;
  description: string;
  metadata?: Record<string, any>;
}

export interface RedeemPointsInput {
  userId: string;
  amount: number;
  category: PointsCategory;
  activityCode: string;
  idempotencyKey: string;
  description: string;
  metadata?: Record<string, any>;
}

export interface TransferPointsInput {
  senderId: string;
  recipientId: string;
  amount: number;
  category: PointsCategory;
  debitActivityCode: string;
  creditActivityCode: string;
  idempotencyKey: string;
  debitDescription: string;
  creditDescription: string;
  metadata?: Record<string, any>;
}

export interface ReconciliationEntry {
  userId: string;
  username: string;
  warkopById: number;
  warkopByUsername: number;
  pointsJsonBalance: number;
  pgBalance: number;
  targetUnifiedBalance: number;
  reconciliationDelta: number;
  action: 'noop' | 'credit_opening_delta';
}

export class CentralPointsService {
  public async getBalance(userId: string, db: any = defaultPrisma): Promise<number> {
    const account = await db.pointsAccount.findUnique({
      where: { user_id: userId },
      select: { balance: true },
    });
    return Number(account?.balance ?? 0);
  }

  public async awardPoints(input: AwardPointsInput, db: any = defaultPrisma) {
    if (process.env.NGOPI_POINTS_FREEZE === 'true') {
      throw new Error('Sistem poin sedang dalam pemeliharaan singkat (freeze cutover).');
    }
    const run = async (tx: any) => {
      const res = await earnPoints(tx, {
        userId: input.userId,
        activityCode: input.activityCode,
        amount: input.amount,
        idempotencyKey: input.idempotencyKey,
        description: input.description,
        metadata: {
          ...(input.metadata || {}),
          category: input.category,
        },
      });
      const balance = await this.getBalance(input.userId, tx);
      return { ...res, balance };
    };

    try {
      if (typeof db.$transaction === 'function') {
        return await db.$transaction(async (tx: any) => run(tx));
      }
      return await run(db);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const existing = await db.pointsTransaction.findUnique({
          where: { idempotency_key: input.idempotencyKey },
        });
        const balance = await this.getBalance(input.userId, db);
        return { transaction: existing, idempotent: true, balance };
      }
      throw err;
    }
  }

  public async redeemPoints(input: RedeemPointsInput, db: any = defaultPrisma) {
    if (process.env.NGOPI_POINTS_FREEZE === 'true') {
      throw new Error('Sistem poin sedang dalam pemeliharaan singkat (freeze cutover).');
    }
    const run = async (tx: any) => {
      const res = await economyRedeemPoints(tx, {
        userId: input.userId,
        activityCode: input.activityCode,
        amount: input.amount,
        idempotencyKey: input.idempotencyKey,
        description: input.description,
        metadata: {
          ...(input.metadata || {}),
          category: input.category,
        },
      });
      const balance = await this.getBalance(input.userId, tx);
      return { ...res, balance };
    };

    try {
      if (typeof db.$transaction === 'function') {
        return await db.$transaction(async (tx: any) => run(tx));
      }
      return await run(db);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const existing = await db.pointsTransaction.findUnique({
          where: { idempotency_key: input.idempotencyKey },
        });
        const balance = await this.getBalance(input.userId, db);
        return { transaction: existing, idempotent: true, balance };
      }
      throw err;
    }
  }

  /**
   * Atomically transfers Ngopi Points from senderId to recipientId inside a single
   * PostgreSQL transaction so debit and credit succeed or roll back together.
   */
  public async transferPoints(
    input: TransferPointsInput,
    db: any = defaultPrisma
  ): Promise<{
    idempotent: boolean;
    senderBalance: number;
    recipientBalance: number;
    referenceCode: string;
  }> {
    if (process.env.NGOPI_POINTS_FREEZE === 'true') {
      throw new Error('Sistem poin sedang dalam pemeliharaan singkat (freeze cutover).');
    }
    if (!input.senderId || !input.recipientId) {
      throw new Error('Sender dan recipient diperlukan.');
    }
    if (input.senderId === input.recipientId) {
      throw new Error('Tidak dapat mentransfer Poin Ngopi ke akun sendiri.');
    }
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new Error('Jumlah transfer poin harus bilangan bulat positif.');
    }

    const debitKey = `${input.idempotencyKey}:debit`;
    const creditKey = `${input.idempotencyKey}:credit`;
    const baseRef = `TRF-${input.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`;

    const run = async (tx: any) => {
      const existingDebit = await tx.pointsTransaction.findUnique({
        where: { idempotency_key: debitKey },
      });
      if (existingDebit) {
        const [senderBalance, recipientBalance] = await Promise.all([
          this.getBalance(input.senderId, tx),
          this.getBalance(input.recipientId, tx),
        ]);
        return {
          idempotent: true,
          senderBalance,
          recipientBalance,
          referenceCode: existingDebit.reference_code || `${baseRef}-D`,
        };
      }

      const senderAccount = await tx.pointsAccount.findUnique({
        where: { user_id: input.senderId },
      });
      const senderBalBefore = Number(senderAccount?.balance ?? 0);
      if (!senderAccount || senderBalBefore < input.amount) {
        throw new Error(
          `Saldo Poin Ngopi tidak mencukupi. Saldo Anda: ${senderBalBefore.toLocaleString('id-ID')} Poin.`
        );
      }

      const senderBalAfter = senderBalBefore - input.amount;
      await tx.pointsAccount.update({
        where: { id: senderAccount.id },
        data: {
          balance: senderBalAfter,
          lifetime_redeemed: Number(senderAccount.lifetime_redeemed || 0) + input.amount,
        },
      });

      const debitRef = `${baseRef}-D`;
      await tx.pointsTransaction.create({
        data: {
          account_id: senderAccount.id,
          user_id: input.senderId,
          tx_type: 'redeem',
          activity_code: input.debitActivityCode,
          amount: -input.amount,
          balance_after: senderBalAfter,
          reference_code: debitRef,
          idempotency_key: debitKey,
          description: input.debitDescription,
          metadata: {
            ...(input.metadata || {}),
            category: input.category,
            counterpartyUserId: input.recipientId,
          },
        },
      });

      let recipientAccount = await tx.pointsAccount.findUnique({
        where: { user_id: input.recipientId },
      });
      if (!recipientAccount) {
        recipientAccount = await tx.pointsAccount.create({
          data: {
            user_id: input.recipientId,
            balance: 0,
            lifetime_earned: 0,
            lifetime_redeemed: 0,
          },
        });
      }

      const recipientBalAfter = Number(recipientAccount.balance || 0) + input.amount;
      await tx.pointsAccount.update({
        where: { id: recipientAccount.id },
        data: {
          balance: recipientBalAfter,
          lifetime_earned: Number(recipientAccount.lifetime_earned || 0) + input.amount,
        },
      });

      const creditRef = `${baseRef}-C`;
      await tx.pointsTransaction.create({
        data: {
          account_id: recipientAccount.id,
          user_id: input.recipientId,
          tx_type: 'earn',
          activity_code: input.creditActivityCode,
          amount: input.amount,
          balance_after: recipientBalAfter,
          reference_code: creditRef,
          idempotency_key: creditKey,
          description: input.creditDescription,
          metadata: {
            ...(input.metadata || {}),
            category: input.category,
            counterpartyUserId: input.senderId,
          },
        },
      });

      return {
        idempotent: false,
        senderBalance: senderBalAfter,
        recipientBalance: recipientBalAfter,
        referenceCode: debitRef,
      };
    };

    try {
      if (typeof db.$transaction === 'function') {
        return await db.$transaction(async (tx: any) => run(tx));
      }
      return await run(db);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const [senderBalance, recipientBalance] = await Promise.all([
          this.getBalance(input.senderId, db),
          this.getBalance(input.recipientId, db),
        ]);
        return {
          idempotent: true,
          senderBalance,
          recipientBalance,
          referenceCode: `${baseRef}-D`,
        };
      }
      throw err;
    }
  }

  public async getTransactionHistory(userId: string, limit = 50, db: any = defaultPrisma) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return db.pointsTransaction.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      take: safeLimit,
    });
  }

  public async getLeaderboard(limit = 25, db: any = defaultPrisma) {
    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const accounts = await db.pointsAccount.findMany({
      where: { balance: { gt: 0 } },
      orderBy: { balance: 'desc' },
      take: safeLimit,
    });

    const userIds = accounts.map((a: any) => a.user_id).filter(Boolean);
    let userMap = new Map<string, any>();
    if (userIds.length > 0 && typeof db.user?.findMany === 'function') {
      const users = await db.user.findMany({
        where: { id: { in: userIds } },
        select: {
          id: true,
          username: true,
          display_name: true,
          avatar_url: true,
          bmc_id: true,
        },
      });
      userMap = new Map(users.map((u: any) => [u.id, u]));
    }

    return accounts.map((acc: any) => {
      const u = acc.user || userMap.get(acc.user_id);
      return {
        id: u?.id || acc.user_id,
        username: u?.username || 'user',
        display_name: u?.display_name || null,
        avatar_url: u?.avatar_url || null,
        bmc_id: u?.bmc_id || null,
        points: Number(acc.balance || 0),
      };
    });
  }

  public async claimDailyCheckin(userId: string, db: any = defaultPrisma, now = new Date()) {
    return claimDailyCheckinAtomic(db, userId, now);
  }

  public async getDailyCheckinStatus(userId: string, db: any = defaultPrisma, now = new Date()) {
    return getCheckinStatus(db, userId, now);
  }

  /**
   * Computes deterministic, auditable opening reconciliation deltas without double-counting
   * or dropping any legitimate user balance across legacy JSON stores and PostgreSQL.
   */
  public computeReconciliationPlan(params: {
    users: Array<{ id: string; username: string }>;
    warkopJson: Record<string, number>;
    pointsJsonMap: Map<string, number>;
    pgBalanceMap: Map<string, number>;
  }): {
    entries: ReconciliationEntry[];
    totalPgBefore: number;
    totalUnifiedAfter: number;
    totalDelta: number;
  } {
    const entries: ReconciliationEntry[] = [];
    let totalPgBefore = 0;
    let totalUnifiedAfter = 0;
    let totalDelta = 0;

    for (const u of params.users) {
      const warkopById = Math.max(0, Math.floor(Number(params.warkopJson[u.id] || 0)));
      const warkopByUsername = Math.max(0, Math.floor(Number(params.warkopJson[u.username] || 0)));
      const pointsJsonBalance = Math.max(
        0,
        Math.floor(Number(params.pointsJsonMap.get(u.id) || params.pointsJsonMap.get(u.username) || 0))
      );
      const pgBalance = Math.max(0, Math.floor(Number(params.pgBalanceMap.get(u.id) || 0)));

      // Legacy stores mirrored the same Warkop points across id/username/points.json; never sum them.
      const targetUnifiedBalance = Math.max(warkopById, warkopByUsername, pointsJsonBalance, pgBalance);
      const reconciliationDelta = Math.max(0, targetUnifiedBalance - pgBalance);

      totalPgBefore += pgBalance;
      totalUnifiedAfter += targetUnifiedBalance;
      totalDelta += reconciliationDelta;

      if (targetUnifiedBalance > 0 || pgBalance > 0) {
        entries.push({
          userId: u.id,
          username: u.username,
          warkopById,
          warkopByUsername,
          pointsJsonBalance,
          pgBalance,
          targetUnifiedBalance,
          reconciliationDelta,
          action: reconciliationDelta > 0 ? 'credit_opening_delta' : 'noop',
        });
      }
    }

    return { entries, totalPgBefore, totalUnifiedAfter, totalDelta };
  }

  /**
   * Executes one idempotent opening reconciliation credit inside a DB transaction.
   * Exempt from the 500/day earn cap because it records pre-existing historical Warkop balances.
   */
  public async applyReconciliationDelta(
    entry: ReconciliationEntry,
    db: any = defaultPrisma,
    batchTag = '20261205'
  ): Promise<{ applied: boolean; idempotent: boolean; balanceAfter: number }> {
    if (entry.reconciliationDelta <= 0) {
      return { applied: false, idempotent: false, balanceAfter: entry.pgBalance };
    }

    const idempotencyKey = `reconcile:opening:${batchTag}:${entry.userId}`;
    const run = async (tx: any) => {
      const existing = await tx.pointsTransaction.findUnique({
        where: { idempotency_key: idempotencyKey },
      });
      if (existing) {
        const curBal = await this.getBalance(entry.userId, tx);
        return { applied: false, idempotent: true, balanceAfter: curBal };
      }

      let account = await tx.pointsAccount.findUnique({ where: { user_id: entry.userId } });
      if (!account) {
        account = await tx.pointsAccount.create({
          data: { user_id: entry.userId, balance: 0, lifetime_earned: 0, lifetime_redeemed: 0 },
        });
      }

      const balanceBefore = Number(account.balance || 0);
      const balanceAfter = balanceBefore + entry.reconciliationDelta;

      await tx.pointsAccount.update({
        where: { id: account.id },
        data: {
          balance: balanceAfter,
          lifetime_earned: Number(account.lifetime_earned || 0) + entry.reconciliationDelta,
        },
      });

      const referenceCode = `REC-${batchTag}-${entry.userId}`;

      await tx.pointsTransaction.create({
        data: {
          account_id: account.id,
          user_id: entry.userId,
          tx_type: 'earn',
          activity_code: 'opening_reconciliation',
          amount: entry.reconciliationDelta,
          balance_after: balanceAfter,
          reference_code: referenceCode,
          idempotency_key: idempotencyKey,
          description: 'Rekonsiliasi saldo historis Warkop ke Ngopi Points Ledger',
          metadata: {
            source: 'points_unification_reconciliation',
            batchTag,
            warkopById: entry.warkopById,
            warkopByUsername: entry.warkopByUsername,
            pointsJsonBalance: entry.pointsJsonBalance,
            pgBefore: balanceBefore,
            targetUnified: entry.targetUnifiedBalance,
          },
        },
      });

      return { applied: true, idempotent: false, balanceAfter };
    };

    try {
      if (typeof db.$transaction === 'function') {
        return await db.$transaction(async (tx: any) => run(tx));
      }
      return await run(db);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const curBal = await this.getBalance(entry.userId, db);
        return { applied: false, idempotent: true, balanceAfter: curBal };
      }
      throw err;
    }
  }
}

export const centralPointsService = new CentralPointsService();
