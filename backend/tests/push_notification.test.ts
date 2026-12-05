import assert from 'assert';
import axios from 'axios';
import crypto from 'crypto';
import { prisma } from '../src/utils/prisma';
import { pushNotificationService } from '../src/services/pushNotification.service';

async function runTests() {
  const testRunId = crypto.randomBytes(4).toString('hex');
  const userA = `push_test_user_a_${testRunId}`;
  const userB = `push_test_user_b_${testRunId}`;
  const tokenA1 = `ExponentPushToken[testA1_${testRunId}_1234567890]`;
  const tokenA2 = `ExponentPushToken[testA2_${testRunId}_1234567890]`;

  // Mock axios.post to capture Expo Push API payloads without hitting external network
  const originalPost = axios.post;
  const capturedPayloads: any[] = [];
  let simulateInvalidToken: string | null = null;

  (axios as any).post = async (url: string, data: any) => {
    if (String(url).includes('exp.host/--/api/v2/push/send')) {
      const batch = Array.isArray(data) ? data : [data];
      capturedPayloads.push(...batch);
      return {
        data: {
          data: batch.map((msg: any) =>
            simulateInvalidToken && msg.to === simulateInvalidToken
              ? { status: 'error', message: 'DeviceNotRegistered', details: { error: 'DeviceNotRegistered' } }
              : { status: 'ok', id: `ticket_${crypto.randomBytes(4).toString('hex')}` }
          ),
        },
      };
    }
    return originalPost(url, data);
  };

  try {
    console.log('1. Testing invalid token rejection...');
    let invalidRejected = false;
    try {
      await pushNotificationService.registerDeviceToken({ userId: userA, token: 'bad' });
    } catch {
      invalidRejected = true;
    }
    assert.strictEqual(invalidRejected, true, 'Invalid push token must be rejected');

    console.log('2. Testing multi-device token registration & duplicate prevention...');
    const reg1 = await pushNotificationService.registerDeviceToken({
      userId: userA,
      token: tokenA1,
      platform: 'android',
      deviceName: 'Pixel Test 1',
    });
    const reg1Dup = await pushNotificationService.registerDeviceToken({
      userId: userA,
      token: tokenA1,
      platform: 'android',
      deviceName: 'Pixel Test 1 Updated',
    });
    assert.strictEqual(reg1.id, reg1Dup.id, 'Duplicate token registration must upsert same record');

    await pushNotificationService.registerDeviceToken({
      userId: userA,
      token: tokenA2,
      platform: 'android',
      deviceName: 'Pixel Test 2',
    });

    const activeCount = await prisma.devicePushToken.count({ where: { user_id: userA, is_active: true } });
    assert.strictEqual(activeCount, 2, 'User should have 2 active devices');

    console.log('3. Testing default privacy preference & private message masking...');
    const prefs = await pushNotificationService.getPreferences(userA);
    assert.strictEqual(prefs.show_message_preview, false, 'Default show_message_preview must be false');

    const msgRes = await pushNotificationService.sendToUser({
      recipientUserId: userA,
      actorUserId: userB,
      roomId: `room_${testRunId}`,
      channelId: 'ngopi_messages',
      title: 'Pesan baru dari Budi',
      body: 'Ini isi pesan rahasia',
      privateFallbackBody: 'Pesan terenkripsi baru di Ngopi',
      data: { routePath: `/chat/${userB}` },
      dedupKey: `msg_dedup_${testRunId}`,
    });
    assert.strictEqual(msgRes.sent, 2, 'Should deliver to both active devices');
    assert.strictEqual(capturedPayloads[0].body, 'Pesan terenkripsi baru di Ngopi', 'Lock-screen body must be masked by default');
    assert.strictEqual(capturedPayloads[0].channelId, 'ngopi_messages');

    console.log('4. Testing duplicate notification prevention...');
    const dupRes = await pushNotificationService.sendToUser({
      recipientUserId: userA,
      actorUserId: userB,
      roomId: `room_${testRunId}`,
      channelId: 'ngopi_messages',
      title: 'Pesan baru dari Budi',
      body: 'Ini isi pesan rahasia',
      privateFallbackBody: 'Pesan terenkripsi baru di Ngopi',
      dedupKey: `msg_dedup_${testRunId}`,
    });
    assert.strictEqual(dupRes.sent, 0);
    assert.strictEqual(dupRes.skippedReason, 'deduplicated');

    console.log('5. Testing muted room & blocked user filtering...');
    await pushNotificationService.updatePreferences(userA, {
      muted_rooms: [`muted_room_${testRunId}`],
      blocked_users: [`blocked_user_${testRunId}`],
      show_message_preview: true,
    });

    const mutedRes = await pushNotificationService.sendToUser({
      recipientUserId: userA,
      actorUserId: userB,
      roomId: `muted_room_${testRunId}`,
      channelId: 'ngopi_community',
      title: 'Warkop',
      body: 'Pesan grup',
    });
    assert.strictEqual(mutedRes.skippedReason, 'room_muted');

    const blockedRes = await pushNotificationService.sendToUser({
      recipientUserId: userA,
      actorUserId: `blocked_user_${testRunId}`,
      channelId: 'ngopi_calls',
      title: 'Panggilan Masuk',
      body: 'Calling...',
    });
    assert.strictEqual(blockedRes.skippedReason, 'sender_blocked');

    console.log('6. Testing DeviceNotRegistered automatic deactivation...');
    simulateInvalidToken = tokenA2;
    const partialRes = await pushNotificationService.sendToUser({
      recipientUserId: userA,
      actorUserId: userB,
      channelId: 'ngopi_activities',
      title: 'Ngopi Green',
      body: 'Aksi hijau disetujui!',
      data: { routePath: '/green' },
    });
    assert.strictEqual(partialRes.sent, 1, 'One device succeeds while invalid token is deactivated');
    const tokenA2Row = await prisma.devicePushToken.findUnique({ where: { token: tokenA2 } });
    assert.strictEqual(tokenA2Row?.is_active, false, 'DeviceNotRegistered token must be marked inactive');

    console.log('7. Testing logout unregister...');
    const deactivated = await pushNotificationService.unregisterDeviceToken(userA, tokenA1);
    assert.strictEqual(deactivated, 1);
    const afterLogoutRes = await pushNotificationService.sendToUser({
      recipientUserId: userA,
      actorUserId: userB,
      channelId: 'ngopi_system',
      title: 'Pengumuman',
      body: 'Halo',
    });
    assert.strictEqual(afterLogoutRes.skippedReason, 'no_active_devices');

    console.log('ALL_PUSH_NOTIFICATION_STAGING_TESTS_PASS');
  } finally {
    (axios as any).post = originalPost;
    await prisma.devicePushToken.deleteMany({ where: { user_id: userA } }).catch(() => {});
    await prisma.notificationPreference.deleteMany({ where: { user_id: userA } }).catch(() => {});
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error('PUSH_TEST_FAILED:', err);
  process.exit(1);
});
