import assert from 'assert';
import { CentralPointsService } from '../src/services/centralPoints.service';

function createAtomicMockDb() {
  const accounts = new Map<string, any>();
  const users = new Map<string, any>([
    ['u_alice', { id: 'u_alice', username: 'alice', display_name: 'Alice', avatar_url: null, bmc_id: null }],
    ['u_bob', { id: 'u_bob', username: 'bob', display_name: 'Bob', avatar_url: null, bmc_id: null }],
  ]);
  const txs: any[] = [];
  const fraudEvents: any[] = [];
  const ledgerTxs: any[] = [];

  const db: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(db),
    pointsAccount: {
      findUnique: async ({ where }: any) => accounts.get(where.user_id) || null,
      findMany: async ({ orderBy, take }: any) => {
        const list = Array.from(accounts.values())
          .filter((a) => a.balance > 0)
          .sort((a, b) => (orderBy?.balance === 'desc' ? b.balance - a.balance : a.balance - b.balance))
          .slice(0, take || 25)
          .map((a) => ({ ...a, user: users.get(a.user_id) }));
        return list;
      },
      create: async ({ data }: any) => {
        const row = {
          id: `acc_${data.user_id}`,
          user_id: data.user_id,
          balance: data.balance ?? 0,
          lifetime_earned: data.lifetime_earned ?? 0,
          lifetime_redeemed: data.lifetime_redeemed ?? 0,
        };
        accounts.set(data.user_id, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const key = where.user_id || Array.from(accounts.values()).find((a) => a.id === where.id)?.user_id || '';
        const cur = accounts.get(key);
        const next = {
          ...cur,
          balance: data.balance ?? cur.balance,
          lifetime_earned: data.lifetime_earned ?? cur.lifetime_earned,
          lifetime_redeemed: data.lifetime_redeemed ?? cur.lifetime_redeemed,
        };
        accounts.set(key, next);
        return next;
      },
    },
    pointsTransaction: {
      findUnique: async ({ where }: any) => txs.find((t) => t.idempotency_key === where.idempotency_key) || null,
      findMany: async ({ where }: any) =>
        txs
          .filter((t) => t.user_id === where.user_id && (!where.activity_code || t.activity_code === where.activity_code))
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
      create: async ({ data }: any) => {
        if (txs.some((t) => t.idempotency_key === data.idempotency_key)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: `tx_${txs.length + 1}`, created_at: new Date(), ...data };
        txs.push(row);
        return row;
      },
    },
    fraudEvent: {
      create: async ({ data }: any) => {
        fraudEvents.push(data);
        return data;
      },
    },
    ledgerTransaction: {
      create: async ({ data }: any) => {
        const row = { id: `ltx_${ledgerTxs.length + 1}`, ...data };
        ledgerTxs.push(row);
        return row;
      },
    },
    ledgerEntry: {
      createMany: async () => ({ count: 2 }),
    },
  };
  return { db, txs, accounts };
}

async function runTests() {
  const svc = new CentralPointsService();
  const { db, txs } = createAtomicMockDb();

  console.log('1. Testing award points across categories (game, warkop, green, pustaka, referral)...');
  await svc.awardPoints(
    {
      userId: 'u_alice',
      amount: 25,
      category: 'game',
      activityCode: 'game_won',
      idempotencyKey: 'game:u_alice:match1',
      description: 'Menang Gapleh',
    },
    db
  );
  await svc.awardPoints(
    {
      userId: 'u_alice',
      amount: 50,
      category: 'referral',
      activityCode: 'referral_reward',
      idempotencyKey: 'ref:u_alice:u_bob',
      description: 'Bonus Referral',
    },
    db
  );
  await svc.awardPoints(
    {
      userId: 'u_bob',
      amount: 100,
      category: 'green',
      activityCode: 'green_verified',
      idempotencyKey: 'green:u_bob:sub1',
      description: 'Aksi Ngopi Green',
    },
    db
  );
  assert.strictEqual(await svc.getBalance('u_alice', db), 75);
  assert.strictEqual(await svc.getBalance('u_bob', db), 100);

  console.log('2. Testing idempotency & concurrent double-click protection...');
  const [d1, d2] = await Promise.all([
    svc.awardPoints(
      {
        userId: 'u_alice',
        amount: 25,
        category: 'pustaka',
        activityCode: 'library_tip',
        idempotencyKey: 'lib:u_alice:tip1',
        description: 'Tip Pustaka',
      },
      db
    ),
    svc.awardPoints(
      {
        userId: 'u_alice',
        amount: 25,
        category: 'pustaka',
        activityCode: 'library_tip',
        idempotencyKey: 'lib:u_alice:tip1',
        description: 'Tip Pustaka',
      },
      db
    ),
  ]);
  assert.strictEqual([d1, d2].filter((r) => !r.idempotent).length, 1);
  assert.strictEqual(await svc.getBalance('u_alice', db), 100);

  console.log('3. Testing redemption & preventing negative balance...');
  await svc.redeemPoints(
    {
      userId: 'u_alice',
      amount: 40,
      category: 'redemption',
      activityCode: 'voucher_redeem',
      idempotencyKey: 'redeem:u_alice:1',
      description: 'Tukar Kopi',
    },
    db
  );
  assert.strictEqual(await svc.getBalance('u_alice', db), 60);

  let negativeBlocked = false;
  try {
    await svc.redeemPoints(
      {
        userId: 'u_alice',
        amount: 999,
        category: 'redemption',
        activityCode: 'voucher_redeem',
        idempotencyKey: 'redeem:u_alice:over',
        description: 'Overdraft attempt',
      },
      db
    );
  } catch {
    negativeBlocked = true;
  }
  assert.strictEqual(negativeBlocked, true, 'Negative balance must be rejected');
  assert.strictEqual(await svc.getBalance('u_alice', db), 60);

  console.log('4. Testing leaderboard reads strictly from single PostgreSQL source...');
  const lb = await svc.getLeaderboard(10, db);
  assert.strictEqual(lb[0].id, 'u_bob');
  assert.strictEqual(lb[0].points, 100);
  assert.strictEqual(lb[1].id, 'u_alice');
  assert.strictEqual(lb[1].points, 60);

  console.log('5. Testing isolation between users & transaction history...');
  const aliceHist = await svc.getTransactionHistory('u_alice', 20, db);
  assert.ok(aliceHist.every((t: any) => t.user_id === 'u_alice'));
  assert.strictEqual(txs.filter((t) => t.user_id === 'u_bob').length, 1);

  console.log('6. Testing deterministic reconciliation simulation...');
  const plan = svc.computeReconciliationPlan({
    users: [
      { id: 'cce98fa4-d5b0-451e-88f7-94c307558993', username: 'albantani' },
      { id: 'fbe9cd87-2ea3-4da9-b6a4-1678d18233b0', username: 'saliwang_cute' },
    ],
    warkopJson: {
      'cce98fa4-d5b0-451e-88f7-94c307558993': 103226,
      albantani: 103226,
      'fbe9cd87-2ea3-4da9-b6a4-1678d18233b0': 19100,
      saliwang_cute: 19110,
    },
    pointsJsonMap: new Map(),
    pgBalanceMap: new Map([['cce98fa4-d5b0-451e-88f7-94c307558993', 95723]]),
  });
  assert.strictEqual(plan.totalPgBefore, 95723);
  assert.strictEqual(plan.totalUnifiedAfter, 103226 + 19110);
  assert.strictEqual(plan.totalDelta, 7503 + 19110);

  console.log('7. Testing applyReconciliationDelta (>500 pts exempt from daily cap, idempotent, & audit trail)...');
  const rec1 = await svc.applyReconciliationDelta(plan.entries[1], db, '20261205'); // saliwang_cute +19110
  assert.strictEqual(rec1.applied, true);
  assert.strictEqual(rec1.balanceAfter, 19110);
  const rec1Dup = await svc.applyReconciliationDelta(plan.entries[1], db, '20261205');
  assert.strictEqual(rec1Dup.applied, false);
  assert.strictEqual(rec1Dup.idempotent, true);
  assert.strictEqual(rec1Dup.balanceAfter, 19110);

  console.log('8. Testing mid-transaction failure rollback leaves balance untouched...');
  const balBeforeFail = await svc.getBalance('u_alice', db);
  const origTxCreate = db.pointsTransaction.create;
  db.pointsTransaction.create = async () => {
    throw new Error('Simulated DB mid-tx crash');
  };
  let rolledBack = false;
  try {
    await svc.awardPoints(
      {
        userId: 'u_alice',
        amount: 10,
        category: 'warkop',
        activityCode: 'warkop_chat',
        idempotencyKey: 'fail:u_alice:1',
        description: 'Should fail mid-tx',
      },
      {
        ...db,
        $transaction: async (fn: any) => {
          const snapshotBal = (await db.pointsAccount.findUnique({ where: { user_id: 'u_alice' } }))?.balance;
          try {
            return await fn(db);
          } catch (e) {
            await db.pointsAccount.update({ where: { user_id: 'u_alice' }, data: { balance: snapshotBal } });
            throw e;
          }
        },
      }
    );
  } catch {
    rolledBack = true;
  } finally {
    db.pointsTransaction.create = origTxCreate;
  }
  assert.strictEqual(rolledBack, true);
  assert.strictEqual(await svc.getBalance('u_alice', db), balBeforeFail);

  console.log('9. Testing restart persistence (fresh service instance reads same DB state)...');
  const svcAfterRestart = new CentralPointsService();
  assert.strictEqual(await svcAfterRestart.getBalance('u_alice', db), balBeforeFail);
  assert.strictEqual((await svcAfterRestart.getLeaderboard(5, db))[0].points, 19110);

  console.log('10. Verifying database unavailable fails safely (no JSON fallback)...');
  let dbFailThrown = false;
  try {
    await svc.awardPoints(
      {
        userId: 'u_alice',
        amount: 5,
        category: 'warkop',
        activityCode: 'warkop_chat',
        idempotencyKey: 'dbfail:1',
        description: 'DB down',
      },
      {
        $transaction: async () => {
          throw new Error('ECONNREFUSED PostgreSQL unavailable');
        },
      }
    );
  } catch (err: any) {
    dbFailThrown = String(err?.message || '').includes('PostgreSQL unavailable');
  }
  assert.strictEqual(dbFailThrown, true, 'Unavailable DB must fail safely without JSON fallback');

  console.log('11. Verifying PointsManager & points.service.ts never write to JSON files...');
  const fs = require('fs');
  const path = require('path');
  const pmSrc = fs.readFileSync(path.join(__dirname, '../src/utils/pointsManager.ts'), 'utf8');
  const psSrc = fs.readFileSync(path.join(__dirname, '../src/services/points.service.ts'), 'utf8');
  assert.strictEqual(pmSrc.includes('fs.writeFile'), false, 'pointsManager.ts must not call fs.writeFile');
  assert.strictEqual(psSrc.includes('fs.writeFile'), false, 'points.service.ts must not call fs.writeFile');

  console.log('ALL_CENTRAL_POINTS_SERVICE_TESTS_PASS');
}

runTests().catch((err) => {
  console.error('CENTRAL_POINTS_TEST_FAILED:', err);
  process.exit(1);
});
