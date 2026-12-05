import assert from 'assert';
import {
  claimDailyCheckinAtomic,
  getCheckinStatus,
  getJakartaDateString,
  getStreakRewardPoints,
} from '../src/services/ngopinomic/dailyCheckin.service';

// In-memory atomic Prisma mock faithfully modeling pointsAccount, pointsTransaction (unique idempotency_key), fraudEvent, & ledger
function createMockDb() {
  const accounts = new Map<string, { user_id: string; balance: number; lifetime_earned: number }>();
  const txs: any[] = [];
  const ledgerTxs: any[] = [];
  const fraudEvents: any[] = [];

  const db: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(db),
    pointsAccount: {
      findUnique: async ({ where }: any) => accounts.get(where.user_id) || null,
      upsert: async ({ where, create, update }: any) => {
        const cur = accounts.get(where.user_id);
        if (!cur) {
          const row = { user_id: where.user_id, balance: create.balance ?? 0, lifetime_earned: create.lifetime_earned ?? 0 };
          accounts.set(where.user_id, row);
          return row;
        }
        const next = {
          ...cur,
          balance: update.balance?.increment ? cur.balance + update.balance.increment : cur.balance,
          lifetime_earned: update.lifetime_earned?.increment
            ? cur.lifetime_earned + update.lifetime_earned.increment
            : cur.lifetime_earned,
        };
        accounts.set(where.user_id, next);
        return next;
      },
      create: async ({ data }: any) => {
        const row = { id: `acc_${data.user_id}`, user_id: data.user_id, balance: data.balance ?? 0, lifetime_earned: data.lifetime_earned ?? 0 };
        accounts.set(data.user_id, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const key = where.user_id || Array.from(accounts.values()).find((a) => a.id === where.id)?.user_id || '';
        const cur = accounts.get(key) || { id: where.id || `acc_${key}`, user_id: key, balance: 0, lifetime_earned: 0 };
        const next = {
          ...cur,
          balance: data.balance?.increment ? cur.balance + data.balance.increment : (data.balance ?? cur.balance),
          lifetime_earned: data.lifetime_earned?.increment
            ? cur.lifetime_earned + data.lifetime_earned.increment
            : (data.lifetime_earned ?? cur.lifetime_earned),
        };
        accounts.set(key, next);
        return next;
      },
    },
    pointsTransaction: {
      findUnique: async ({ where }: any) => txs.find((t) => t.idempotency_key === where.idempotency_key) || null,
      findMany: async ({ where }: any) =>
        txs
          .filter(
            (t) =>
              t.user_id === where.user_id &&
              (!where.activity_code || t.activity_code === where.activity_code) &&
              (!where.tx_type || t.tx_type === where.tx_type)
          )
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
      create: async ({ data }: any) => {
        if (txs.some((t) => t.idempotency_key === data.idempotency_key)) {
          const err: any = new Error('Unique constraint failed on idempotency_key');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: `ptx_${txs.length + 1}`, created_at: new Date(), ...data };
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
        ledgerTxs.push(data);
        return { id: `ltx_${ledgerTxs.length}`, ...data };
      },
    },
    ledgerEntry: {
      createMany: async () => ({ count: 2 }),
    },
    _txs: txs,
    _accounts: accounts,
  };
  return db;
}

async function runTests() {
  const db = createMockDb();
  const userId = 'user_albantani_test';

  console.log('1. Testing Asia/Jakarta date boundary (23:59 WIB vs 00:01 WIB)...');
  assert.strictEqual(getJakartaDateString(new Date('2026-12-05T16:59:00Z')), '2026-12-05'); // 23:59 WIB
  assert.strictEqual(getJakartaDateString(new Date('2026-12-05T17:01:00Z')), '2026-12-06'); // 00:01 WIB

  console.log('2. Testing 7 consecutive days check-in (Days 1..7, including Day 5 -> Day 6)...');
  const expectedRewards = [1, 3, 5, 7, 9, 11, 20];
  let expectedBalance = 0;

  for (let day = 1; day <= 7; day++) {
    // Use 00:30 WIB on each day (17:30 UTC previous day) to test midnight WIB boundary!
    const ts = new Date(Date.UTC(2026, 11, day, 17, 30, 0)); // Dec (day+1) 00:30 WIB
    const res = await claimDailyCheckinAtomic(db, userId, ts);
    assert.strictEqual(res.awarded, true, `Day ${day} must be awarded`);
    assert.strictEqual(res.streak, day, `Day ${day} streak must be ${day} (not reset to 1!)`);
    assert.strictEqual(res.pointsAdded, expectedRewards[day - 1]);
    expectedBalance += expectedRewards[day - 1];
    assert.strictEqual(res.newBalance, expectedBalance);
  }

  console.log('3. Testing Day 5 -> Day 6 explicit scenario at 23:45 WIB -> 00:15 WIB...');
  const user5 = 'user_day5_test';
  for (let d = 1; d <= 5; d++) {
    await claimDailyCheckinAtomic(db, user5, new Date(Date.UTC(2026, 11, 10 + d, 16, 45, 0))); // 23:45 WIB
  }
  const day6 = await claimDailyCheckinAtomic(db, user5, new Date(Date.UTC(2026, 11, 15, 17, 15, 0))); // Next day 00:15 WIB
  assert.strictEqual(day6.streak, 6, 'Day 5 followed by next WIB day must become Day 6, never Day 1');
  assert.strictEqual(day6.pointsAdded, 11);

  console.log('4. Testing duplicate claim on same WIB day & parallel double-click race...');
  const userRace = 'user_anakgajah_test';
  const raceDate = new Date('2026-12-05T05:00:00Z'); // 12:00 WIB
  const [r1, r2] = await Promise.all([
    claimDailyCheckinAtomic(db, userRace, raceDate),
    claimDailyCheckinAtomic(db, userRace, raceDate),
  ]);
  const awardedCount = [r1, r2].filter((r) => r.awarded).length;
  assert.strictEqual(awardedCount, 1, 'Parallel double-click must award exactly once');
  const raceTxs = db._txs.filter((t: any) => t.user_id === userRace);
  assert.strictEqual(raceTxs.length, 1, 'Only 1 transaction must exist in ledger');

  console.log('5. Testing retry after timeout does not duplicate points...');
  const retryRes = await claimDailyCheckinAtomic(db, userRace, raceDate);
  assert.strictEqual(retryRes.awarded, false);
  assert.strictEqual(retryRes.idempotent, true);
  assert.strictEqual(retryRes.checkedInToday, true);
  assert.strictEqual(retryRes.newBalance, 1);

  console.log('6. Testing status check (reminder read-only) does not alter streak or balance...');
  const statusBefore = await getCheckinStatus(db, userRace, raceDate);
  assert.strictEqual(statusBefore.checkedInToday, true);
  assert.strictEqual(statusBefore.streak, 1);
  assert.strictEqual(db._txs.filter((t: any) => t.user_id === userRace).length, 1);

  console.log('7. Testing daily 500 points cap enforcement...');
  const userCap = 'user_cap_test';
  db._txs.push({
    id: 'ptx_cap',
    user_id: userCap,
    activity_code: 'other_earn',
    tx_type: 'earn',
    amount: 500,
    idempotency_key: 'cap_fill_500',
    created_at: new Date(),
  });
  let capRejected = false;
  try {
    await claimDailyCheckinAtomic(db, userCap, new Date());
  } catch (err: any) {
    capRejected = String(err?.message || '').includes('500');
  }
  assert.strictEqual(capRejected, true, 'Daily 500 points cap must still be enforced');

  console.log('8. Verifying streak reward table cycle...');
  assert.strictEqual(getStreakRewardPoints(8), 1);

  console.log('ALL_DAILY_CHECKIN_TESTS_PASS');
}

runTests().catch((err) => {
  console.error('DAILY_CHECKIN_TEST_FAILED:', err);
  process.exit(1);
});
