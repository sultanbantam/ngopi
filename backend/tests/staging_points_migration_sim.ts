import assert from 'assert';
import crypto from 'crypto';
import { prisma } from '../src/utils/prisma';
import { CentralPointsService } from '../src/services/centralPoints.service';

// Exact 48 non-zero account balances from production read-only preflight
const NON_ZERO_SNAPSHOT = [
  { name: 'albantani', lb: 103226, pg: 95723 },
  { name: 'saliwang_cute', lb: 19110, pg: 0 },
  { name: 'rae111', lb: 11130, pg: 0 },
  { name: 'setiadjin.a', lb: 6772, pg: 0 },
  { name: 'sultanbantam', lb: 1000, pg: 0 },
  { name: 'nuel', lb: 901, pg: 0 },
  { name: 'ngopi', lb: 620, pg: 620 },
  { name: 'ngopikawan', lb: 276, pg: 0 },
  { name: 'sun_tea', lb: 250, pg: 0 },
  { name: 'alfi', lb: 170, pg: 170 },
  { name: 'demo_google', lb: 163, pg: 163 },
  { name: 'bjo', lb: 150, pg: 0 },
  { name: 'hilman', lb: 150, pg: 0 },
  { name: 'ngopiyuk', lb: 140, pg: 0 },
  { name: 'jawara', lb: 102, pg: 51 },
  { name: 'azhar', lb: 100, pg: 0 },
  { name: 'jems', lb: 100, pg: 0 },
  { name: 'spectre', lb: 100, pg: 0 },
  { name: 'gobenzo', lb: 80, pg: 0 },
  { name: 'iamucok', lb: 70, pg: 0 },
  { name: 'mohamadamin', lb: 61, pg: 1 },
  { name: 'malam', lb: 60, pg: 0 },
  { name: 'yuno', lb: 56, pg: 46 },
  { name: 'perpubi', lb: 52, pg: 52 },
  { name: 'subhan19', lb: 50, pg: 0 },
  { name: 'kopibambu', lb: 36, pg: 35 },
  { name: 'simplemente', lb: 20, pg: 0 },
  { name: 'kawanlama', lb: 12, pg: 0 },
  { name: 'djdjdj', lb: 10, pg: 0 },
  { name: 'ethadi', lb: 10, pg: 0 },
  { name: 'garpheet', lb: 10, pg: 0 },
  { name: 'gemma_0', lb: 10, pg: 0 },
  { name: 'hfs2026', lb: 10, pg: 0 },
  { name: 'ibnu', lb: 10, pg: 0 },
  { name: 'ikhwan', lb: 10, pg: 0 },
  { name: 'lay', lb: 10, pg: 0 },
  { name: 'leo', lb: 10, pg: 0 },
  { name: 'nusamart', lb: 10, pg: 0 },
  { name: 'ojan', lb: 10, pg: 0 },
  { name: 'purwandono', lb: 10, pg: 0 },
  { name: 'petani', lb: 2, pg: 1 },
  { name: 'bigboss', lb: 1, pg: 1 },
  { name: 'coffee', lb: 1, pg: 1 },
  { name: 'dikopi', lb: 1, pg: 0 },
  { name: 'jaro', lb: 1, pg: 1 },
  { name: 'kopiuwong', lb: 1, pg: 0 },
  { name: 'lilupita', lb: 1, pg: 1 },
  { name: 'warung', lb: 1, pg: 0 },
];

async function runStagingSimulation() {
  // Safety check: refuse to run against production host
  const dbUrl = String(process.env.DATABASE_URL || '');
  if (!dbUrl.includes('127.0.0.1:5439') && !dbUrl.includes('localhost:5439')) {
    throw new Error('Staging simulation must only run against isolated staging DB on port 5439');
  }

  const runId = crypto.randomBytes(4).toString('hex');
  const svc = new CentralPointsService();
  const createdUserIds: string[] = [];

  try {
    console.log(`1. Seeding 176 isolated staging users (runId=${runId})...`);
    const simUsers: Array<{ id: string; username: string }> = [];
    const warkopJson: Record<string, number> = {};
    const pgBalanceMap = new Map<string, number>();

    for (let i = 0; i < 176; i++) {
      const snap = NON_ZERO_SNAPSHOT[i];
      const uid = `stage_sim_${runId}_${i}`;
      const uname = snap ? `stage_${snap.name}_${runId}` : `stage_zero_${runId}_${i}`;
      await prisma.user.create({
        data: {
          id: uid,
          username: uname,
          password_hash: 'staging_hash',
          display_name: snap ? snap.name : uname,
        },
      });
      createdUserIds.push(uid);
      simUsers.push({ id: uid, username: uname });

      if (snap) {
        warkopJson[uid] = snap.lb;
        warkopJson[uname] = snap.lb;
        if (snap.pg > 0) {
          await prisma.pointsAccount.create({
            data: { user_id: uid, balance: snap.pg, lifetime_earned: snap.pg },
          });
          pgBalanceMap.set(uid, snap.pg);
        }
      }
    }

    console.log('2. Computing reconciliation plan & applying to staging PostgreSQL...');
    const plan = svc.computeReconciliationPlan({
      users: simUsers,
      warkopJson,
      pointsJsonMap: new Map(),
      pgBalanceMap,
    });
    assert.strictEqual(plan.totalPgBefore, 96866);
    assert.strictEqual(plan.totalUnifiedAfter, 145086);
    assert.strictEqual(plan.totalDelta, 48220);

    let appliedCount = 0;
    for (const entry of plan.entries) {
      const res = await svc.applyReconciliationDelta(entry, prisma, `stage_${runId}`);
      if (res.applied) appliedCount++;
    }
    assert.strictEqual(appliedCount, 40, 'Exactly 40 accounts should receive opening delta');

    // Re-run reconciliation to verify idempotency on real PostgreSQL
    for (const entry of plan.entries) {
      const dupRes = await svc.applyReconciliationDelta(entry, prisma, `stage_${runId}`);
      assert.strictEqual(dupRes.applied, false);
    }

    const albantaniId = createdUserIds[0];
    assert.strictEqual(await svc.getBalance(albantaniId, prisma), 103226);

    const totalSumAfter = await prisma.pointsAccount.aggregate({
      where: { user_id: { in: createdUserIds } },
      _sum: { balance: true },
    });
    assert.strictEqual(totalSumAfter._sum.balance, 145086);

    console.log('3. Executing post-reconciliation Warkop + Ngopinomic + Daily Check-in transactions...');
    await svc.awardPoints(
      {
        userId: albantaniId,
        amount: 25,
        category: 'game',
        activityCode: 'game_won',
        idempotencyKey: `stage:game:${runId}`,
        description: 'Staging Gapleh Win',
      },
      prisma
    );
    const checkinRes = await svc.claimDailyCheckin(albantaniId, prisma);
    assert.strictEqual(checkinRes.awarded, true);
    assert.strictEqual(checkinRes.pointsAdded, 1);

    await svc.redeemPoints(
      {
        userId: albantaniId,
        amount: 10,
        category: 'redemption',
        activityCode: 'staging_redeem',
        idempotencyKey: `stage:redeem:${runId}`,
        description: 'Staging Redeem',
      },
      prisma
    );

    const expectedAlbantani = 103226 + 25 + 1 - 10;
    const svcRestarted = new CentralPointsService();
    assert.strictEqual(await svcRestarted.getBalance(albantaniId, prisma), expectedAlbantani);

    const lb = await svcRestarted.getLeaderboard(5, prisma);
    assert.strictEqual(lb[0].id, albantaniId);
    assert.strictEqual(lb[0].points, expectedAlbantani);

    console.log('ALL_STAGING_176_ACCOUNT_MIGRATION_SIMULATION_PASS');
  } finally {
    await prisma.pointsTransaction.deleteMany({ where: { user_id: { in: createdUserIds } } }).catch(() => {});
    await prisma.pointsAccount.deleteMany({ where: { user_id: { in: createdUserIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

runStagingSimulation().catch((err) => {
  console.error('STAGING_SIMULATION_FAILED:', err);
  process.exit(1);
});
