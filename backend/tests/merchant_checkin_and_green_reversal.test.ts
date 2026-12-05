import assert from 'assert';
import { MerchantService } from '../src/services/merchant.service';
import { centralPointsService } from '../src/services/centralPoints.service';
import { PointsManager } from '../src/utils/pointsManager';
import { pointsEconomyService } from '../src/services/points.service';
import { prisma } from '../src/utils/prisma';
import { verifyGreenSubmission } from '../src/services/green/greenSubmission.service';

async function runTests() {
  console.log('--- Starting P0 Merchant QR Check-in & P1 Green Reversal Tests ---');

  // In-memory Prisma/CentralPoints mock store
  const balances = new Map<string, number>();
  const idempotencyKeys = new Set<string>();
  const dbCheckins: any[] = [];
  let awardCalls = 0;

  const origAward = centralPointsService.awardPoints.bind(centralPointsService);
  const origPmAdd = PointsManager.addPoints;
  const origEconAdd = pointsEconomyService.addDirectPoints.bind(pointsEconomyService);
  const origCheckinFind = (prisma as any).merchantCheckin?.findFirst;
  const origCheckinCreate = (prisma as any).merchantCheckin?.create;

  let pmAddCalls = 0;
  let econAddCalls = 0;
  let forceDbFailureOnce = false;

  (PointsManager as any).addPoints = () => {
    pmAddCalls++;
    throw new Error('PointsManager.addPoints must NOT be called by MerchantService.processCheckin');
  };
  (pointsEconomyService as any).addDirectPoints = () => {
    econAddCalls++;
    throw new Error('pointsEconomyService.addDirectPoints must NOT be called by MerchantService.processCheckin');
  };

  (centralPointsService as any).awardPoints = async (input: any) => {
    awardCalls++;
    if (forceDbFailureOnce) {
      forceDbFailureOnce = false;
      throw new Error('Simulated PostgreSQL transient connection failure');
    }
    if (idempotencyKeys.has(input.idempotencyKey)) {
      return {
        transaction: { id: 'tx_idem', idempotency_key: input.idempotencyKey },
        idempotent: true,
        balance: balances.get(input.userId) || 0,
      };
    }
    idempotencyKeys.add(input.idempotencyKey);
    const nextBal = (balances.get(input.userId) || 0) + input.amount;
    balances.set(input.userId, nextBal);
    return {
      transaction: { id: `tx_${awardCalls}`, idempotency_key: input.idempotencyKey },
      idempotent: false,
      balance: nextBal,
    };
  };

  (prisma as any).merchantCheckin = {
    findFirst: async ({ where }: any) => {
      return (
        dbCheckins.find(
          (c) =>
            c.merchant_id === where.merchant_id &&
            c.user_id === where.user_id &&
            c.created_at >= where.created_at.gte
        ) || null
      );
    },
    create: async ({ data }: any) => {
      const row = { id: `chk_${dbCheckins.length + 1}`, ...data, created_at: new Date() };
      dbCheckins.push(row);
      return row;
    },
  };

  try {
    // 1. Single award
    console.log('1. Testing single award via CentralPointsService...');
    const u1 = `merchant_u1_${Date.now()}`;
    const res1 = await MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u1, 'tester_u1');
    assert.strictEqual(res1.success, true);
    assert.strictEqual(res1.pointsAwarded, 50);
    assert.strictEqual(res1.newTotalPoints, 50);
    assert.strictEqual(balances.get(u1), 50);
    assert.strictEqual(awardCalls, 1);
    assert.strictEqual(pmAddCalls, 0);
    assert.strictEqual(econAddCalls, 0);

    // 2. Duplicate request on same day
    console.log('2. Testing duplicate check-in rejection...');
    const resDup = await MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u1, 'tester_u1');
    assert.strictEqual(resDup.success, false);
    assert.strictEqual(resDup.alreadyCheckedIn, true);
    assert.strictEqual(balances.get(u1), 50);
    assert.strictEqual(awardCalls, 1);

    // 3. Concurrent requests
    console.log('3. Testing concurrent check-in requests (3x Promise.all)...');
    const u2 = `merchant_u2_${Date.now()}`;
    const concurrent = await Promise.all([
      MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u2, 'tester_u2'),
      MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u2, 'tester_u2'),
      MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u2, 'tester_u2'),
    ]);
    const successes = concurrent.filter((r) => r.success);
    const alreadyChecked = concurrent.filter((r) => r.alreadyCheckedIn);
    assert.strictEqual(successes.length, 1, 'Exactly one concurrent check-in should succeed');
    assert.strictEqual(alreadyChecked.length, 2, 'Two concurrent check-ins should be rejected');
    assert.strictEqual(balances.get(u2), 50, 'Balance must increase by exactly 50');

    // 4. DB failure and safe retry
    console.log('4. Testing DB failure leaves balance unchanged and retry succeeds once...');
    const u3 = `merchant_u3_${Date.now()}`;
    forceDbFailureOnce = true;
    const failRes = await MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u3, 'tester_u3');
    assert.strictEqual(failRes.success, false);
    assert.strictEqual(balances.get(u3) || 0, 0, 'Balance must remain 0 after DB failure');

    const retryRes = await MerchantService.processCheckin('NGOPI_WARKOP_SEDUH', u3, 'tester_u3');
    assert.strictEqual(retryRes.success, true);
    assert.strictEqual(retryRes.pointsAwarded, 50);
    assert.strictEqual(balances.get(u3), 50, 'Retry must award exactly 50 points');

    // 5. P1 Ngopi Green reversal populates account_id & reference_code
    console.log('5. Testing Ngopi Green reversal populates account_id and reference_code...');
    let createdReversalTx: any = null;
    const mockDb: any = {
      greenSubmission: {
        findUnique: async () => ({
          id: 'sub_test_1',
          user_id: 'green_user_1',
          status: 'verified',
          awarded_points: 30,
          activity_type_code: 'plant_bamboo',
        }),
        update: async ({ data }: any) => ({ id: 'sub_test_1', ...data }),
      },
      $transaction: async (fn: any) =>
        fn({
          pointsAccount: {
            findUnique: async () => ({ id: 'acc_green_1', user_id: 'green_user_1', balance: 100 }),
            update: async ({ data }: any) => ({ id: 'acc_green_1', ...data }),
          },
          pointsTransaction: {
            create: async ({ data }: any) => {
              createdReversalTx = data;
              return { id: 'tx_rev_1', ...data };
            },
          },
          greenSubmission: {
            update: async ({ data }: any) => ({ id: 'sub_test_1', ...data }),
          },
          greenVerification: {
            create: async ({ data }: any) => data,
          },
          greenAuditLog: {
            create: async ({ data }: any) => data,
          },
        }),
    };

    await verifyGreenSubmission(mockDb, {
      submissionId: 'sub_test_1',
      reviewerUserId: 'admin_1',
      decision: 'reversed',
      reason: 'Foto duplikat terdeteksi',
    });

    assert(createdReversalTx, 'Reversal transaction must be created');
    assert.strictEqual(createdReversalTx.account_id, 'acc_green_1');
    assert.strictEqual(createdReversalTx.reference_code, 'GRN-REV-sub_test_1');
    assert.strictEqual(createdReversalTx.amount, -30);
    assert.strictEqual(createdReversalTx.balance_after, 70);

    console.log('ALL_MERCHANT_CHECKIN_AND_GREEN_REVERSAL_TESTS_PASS');
  } finally {
    (centralPointsService as any).awardPoints = origAward;
    (PointsManager as any).addPoints = origPmAdd;
    (pointsEconomyService as any).addDirectPoints = origEconAdd;
    if ((prisma as any).merchantCheckin) {
      (prisma as any).merchantCheckin.findFirst = origCheckinFind;
      (prisma as any).merchantCheckin.create = origCheckinCreate;
    }
  }
}

runTests().catch((err) => {
  console.error('TEST_FAILED:', err);
  process.exit(1);
});
