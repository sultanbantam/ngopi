import assert from 'assert';
import crypto from 'crypto';
import { prisma } from '../src/utils/prisma';
import { CentralPointsService, centralPointsService } from '../src/services/centralPoints.service';
import { ChessProService } from '../src/services/chessPro.service';

async function runTests() {
  console.log('--- Starting P1 & P2 Points Integration Tests (PostgreSQL) ---');
  const runId = crypto.randomBytes(4).toString('hex');
  const senderId = `p1_sender_${runId}`;
  const recipientId = `p1_recip_${runId}`;
  const authorId = `p1_author_${runId}`;
  const chessUserId = `p2_chess_${runId}`;

  // Seed staging accounts
  for (const [uid, bal] of [
    [senderId, 2000],
    [recipientId, 100],
    [authorId, 50],
    [chessUserId, 0],
  ] as const) {
    await prisma.user.create({
      data: {
        id: uid,
        username: uid,
        display_name: uid,
        password_hash: 'test_hash',
      },
    });
    if (bal > 0) {
      const acc = await prisma.pointsAccount.create({
        data: { user_id: uid, balance: bal, lifetime_earned: bal, lifetime_redeemed: 0 },
      });
      assert(acc.id);
    }
  }

  try {
    // 1. Successful P2P transfer (> 500 pts to verify exemption from 500/day earn cap)
    console.log('1. Testing successful atomic P2P transfer (800 pts)...');
    const trf1 = await centralPointsService.transferPoints({
      senderId,
      recipientId,
      amount: 800,
      category: 'ngopinomic',
      debitActivityCode: 'p2p_transfer_out',
      creditActivityCode: 'p2p_transfer_in',
      idempotencyKey: `p2p_ok_${runId}`,
      debitDescription: 'Transfer P2P test',
      creditDescription: 'Terima P2P test',
    });
    assert.strictEqual(trf1.idempotent, false);
    assert.strictEqual(trf1.senderBalance, 1200);
    assert.strictEqual(trf1.recipientBalance, 900);
    assert.strictEqual(await centralPointsService.getBalance(senderId), 1200);
    assert.strictEqual(await centralPointsService.getBalance(recipientId), 900);

    // 2. Insufficient balance
    console.log('2. Testing insufficient balance rejection...');
    let insuffErr = false;
    try {
      await centralPointsService.transferPoints({
        senderId,
        recipientId,
        amount: 5000,
        category: 'ngopinomic',
        debitActivityCode: 'p2p_transfer_out',
        creditActivityCode: 'p2p_transfer_in',
        idempotencyKey: `p2p_insuff_${runId}`,
        debitDescription: 'Should fail',
        creditDescription: 'Should fail',
      });
    } catch (e: any) {
      insuffErr = String(e?.message || '').includes('tidak mencukupi');
    }
    assert.strictEqual(insuffErr, true, 'Must throw insufficient balance error');
    assert.strictEqual(await centralPointsService.getBalance(senderId), 1200);
    assert.strictEqual(await centralPointsService.getBalance(recipientId), 900);

    // 3. Concurrent duplicate transfer
    console.log('3. Testing concurrent duplicate P2P transfer (3x Promise.all)...');
    const dupResults = await Promise.all([
      centralPointsService.transferPoints({
        senderId,
        recipientId,
        amount: 200,
        category: 'ngopinomic',
        debitActivityCode: 'p2p_transfer_out',
        creditActivityCode: 'p2p_transfer_in',
        idempotencyKey: `p2p_dup_${runId}`,
        debitDescription: 'Dup transfer',
        creditDescription: 'Dup receive',
      }),
      centralPointsService.transferPoints({
        senderId,
        recipientId,
        amount: 200,
        category: 'ngopinomic',
        debitActivityCode: 'p2p_transfer_out',
        creditActivityCode: 'p2p_transfer_in',
        idempotencyKey: `p2p_dup_${runId}`,
        debitDescription: 'Dup transfer',
        creditDescription: 'Dup receive',
      }),
      centralPointsService.transferPoints({
        senderId,
        recipientId,
        amount: 200,
        category: 'ngopinomic',
        debitActivityCode: 'p2p_transfer_out',
        creditActivityCode: 'p2p_transfer_in',
        idempotencyKey: `p2p_dup_${runId}`,
        debitDescription: 'Dup transfer',
        creditDescription: 'Dup receive',
      }),
    ]);
    assert.strictEqual(dupResults.filter((r) => !r.idempotent).length, 1);
    assert.strictEqual(await centralPointsService.getBalance(senderId), 1000);
    assert.strictEqual(await centralPointsService.getBalance(recipientId), 1100);

    // 4. Database rollback on failure mid-transaction
    console.log('4. Testing database rollback when mid-transaction step fails...');
    let rolledBack = false;
    try {
      await prisma.$transaction(async (tx: any) => {
        await centralPointsService.transferPoints(
          {
            senderId,
            recipientId,
            amount: 300,
            category: 'ngopinomic',
            debitActivityCode: 'p2p_transfer_out',
            creditActivityCode: 'p2p_transfer_in',
            idempotencyKey: `p2p_rb_${runId}`,
            debitDescription: 'Rollback test',
            creditDescription: 'Rollback test',
          },
          tx
        );
        throw new Error('Simulated downstream failure after transfer');
      });
    } catch {
      rolledBack = true;
    }
    assert.strictEqual(rolledBack, true);
    assert.strictEqual(await centralPointsService.getBalance(senderId), 1000, 'Sender balance must roll back');
    assert.strictEqual(await centralPointsService.getBalance(recipientId), 1100, 'Recipient balance must roll back');

    // 5. Successful Pustaka tip (atomic with libraryTip + libraryWork)
    console.log('5. Testing successful atomic Pustaka tip...');
    const work = await prisma.libraryWork.create({
      data: {
        author_id: authorId,
        author_username: authorId,
        author_name: authorId,
        title: `Karya Audit ${runId}`,
        synopsis: 'Sinopsis test',
        category: 'cerpen',
        status: 'published',
      },
    });
    const tipOk = await prisma.$transaction(async (tx: any) => {
      const trf = await centralPointsService.transferPoints(
        {
          senderId,
          recipientId: authorId,
          amount: 250,
          category: 'pustaka',
          debitActivityCode: 'pustaka_tip_out',
          creditActivityCode: 'pustaka_tip_in',
          idempotencyKey: `tip_ok_${runId}`,
          debitDescription: 'Tip Pustaka test',
          creditDescription: 'Terima Tip Pustaka test',
        },
        tx
      );
      await tx.libraryTip.create({
        data: {
          work_id: work.id,
          from_user_id: senderId,
          to_user_id: authorId,
          amount: 250,
          message: 'Keren!',
        },
      });
      await tx.libraryWork.update({
        where: { id: work.id },
        data: { total_tip_points: { increment: 250 } },
      });
      return trf;
    });
    assert.strictEqual(tipOk.senderBalance, 750);
    assert.strictEqual(tipOk.recipientBalance, 300);
    const updatedWork = await prisma.libraryWork.findUnique({ where: { id: work.id } });
    assert.strictEqual(updatedWork?.total_tip_points, 250);

    // 6. Pustaka tip failure and rollback
    console.log('6. Testing Pustaka tip failure and full rollback...');
    let tipFailed = false;
    try {
      await prisma.$transaction(async (tx: any) => {
        await centralPointsService.transferPoints(
          {
            senderId,
            recipientId: authorId,
            amount: 100,
            category: 'pustaka',
            debitActivityCode: 'pustaka_tip_out',
            creditActivityCode: 'pustaka_tip_in',
            idempotencyKey: `tip_rb_${runId}`,
            debitDescription: 'Tip rollback test',
            creditDescription: 'Tip rollback test',
          },
          tx
        );
        throw new Error('Simulated libraryTip insert failure');
      });
    } catch {
      tipFailed = true;
    }
    assert.strictEqual(tipFailed, true);
    assert.strictEqual(await centralPointsService.getBalance(senderId), 750);
    assert.strictEqual(await centralPointsService.getBalance(authorId), 300);

    // 7. Chess Pro and Gapleh reward persistence
    console.log('7. Testing Chess Pro & Gapleh referral reward persistence across fresh service instance...');
    const matchRes = await ChessProService.startMatch({
      userId: chessUserId,
      username: chessUserId,
      botLevel: 1,
    });
    const chessRes = await ChessProService.finishMatch({
      matchId: matchRes.match_id,
      userId: chessUserId,
      username: chessUserId,
      result: 'win',
      durationSec: 15,
    });
    assert(chessRes.points_changed > 0, 'Chess win must award points');
    const freshSvc = new CentralPointsService();
    const chessBal = await freshSvc.getBalance(chessUserId);
    assert.strictEqual(chessBal, chessRes.points_changed, 'Chess reward must persist in PostgreSQL');

    const gaplehRef1 = await freshSvc.awardPoints({
      userId: chessUserId,
      amount: 50,
      category: 'referral',
      activityCode: 'gapleh_share_referral',
      idempotencyKey: `gapleh_referral:${chessUserId}:${senderId}`,
      description: 'Gapleh referral test',
    });
    assert.strictEqual(gaplehRef1.idempotent, false);
    const gaplehRefDup = await freshSvc.awardPoints({
      userId: chessUserId,
      amount: 50,
      category: 'referral',
      activityCode: 'gapleh_share_referral',
      idempotencyKey: `gapleh_referral:${chessUserId}:${senderId}`,
      description: 'Gapleh referral test',
    });
    assert.strictEqual(gaplehRefDup.idempotent, true);
    assert.strictEqual(await freshSvc.getBalance(chessUserId), chessBal + 50);

    // 8. Pustaka AI reward > 500 pts (1,340 pts) bypasses 500/day cap cleanly
    console.log('8. Testing Pustaka AI reward (1,340 pts) succeeds via CentralPointsService...');
    const pustakaBig = await freshSvc.awardPoints({
      userId: chessUserId,
      amount: 1340,
      category: 'pustaka',
      activityCode: 'pustaka_work_reward',
      idempotencyKey: `pustaka_work:test_${runId}`,
      description: 'Test Pustaka AI Grade S (+1340)',
    });
    assert.strictEqual(pustakaBig.idempotent, false);
    assert.strictEqual(pustakaBig.balance, chessBal + 50 + 1340);

    console.log('ALL_P1_P2_POINTS_INTEGRATION_TESTS_PASS');
  } finally {
    // Clean up test rows from staging PostgreSQL
    await prisma.libraryTip.deleteMany({ where: { from_user_id: senderId } }).catch(() => {});
    await prisma.libraryWork.deleteMany({ where: { author_id: authorId } }).catch(() => {});
    await prisma.chessProMatch.deleteMany({ where: { user_id: chessUserId } }).catch(() => {});
    await prisma.pointsTransaction
      .deleteMany({ where: { user_id: { in: [senderId, recipientId, authorId, chessUserId] } } })
      .catch(() => {});
    await prisma.pointsAccount
      .deleteMany({ where: { user_id: { in: [senderId, recipientId, authorId, chessUserId] } } })
      .catch(() => {});
    await prisma.user
      .deleteMany({ where: { id: { in: [senderId, recipientId, authorId, chessUserId] } } })
      .catch(() => {});
    await prisma.$disconnect();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('P1_P2_INTEGRATION_TEST_FAILED:', err);
    process.exit(1);
  });
