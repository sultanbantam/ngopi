import fs from 'fs';
import path from 'path';
import { prisma } from '../utils/prisma';
import { centralPointsService } from '../services/centralPoints.service';

async function main() {
  const execute = process.argv.includes('--execute');
  const batchTag = '20261205';

  const warkopPath = path.join(__dirname, '../../uploads/warkop_points.json');
  const pointsEconPath = path.join(__dirname, '../../uploads/points_economy.json');

  const warkopJson: Record<string, number> = fs.existsSync(warkopPath)
    ? JSON.parse(fs.readFileSync(warkopPath, 'utf-8'))
    : {};

  const pointsJsonMap = new Map<string, number>();
  if (fs.existsSync(pointsEconPath)) {
    const rawEcon = JSON.parse(fs.readFileSync(pointsEconPath, 'utf-8'));
    const usersObj = rawEcon?.users || rawEcon || {};
    for (const [k, v] of Object.entries<any>(usersObj)) {
      const bal = Number(v?.balance ?? v ?? 0);
      if (Number.isFinite(bal) && bal > 0) {
        pointsJsonMap.set(k, Math.floor(bal));
      }
    }
  }

  const [users, pgAccounts] = await Promise.all([
    prisma.user.findMany({ select: { id: true, username: true } }),
    prisma.pointsAccount.findMany({ select: { user_id: true, balance: true } }),
  ]);

  const pgBalanceMap = new Map<string, number>();
  for (const acc of pgAccounts) {
    pgBalanceMap.set(acc.user_id, Number(acc.balance || 0));
  }

  const plan = centralPointsService.computeReconciliationPlan({
    users,
    warkopJson,
    pointsJsonMap,
    pgBalanceMap,
  });

  const toCredit = plan.entries.filter((e) => e.reconciliationDelta > 0);
  const albantani = plan.entries.find((e) => e.username === 'albantani');

  console.log(
    JSON.stringify(
      {
        mode: execute ? 'EXECUTE' : 'DRY_RUN',
        totalUsers: users.length,
        nonZeroAccounts: plan.entries.length,
        accountsWithPositiveDelta: toCredit.length,
        totalPgBefore: plan.totalPgBefore,
        totalUnifiedAfter: plan.totalUnifiedAfter,
        totalDelta: plan.totalDelta,
        albantaniBefore: albantani?.pgBalance ?? 0,
        albantaniTarget: albantani?.targetUnifiedBalance ?? 0,
        albantaniDelta: albantani?.reconciliationDelta ?? 0,
      },
      null,
      2
    )
  );

  if (!execute) {
    await prisma.$disconnect();
    return;
  }

  let appliedCount = 0;
  let idempotentCount = 0;
  for (const entry of toCredit) {
    const res = await centralPointsService.applyReconciliationDelta(entry, prisma, batchTag);
    if (res.applied) appliedCount++;
    if (res.idempotent) idempotentCount++;
  }

  const postAccounts = await prisma.pointsAccount.findMany({ select: { user_id: true, balance: true } });
  const postSum = postAccounts.reduce((acc: number, a: any) => acc + Number(a.balance || 0), 0);
  const albantaniUser = users.find((u: { id: string; username: string }) => u.username === 'albantani');
  const albantaniPost = albantaniUser
    ? Number(postAccounts.find((a: any) => a.user_id === albantaniUser.id)?.balance || 0)
    : 0;

  console.log(
    JSON.stringify(
      {
        appliedCount,
        idempotentCount,
        postTotalAccounts: postAccounts.length,
        postSum,
        albantaniPost,
      },
      null,
      2
    )
  );

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('RECONCILIATION_ERROR:', err);
  process.exit(1);
});
