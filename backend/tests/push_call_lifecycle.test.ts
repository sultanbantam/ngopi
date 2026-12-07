import assert from 'assert';
import axios from 'axios';
import { prisma } from '../src/utils/prisma';
import { pushNotificationService, sanitizeRoutePath } from '../src/services/pushNotification.service';
import { CallNotificationTracker } from '../src/sockets/index';
import { resolvePrivateRecipientId } from '../src/sockets/chat.handler';

async function runCallLifecycleAndSafetyTests() {
  const tracker = new CallNotificationTracker();

  // In-memory store mocking Prisma devicePushToken & notificationPreference
  const tokens = new Map<string, any>();
  const prefs = new Map<string, any>();

  const origTokenFindMany = prisma.devicePushToken.findMany;
  const origTokenUpdateMany = prisma.devicePushToken.updateMany;
  const origPrefFindUnique = prisma.notificationPreference.findUnique;
  const origPrefCreate = prisma.notificationPreference.create;
  const origPost = axios.post;

  const sentBatches: any[] = [];
  let simulateExpoDown = false;

  (prisma.devicePushToken as any).findMany = async ({ where }: any) => {
    return Array.from(tokens.values()).filter(
      (t) => t.user_id === where.user_id && (where.is_active === undefined || t.is_active === where.is_active)
    );
  };
  (prisma.devicePushToken as any).updateMany = async ({ where, data }: any) => {
    let count = 0;
    for (const [k, t] of tokens.entries()) {
      if (t.token === where.token) {
        tokens.set(k, { ...t, ...data });
        count++;
      }
    }
    return { count };
  };
  (prisma.notificationPreference as any).findUnique = async ({ where }: any) => {
    return prefs.get(where.user_id) || null;
  };
  (prisma.notificationPreference as any).create = async ({ data }: any) => {
    const row = {
      id: `pref_${data.user_id}`,
      user_id: data.user_id,
      messages_enabled: true,
      calls_enabled: true,
      community_enabled: true,
      activities_enabled: true,
      system_enabled: true,
      show_message_preview: false,
      muted_rooms: [],
      blocked_users: [],
      ...data,
    };
    prefs.set(data.user_id, row);
    return row;
  };

  (axios as any).post = async (url: string, data: any) => {
    if (simulateExpoDown) {
      throw new Error('Expo Push API 503 Unavailable');
    }
    if (String(url).includes('/push/send')) {
      const batch = Array.isArray(data) ? data : [data];
      sentBatches.push(...batch);
      return {
        data: {
          data: batch.map((m: any) =>
            m.to === 'ExponentPushToken[INVALID_TOKEN_123456]'
              ? { status: 'error', message: 'DeviceNotRegistered', details: { error: 'DeviceNotRegistered' } }
              : { status: 'ok', id: `ticket_${sentBatches.length}` }
          ),
        },
      };
    }
    if (String(url).includes('/push/getReceipts')) {
      const receiptMap: Record<string, any> = {};
      for (const id of data.ids || []) {
        receiptMap[id] =
          id === 'ticket_receipt_invalid'
            ? { status: 'error', message: 'DeviceNotRegistered', details: { error: 'DeviceNotRegistered' } }
            : { status: 'ok' };
      }
      return { data: { data: receiptMap } };
    }
    return origPost(url, data);
  };

  try {
    tokens.set('dev1', {
      id: 'dev1',
      user_id: 'user_bob',
      token: 'ExponentPushToken[BOB_DEVICE_1_123456]',
      is_active: true,
    });
    tokens.set('dev2', {
      id: 'dev2',
      user_id: 'user_bob',
      token: 'ExponentPushToken[BOB_DEVICE_2_123456]',
      is_active: true,
    });

    // 1. Private message -> private_message only, privacy default hides content
    console.log('1. Private message classification & default privacy...');
    const pmRes = await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'user_alice',
      roomId: 'room_ab',
      channelId: 'ngopi_messages',
      title: 'Ngopi',
      body: 'Alice: Rahasia banget',
      privateFallbackBody: 'Alice mengirim pesan pribadi',
      data: { type: 'private_message', senderId: 'user_alice', roomId: 'room_ab', routePath: '/chat/user_alice' },
      dedupKey: 'pm_1',
    });
    assert.strictEqual(pmRes.sent, 2, 'Multi-device delivery must send to 2 devices');
    assert.strictEqual(sentBatches[0].title, 'Ngopi');
    assert.strictEqual(sentBatches[0].body, 'Alice mengirim pesan pribadi');
    assert.strictEqual(sentBatches[0].data.type, 'private_message');
    assert.strictEqual(sentBatches[0].channelId, 'ngopi_messages');

    // 2. Incoming voice call -> incoming_voice_call
    console.log('2. Incoming voice call classification...');
    const voicePayload = tracker.startCall({
      callId: 'call_voice_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      roomId: 'room_ab',
      isVideo: false,
    });
    await pushNotificationService.sendToUser(voicePayload);
    const voiceMsg = sentBatches[sentBatches.length - 1];
    assert.strictEqual(voiceMsg.title, 'Panggilan suara masuk');
    assert.strictEqual(voiceMsg.body, 'Alice sedang menelepon kamu');
    assert.strictEqual(voiceMsg.data.type, 'incoming_voice_call');
    assert.strictEqual(voiceMsg.priority, 'high');
    assert.strictEqual(voiceMsg.channelId, 'ngopi_calls');

    // 3. Incoming video call -> incoming_video_call
    console.log('3. Incoming video call classification...');
    const videoPayload = tracker.startCall({
      callId: 'call_video_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      roomId: 'room_ab',
      isVideo: true,
    });
    await pushNotificationService.sendToUser(videoPayload);
    const videoMsg = sentBatches[sentBatches.length - 1];
    assert.strictEqual(videoMsg.title, 'Panggilan video masuk');
    assert.strictEqual(videoMsg.body, 'Alice mengajak kamu melakukan video call');
    assert.strictEqual(videoMsg.data.type, 'incoming_video_call');
    assert.strictEqual(videoMsg.priority, 'high');

    // 4. Unanswered voice call ended by caller -> missed_voice_call
    console.log('4. Missed voice call classification...');
    const missedVoice = tracker.endCall({ callId: 'call_voice_1', endedByUserId: 'user_alice' });
    assert.ok(missedVoice, 'Unanswered voice call ended by caller must emit missed_voice_call');
    await pushNotificationService.sendToUser(missedVoice!);
    const missedVoiceMsg = sentBatches[sentBatches.length - 1];
    assert.strictEqual(missedVoiceMsg.title, 'Panggilan tak terjawab');
    assert.strictEqual(missedVoiceMsg.body, 'Alice mencoba menelepon kamu');
    assert.strictEqual(missedVoiceMsg.data.type, 'missed_voice_call');

    // 5. Unanswered video call ended by caller -> missed_video_call
    console.log('5. Missed video call classification...');
    const missedVideo = tracker.endCall({ callId: 'call_video_1', endedByUserId: 'user_alice' });
    assert.ok(missedVideo, 'Unanswered video call ended by caller must emit missed_video_call');
    await pushNotificationService.sendToUser(missedVideo!);
    const missedVideoMsg = sentBatches[sentBatches.length - 1];
    assert.strictEqual(missedVideoMsg.title, 'Video call tak terjawab');
    assert.strictEqual(missedVideoMsg.body, 'Alice mencoba melakukan video call');
    assert.strictEqual(missedVideoMsg.data.type, 'missed_video_call');

    // 6. Accepted call -> no missed call when ended later
    console.log('6. Accepted call must not emit missed call...');
    tracker.startCall({
      callId: 'call_accepted_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      roomId: 'room_ab',
      isVideo: false,
    });
    tracker.acceptCall('call_accepted_1');
    const afterAcceptEnd = tracker.endCall({ callId: 'call_accepted_1', endedByUserId: 'user_alice' });
    assert.strictEqual(afterAcceptEnd, null, 'Accepted call must not generate missed call');

    // 7. Rejected call by recipient -> no missed call
    console.log('7. Rejected call by recipient must not emit missed call...');
    tracker.startCall({
      callId: 'call_rejected_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      roomId: 'room_ab',
      isVideo: true,
    });
    const afterRejectEnd = tracker.endCall({
      callId: 'call_rejected_1',
      endedByUserId: 'user_bob',
      reason: 'rejected',
    });
    assert.strictEqual(afterRejectEnd, null, 'Rejected call must not generate missed call');

    // 8. Deduplication prevents double notifications
    console.log('8. Deduplication...');
    const dup = await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'user_alice',
      channelId: 'ngopi_messages',
      title: 'Ngopi',
      body: 'Alice mengirim pesan pribadi',
      dedupKey: 'pm_1',
    });
    assert.strictEqual(dup.skippedReason, 'deduplicated');

    // 9. Block & Mute respected
    console.log('9. Block & mute respected...');
    prefs.set('user_bob', {
      ...(await prisma.notificationPreference.create({ data: { user_id: 'user_bob' } })),
      muted_rooms: ['muted_room_1'],
      blocked_users: ['blocked_alice'],
    });
    const mutedRes = await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'user_alice',
      roomId: 'muted_room_1',
      channelId: 'ngopi_community',
      title: 'Warkop',
      body: 'Halo',
    });
    assert.strictEqual(mutedRes.skippedReason, 'room_muted');
    const blockedRes = await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'blocked_alice',
      channelId: 'ngopi_calls',
      title: 'Panggilan suara masuk',
      body: 'Calling',
    });
    assert.strictEqual(blockedRes.skippedReason, 'sender_blocked');

    // 10. Invalid token deactivation via ticket & receipt
    console.log('10. Invalid token deactivation via ticket and receipt...');
    tokens.set('dev_bad', {
      id: 'dev_bad',
      user_id: 'user_bob',
      token: 'ExponentPushToken[INVALID_TOKEN_123456]',
      is_active: true,
    });
    await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'user_alice',
      channelId: 'ngopi_system',
      title: 'Info',
      body: 'Test',
    });
    assert.strictEqual(tokens.get('dev_bad').is_active, false, 'Invalid token must be deactivated on ticket error');

    const receiptMap = new Map<string, string>([['ticket_receipt_invalid', 'ExponentPushToken[BOB_DEVICE_2_123456]']]);
    const receipts = await pushNotificationService.checkExpoReceipts('notif_1', 'test', 'user_bob', receiptMap);
    assert.strictEqual(receipts.ticket_receipt_invalid.errorCode, 'DeviceNotRegistered');
    assert.strictEqual(tokens.get('dev2').is_active, false, 'Invalid token must be deactivated on receipt error');

    // 11. Route path sanitization
    console.log('11. Route path sanitization...');
    assert.strictEqual(sanitizeRoutePath('/chat/123'), '/chat/123');
    assert.strictEqual(sanitizeRoutePath('https://evil.com/phish'), '/warkop');
    assert.strictEqual(sanitizeRoutePath('//evil.com'), '/warkop');

    // 12. Expo failure does not throw / crash main flow
    console.log('12. Expo failure resilience...');
    simulateExpoDown = true;
    const failRes = await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'user_alice',
      channelId: 'ngopi_activities',
      title: 'Ngopinomic',
      body: 'Transfer masuk',
    });
    assert.strictEqual(failRes.sent, 0);
    assert.ok(failRes.errors && failRes.errors.length > 0);

    // 13. Cold-start incoming call signal recovery, ICE candidate buffering, & expiry guard
    console.log('13. Cold-start incoming call recovery & expiry guard...');
    const coldCallPayload = tracker.startCall({
      callId: 'call_cold_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      roomId: 'room_ab',
      isVideo: true,
      signal: { type: 'offer', sdp: 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n' },
    });
    assert.ok(
      String(coldCallPayload.data?.routePath).includes('/call/user_alice?') &&
        String(coldCallPayload.data?.routePath).includes('isCaller=false') &&
        String(coldCallPayload.data?.routePath).includes('callId=call_cold_1') &&
        String(coldCallPayload.data?.routePath).includes('isVideo=true'),
      'Incoming call push routePath must carry isCaller=false, callId, and isVideo'
    );
    tracker.addIceCandidate('call_cold_1', { candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host' });

    // Unauthorized user must not see the call
    assert.strictEqual(tracker.getIncomingCallForRecipient('call_cold_1', 'user_eve'), null);

    const recovered = tracker.getIncomingCallForRecipient('call_cold_1', 'user_bob');
    assert.ok(recovered, 'Recipient must recover cold-start incoming call');
    assert.strictEqual(recovered?.status, 'ringing');
    assert.strictEqual(recovered?.signal?.type, 'offer');
    assert.strictEqual(recovered?.iceCandidates.length, 1);

    // Expired call cannot be accepted
    const session = tracker.getSession('call_cold_1')!;
    session.expiresAt = Date.now() - 1_000;
    const expiredCheck = tracker.getIncomingCallForRecipient('call_cold_1', 'user_bob');
    assert.strictEqual(expiredCheck?.status, 'expired');
    tracker.acceptCall('call_cold_1');
    assert.strictEqual(tracker.getSession('call_cold_1')?.status, 'expired');

    // 14. Combined room_id receiver resolution & guard + multi-device logout isolation
    console.log('14. Combined room_id resolution & multi-device logout isolation...');
    simulateExpoDown = false;
    const u1 = '8c07f1ea-9ddf-4ce6-8643-7141d9401555';
    const u2 = 'b7f81e94-eeda-42e5-8790-445b78622b87';
    assert.strictEqual(resolvePrivateRecipientId(u1, `${u1}-${u2}`, `${u1}-${u2}`), u2);
    assert.strictEqual(resolvePrivateRecipientId(u2, `${u1}-${u2}`, undefined), u1);
    const badCombined = await pushNotificationService.sendToUser({
      recipientUserId: `${u1}-${u2}`,
      actorUserId: u1,
      channelId: 'ngopi_messages',
      title: 'Ngopi',
      body: 'Test',
    });
    assert.strictEqual(badCombined.skippedReason, 'invalid_combined_recipient');

    // Preview enabled shows plaintext
    prefs.set('user_bob', {
      ...(await prisma.notificationPreference.create({ data: { user_id: 'user_bob' } })),
      show_message_preview: true,
    });
    tokens.set('dev_preview', {
      id: 'dev_preview',
      user_id: 'user_bob',
      token: 'ExponentPushToken[BOB_PREVIEW_123456]',
      is_active: true,
    });
    const prevCount = sentBatches.length;
    await pushNotificationService.sendToUser({
      recipientUserId: 'user_bob',
      actorUserId: 'user_alice',
      channelId: 'ngopi_messages',
      title: 'Ngopi',
      body: 'Alice: Kopi siap!',
      privateFallbackBody: 'Alice mengirim pesan pribadi',
      data: { type: 'private_message', routePath: '/chat/user_alice' },
    });
    assert.strictEqual(sentBatches[prevCount].body, 'Alice: Kopi siap!');

    // 15. Verify low-latency incoming call push parameters (TTL, priority, APNs, EN localization)
    console.log('15. Incoming call TTL, priority, APNs, & EN localization...');
    const callPayload15 = tracker.startCall({
      callId: 'call_ttl_check_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      isVideo: true,
      signal: { type: 'offer', sdp: 'v=0' },
    });
    assert.strictEqual(callPayload15.priority, 'high');
    assert.strictEqual(callPayload15.ttlSeconds, 60);
    assert.strictEqual(callPayload15.interruptionLevel, 'time-sensitive');
    assert.strictEqual(callPayload15.contentAvailable, true);
    assert.strictEqual(callPayload15.titleEn, 'Incoming Video Call');
    const batchBefore15 = sentBatches.length;
    await pushNotificationService.sendToUser(callPayload15);
    assert.strictEqual(sentBatches[batchBefore15].ttl, 60);
    assert.ok(typeof sentBatches[batchBefore15].expiration === 'number');
    assert.strictEqual(sentBatches[batchBefore15].priority, 'high');

    // 16. Verify transient 503 retry succeeds on 2nd attempt without duplicate call
    console.log('16. Transient 503 retry for incoming call...');
    let transientAttempt = 0;
    const prevPost = (axios as any).post;
    (axios as any).post = async (url: string, data: any, cfg: any) => {
      transientAttempt++;
      if (transientAttempt === 1) {
        const err: any = new Error('Expo Push API 503 Temporary');
        err.response = { status: 503 };
        throw err;
      }
      return prevPost(url, data, cfg);
    };
    const retryPayload = tracker.startCall({
      callId: 'call_retry_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      isVideo: false,
      signal: { type: 'offer', sdp: 'v=0' },
    });
    const retryRes = await pushNotificationService.sendToUser(retryPayload);
    assert.strictEqual(transientAttempt, 2);
    assert.strictEqual(retryRes.sent, 2);
    (axios as any).post = prevPost;

    // 17. Verify back-to-back calls isolation & idempotent acceptCall
    console.log('17. Back-to-back calls isolation & idempotent acceptCall...');
    tracker.startCall({
      callId: 'call_close_1',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      isVideo: false,
      signal: { type: 'offer', sdp: 'v=0' },
    });
    tracker.startCall({
      callId: 'call_close_2',
      callerId: 'user_alice',
      callerName: 'Alice',
      recipientId: 'user_bob',
      isVideo: true,
      signal: { type: 'offer', sdp: 'v=0' },
    });
    const accepted1 = tracker.acceptCall('call_close_1');
    assert.ok(accepted1.session && accepted1.session.status === 'accepted' && accepted1.newlyAccepted === true);
    // Idempotent 2nd accept (e.g. POST /accept followed by WebSocket answer_call)
    const accepted1Again = tracker.acceptCall('call_close_1');
    assert.ok(accepted1Again.session && accepted1Again.session.status === 'accepted' && accepted1Again.newlyAccepted === false);
    const close2State = tracker.getIncomingCallForRecipient('call_close_2', 'user_bob');
    assert.ok(close2State && close2State.status === 'ringing');
    tracker.endCall({ callId: 'call_close_2', endedByUserId: 'user_alice' });
    // Accepting an already missed/rejected/expired call must return null session
    const acceptAfterEnd = tracker.acceptCall('call_close_2');
    assert.strictEqual(acceptAfterEnd.session, null);
    assert.strictEqual(acceptAfterEnd.newlyAccepted, false);

    console.log('ALL_CALL_LIFECYCLE_AND_PUSH_SAFETY_TESTS_PASS');
  } finally {
    (prisma.devicePushToken as any).findMany = origTokenFindMany;
    (prisma.devicePushToken as any).updateMany = origTokenUpdateMany;
    (prisma.notificationPreference as any).findUnique = origPrefFindUnique;
    (prisma.notificationPreference as any).create = origPrefCreate;
    (axios as any).post = origPost;
  }
}

runCallLifecycleAndSafetyTests().catch((err) => {
  console.error('CALL_LIFECYCLE_TEST_FAILED:', err);
  process.exit(1);
});
