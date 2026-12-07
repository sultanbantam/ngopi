import assert from 'assert';
import axios from 'axios';
import { prisma } from '../src/utils/prisma';
import { dokuService } from '../src/services/doku.service';
import { telecomService } from '../src/services/telecom.service';
import { pushNotificationService } from '../src/services/pushNotification.service';

async function runDokuIdentityTests() {
  const origEnv = {
    DOKU_ENV: process.env.DOKU_ENV,
    DOKU_CLIENT_ID: process.env.DOKU_CLIENT_ID,
    DOKU_SECRET_KEY: process.env.DOKU_SECRET_KEY,
    DOKU_MERCHANT_ID: process.env.DOKU_MERCHANT_ID,
  };
  const origPost = axios.post;
  const origSendPush = pushNotificationService.sendToUser.bind(pushNotificationService);
  const origUserFindMany = prisma.user.findMany;

  const testUserA = {
    id: `test_doku_a_${Date.now()}`,
    username: `doku_user_a_${Date.now()}`,
    display_name: 'DOKU Tester A',
    role: 'user',
    bmc_id: null,
  };
  const testUserB = {
    id: `test_doku_b_${Date.now()}`,
    username: `doku_user_b_${Date.now()}`,
    display_name: 'DOKU Tester B',
    role: 'user',
    bmc_id: null,
  };

  (prisma.user as any).findMany = async () => [testUserA, testUserB];

  try {
    // 1. Verify catalog matches DOKU published items only (no Sedang Ditinjau, no old prices)
    console.log('1. Verifying DOKU catalog items & prices...');
    const pkgs = telecomService.getPackages();
    assert.strictEqual(pkgs.length, 4);
    assert.deepStrictEqual(
      pkgs.map((p) => [p.code, p.price_idr]),
      [
        ['number_choice_7_10', 500000],
        ['number_choice_4_6', 1000000],
        ['number_exclusive_3', 5000000],
        ['number_exclusive_2', 10000000],
      ]
    );
    assert.ok(!pkgs.some((p) => p.price_idr === 10000 || p.price_idr === 25000 || p.price_idr === 35000 || p.price_idr === 49000));

    // 2. Verify unconfigured DOKU fails safely (no fake success)
    console.log('2. Verifying unconfigured DOKU returns explicit error without activating...');
    delete process.env.DOKU_CLIENT_ID;
    delete process.env.DOKU_SECRET_KEY;
    const unconfRes = await telecomService.createDokuOrderCheckout(testUserA, {
      package_code: 'number_choice_7_10',
      requested_number: '88887777',
    });
    assert.strictEqual(unconfRes.success, false);
    assert.strictEqual(unconfRes.dokuConfigured, false);
    assert.strictEqual(unconfRes.errorCode, 'DOKU_NOT_CONFIGURED');
    assert.strictEqual(unconfRes.order?.status, 'FAILED');
    assert.notStrictEqual(telecomService.getNumberForUser(testUserA), '88887777');

    // Configure DOKU sandbox test credentials (in-memory only, mocked HTTP transport)
    process.env.DOKU_ENV = 'sandbox';
    process.env.DOKU_CLIENT_ID = 'BRN-TEST-CLIENT-ID';
    process.env.DOKU_SECRET_KEY = 'SK-TEST-SECRET-KEY-DO-NOT-USE';
    process.env.DOKU_MERCHANT_ID = 'BRN-0204-1796616521170';

    const pushedNotifications: any[] = [];
    (pushNotificationService as any).sendToUser = async (payload: any) => {
      pushedNotifications.push(payload);
      return { sent: 1 };
    };

    (axios as any).post = async (url: string, body: string, cfg: any) => {
      assert.ok(url.startsWith('https://api-sandbox.doku.com/checkout/v1/payment'));
      assert.ok(cfg.headers['Signature'].startsWith('HMACSHA256='));
      const parsed = JSON.parse(body);
      const allowedPattern = /^[a-zA-Z0-9 .\-/+,=_:'@%()]+$/;
      assert.ok(allowedPattern.test(parsed.order.line_items[0].name), `Disallowed char in line_item name: ${parsed.order.line_items[0].name}`);
      assert.ok(allowedPattern.test(parsed.customer.name), `Disallowed char in customer name: ${parsed.customer.name}`);
      return {
        data: {
          response: {
            payment: {
              url: `https://sandbox.doku.com/checkout/${parsed.order.invoice_number}`,
            },
          },
        },
      };
    };

    const buildWebhookRequest = (payloadObj: any) => {
      const rawBody = JSON.stringify(payloadObj);
      const requestId = `req-${Date.now()}-${Math.random()}`;
      const requestTimestamp = dokuService.formatTimestamp(new Date());
      const requestTarget = '/api/telecom/orders/doku/webhook';
      const digest = dokuService.computeDigest(rawBody);
      const signature = dokuService.computeSignature({
        clientId: process.env.DOKU_CLIENT_ID!,
        requestId,
        requestTimestamp,
        requestTarget,
        digest,
        secretKey: process.env.DOKU_SECRET_KEY!,
      });
      return {
        payload: payloadObj,
        rawBody,
        requestTarget,
        headers: {
          'client-id': process.env.DOKU_CLIENT_ID!,
          'request-id': requestId,
          'request-timestamp': requestTimestamp,
          signature,
        },
      };
    };

    // 3. Checkout 7-10 digit (Rp 500.000) -> PENDING & reserved, not activated yet
    console.log('3. Checkout 7-10 digit & reservation lock...');
    const num7 = String(7700000 + (Date.now() % 90000));
    const chk1 = await telecomService.createDokuOrderCheckout(testUserA, {
      package_code: 'number_choice_7_10',
      requested_number: num7,
    });
    assert.strictEqual(chk1.success, true);
    assert.strictEqual(chk1.order?.status, 'PENDING');
    assert.strictEqual(chk1.order?.amount_idr, 500000);
    assert.ok(chk1.checkout_url?.includes(chk1.order!.order_code));
    assert.notStrictEqual(telecomService.getNumberForUser(testUserA), num7);

    // 4. Another user cannot reserve/buy the same number while PENDING
    console.log('4. Preventing concurrent purchase of reserved number...');
    const chkConflict = await telecomService.createDokuOrderCheckout(testUserB, {
      package_code: 'number_choice_7_10',
      requested_number: num7,
    });
    assert.strictEqual(chkConflict.success, false);
    assert.strictEqual(chkConflict.statusCode, 409);

    // 5. Amount mismatch webhook rejected without activating
    console.log('5. Rejecting webhook with mismatched amount...');
    const mismatchReq = buildWebhookRequest({
      order: { invoice_number: chk1.order!.order_code, amount: 10000 },
      transaction: { status: 'SUCCESS', id: 'TX-MISMATCH' },
    });
    const mismatchRes = await telecomService.processDokuWebhook(mismatchReq);
    assert.strictEqual(mismatchRes.success, false);
    assert.strictEqual(mismatchRes.statusCode, 400);
    assert.notStrictEqual(telecomService.getNumberForUser(testUserA), num7);

    // 6. Valid DOKU webhook SUCCESS -> PAID, atomic allocation, & notification
    console.log('6. Verifying valid DOKU webhook SUCCESS activates identity & sends notification...');
    const successReq = buildWebhookRequest({
      order: { invoice_number: chk1.order!.order_code, amount: 500000 },
      transaction: { status: 'SUCCESS', id: 'TX-OK-1' },
    });
    const successRes = await telecomService.processDokuWebhook(successReq);
    assert.strictEqual(successRes.success, true);
    assert.strictEqual(successRes.alreadyProcessed, false);
    assert.strictEqual(successRes.order?.status, 'PAID');
    assert.strictEqual(telecomService.getNumberForUser(testUserA), num7);
    assert.ok(pushedNotifications.some((n) => n.recipientUserId === testUserA.id && n.data?.orderCode === chk1.order!.order_code));

    // 7. Duplicate webhook is idempotent
    console.log('7. Verifying duplicate webhook idempotency...');
    const dupRes = await telecomService.processDokuWebhook(successReq);
    assert.strictEqual(dupRes.success, true);
    assert.strictEqual(dupRes.alreadyProcessed, true);

    // 8. 3-digit exclusive (Rp 5.000.000) & FAILED webhook releases reservation
    console.log('8. Testing 3-digit exclusive & FAILED webhook...');
    const num3 = String(100 + (Date.now() % 800));
    const chk3 = await telecomService.createDokuOrderCheckout(testUserB, {
      package_code: 'number_exclusive_3',
      requested_number: num3,
    });
    assert.strictEqual(chk3.success, true);
    assert.strictEqual(chk3.order?.amount_idr, 5000000);
    const failReq = buildWebhookRequest({
      order: { invoice_number: chk3.order!.order_code, amount: 5000000 },
      transaction: { status: 'FAILED', id: 'TX-FAIL-1' },
    });
    const failRes = await telecomService.processDokuWebhook(failReq);
    assert.strictEqual(failRes.success, true);
    assert.strictEqual(failRes.order?.status, 'FAILED');
    assert.notStrictEqual(telecomService.getNumberForUser(testUserB), num3);

    // 9. 2-digit exclusive (Rp 10.000.000) & user cancellation (closes checkout without paying)
    console.log('9. Testing 2-digit exclusive & user cancellation...');
    const num2 = String(10 + (Date.now() % 80));
    const chk2 = await telecomService.createDokuOrderCheckout(testUserB, {
      package_code: 'number_exclusive_2',
      requested_number: num2,
    });
    assert.strictEqual(chk2.success, true);
    assert.strictEqual(chk2.order?.amount_idr, 10000000);
    const cancelRes = telecomService.cancelOrderByUser(testUserB, chk2.order!.id);
    assert.strictEqual(cancelRes.success, true);
    assert.strictEqual(cancelRes.order?.status, 'CANCELLED');
    assert.notStrictEqual(telecomService.getNumberForUser(testUserB), num2);

    // 10. 4-6 digit choice (Rp 1.000.000) & EXPIRED webhook
    console.log('10. Testing 4-6 digit choice & EXPIRED webhook...');
    const num4 = String(1000 + (Date.now() % 8000));
    const chk4 = await telecomService.createDokuOrderCheckout(testUserB, {
      package_code: 'number_choice_4_6',
      requested_number: num4,
    });
    assert.strictEqual(chk4.success, true);
    assert.strictEqual(chk4.order?.amount_idr, 1000000);
    const expReq = buildWebhookRequest({
      order: { invoice_number: chk4.order!.order_code, amount: 1000000 },
      transaction: { status: 'EXPIRED', id: 'TX-EXP-1' },
    });
    const expRes = await telecomService.processDokuWebhook(expReq);
    assert.strictEqual(expRes.success, true);
    assert.strictEqual(expRes.order?.status, 'EXPIRED');
    assert.notStrictEqual(telecomService.getNumberForUser(testUserB), num4);

    console.log('ALL_DOKU_IDENTITY_TESTS_PASS');
  } finally {
    (prisma.user as any).findMany = origUserFindMany;
    (axios as any).post = origPost;
    (pushNotificationService as any).sendToUser = origSendPush;
    if (origEnv.DOKU_ENV !== undefined) process.env.DOKU_ENV = origEnv.DOKU_ENV; else delete process.env.DOKU_ENV;
    if (origEnv.DOKU_CLIENT_ID !== undefined) process.env.DOKU_CLIENT_ID = origEnv.DOKU_CLIENT_ID; else delete process.env.DOKU_CLIENT_ID;
    if (origEnv.DOKU_SECRET_KEY !== undefined) process.env.DOKU_SECRET_KEY = origEnv.DOKU_SECRET_KEY; else delete process.env.DOKU_SECRET_KEY;
    if (origEnv.DOKU_MERCHANT_ID !== undefined) process.env.DOKU_MERCHANT_ID = origEnv.DOKU_MERCHANT_ID; else delete process.env.DOKU_MERCHANT_ID;
  }
}

runDokuIdentityTests().catch((err) => {
  console.error('DOKU_IDENTITY_TEST_FAILED:', err);
  process.exit(1);
});
