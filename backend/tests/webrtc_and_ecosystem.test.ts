import assert from 'assert';
import axios from 'axios';
import { prisma } from '../src/utils/prisma';
import { normalizeAndValidateSdp } from '../src/utils/sdp';
import { CallNotificationTracker } from '../src/sockets/index';
import { pushNotificationService } from '../src/services/pushNotification.service';
import { checkinReminderService, getDateAndTimeInZone } from '../src/services/checkinReminder.service';

async function runTests() {
  const sampleOfferSdp = [
    'v=0',
    'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:testufrag',
    'a=ice-pwd:testpwd1234567890123456',
  ].join('\n'); // intentionally LF only to verify CRLF normalization

  const sampleAnswerSdp = [
    'v=0',
    'o=- 9911731400430051336 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:answfrag',
    'a=ice-pwd:answpwd1234567890123456',
  ].join('\r\n');

  console.log('1. Testing valid SDP offer & answer normalization...');
  const offerRes = normalizeAndValidateSdp({ type: 'offer', sdp: sampleOfferSdp }, 'offer');
  assert.strictEqual(offerRes.ok, true);
  if (offerRes.ok) {
    assert.ok(offerRes.description.sdp.includes('\r\n'));
    assert.ok(offerRes.description.sdp.endsWith('\r\n'));
    assert.strictEqual(offerRes.diagnostics.lineCount, 8);
  }

  const answerRes = normalizeAndValidateSdp(JSON.stringify({ type: 'answer', sdp: sampleAnswerSdp }), 'answer');
  assert.strictEqual(answerRes.ok, true);

  console.log('2. Testing malformed SDP rejection...');
  assert.strictEqual(normalizeAndValidateSdp('[object Object]', 'offer').ok, false);
  assert.strictEqual(normalizeAndValidateSdp({ type: 'offer', sdp: 'invalid line without prefix' }, 'offer').ok, false);
  assert.strictEqual(normalizeAndValidateSdp({ type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' }, 'offer').ok, false);
  assert.strictEqual(normalizeAndValidateSdp({ type: 'answer', sdp: sampleAnswerSdp }, 'offer').ok, false);

  console.log('3. Testing two-peer signaling state machine & cold-start SDP preservation...');
  const tracker = new CallNotificationTracker();
  if (!offerRes.ok || !answerRes.ok) throw new Error('Unexpected SDP failure');
  tracker.startCall({
    callId: 'webrtc_e2e_1',
    callerId: 'caller_1',
    callerName: 'Alice',
    recipientId: 'callee_1',
    roomId: 'caller_1-callee_1',
    isVideo: true,
    signal: offerRes.description,
  });
  tracker.addIceCandidate('webrtc_e2e_1', { candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host' });
  const recovered = tracker.getIncomingCallForRecipient('webrtc_e2e_1', 'callee_1');
  assert.ok(recovered?.signal);
  const revalidatedAtCallee = normalizeAndValidateSdp(recovered?.signal, 'offer');
  assert.strictEqual(revalidatedAtCallee.ok, true);
  if (revalidatedAtCallee.ok) {
    assert.strictEqual(revalidatedAtCallee.description.sdp, offerRes.description.sdp, 'SDP must be byte-identical after transport');
  }
  tracker.acceptCall('webrtc_e2e_1');
  assert.strictEqual(tracker.getSession('webrtc_e2e_1')?.status, 'accepted');

  console.log('4. Testing Asia/Jakarta timezone helper & Check-in Reminder Scheduler...');
  const jkt = getDateAndTimeInZone(new Date('2026-12-05T03:00:00Z'), 'Asia/Jakarta');
  assert.strictEqual(jkt.dateStr, '2026-12-05');
  assert.strictEqual(jkt.timeStr, '10:00');

  // Mock Prisma & Axios for Check-in Reminder + Inbox tests
  const origPrefFindMany = prisma.notificationPreference.findMany;
  const origPrefUpdate = prisma.notificationPreference.update;
  const origPrefFindUnique = prisma.notificationPreference.findUnique;
  const origTxFindFirst = prisma.pointsTransaction.findFirst;
  const origTokenFindFirst = prisma.devicePushToken.findFirst;
  const origTokenFindMany = prisma.devicePushToken.findMany;
  const origInboxCreate = (prisma as any).notificationItem?.create;
  const origPost = axios.post;

  const inboxRows: any[] = [];
  let updatedReminderDate: string | null = null;
  let checkedInTodayMock = false;

  (prisma.notificationPreference as any).findMany = async () => [
    {
      user_id: 'user_checkin_1',
      checkin_reminder_enabled: true,
      checkin_reminder_time: '09:00',
      checkin_reminder_timezone: 'Asia/Jakarta',
      last_checkin_reminder_date: updatedReminderDate,
      activities_enabled: true,
      muted_rooms: [],
      blocked_users: [],
    },
  ];
  (prisma.notificationPreference as any).findUnique = async () => ({
    user_id: 'user_checkin_1',
    messages_enabled: true,
    calls_enabled: true,
    community_enabled: true,
    activities_enabled: true,
    system_enabled: true,
    show_message_preview: false,
    muted_rooms: [],
    blocked_users: [],
    checkin_reminder_enabled: true,
    checkin_reminder_time: '09:00',
    checkin_reminder_timezone: 'Asia/Jakarta',
    last_checkin_reminder_date: updatedReminderDate,
  });
  (prisma.notificationPreference as any).update = async ({ data }: any) => {
    if (data.last_checkin_reminder_date) updatedReminderDate = data.last_checkin_reminder_date;
    return data;
  };
  (prisma.pointsTransaction as any).findFirst = async () => (checkedInTodayMock ? { id: 'tx_today' } : null);
  (prisma.devicePushToken as any).findFirst = async () => ({ id: 'dev_1' });
  (prisma.devicePushToken as any).findMany = async () => [
    { id: 'dev_1', token: 'ExponentPushToken[CHECKIN_TEST_123456]' },
  ];
  if ((prisma as any).notificationItem) {
    (prisma as any).notificationItem.create = async ({ data }: any) => {
      inboxRows.push(data);
      return data;
    };
  }
  (axios as any).post = async (url: string, data: any) => {
    if (String(url).includes('/push/send')) {
      const batch = Array.isArray(data) ? data : [data];
      return { data: { data: batch.map(() => ({ status: 'ok', id: 'ticket_checkin_1' })) } };
    }
    return origPost(url, data);
  };

  try {
    // Before 09:00 WIB -> should not remind
    const earlyRun = await checkinReminderService.runDueReminders(new Date('2026-12-05T01:30:00Z')); // 08:30 WIB
    assert.strictEqual(earlyRun.reminded, 0);

    // After 09:00 WIB and not checked in -> should remind once and persist to inbox
    const dueRun = await checkinReminderService.runDueReminders(new Date('2026-12-05T02:30:00Z')); // 09:30 WIB
    assert.strictEqual(dueRun.reminded, 1);
    assert.strictEqual(updatedReminderDate, '2026-12-05');
    assert.strictEqual(inboxRows.length, 1);
    assert.strictEqual(inboxRows[0].event_type, 'checkin_reminder');

    // Second run same day -> must NOT send duplicate reminder
    const dupRun = await checkinReminderService.runDueReminders(new Date('2026-12-05T04:00:00Z')); // 11:00 WIB
    assert.strictEqual(dupRun.reminded, 0);

    // Already checked in today -> skippedCheckedIn
    updatedReminderDate = null;
    checkedInTodayMock = true;
    const checkedRun = await checkinReminderService.runDueReminders(new Date('2026-12-05T03:00:00Z')); // 10:00 WIB
    assert.strictEqual(checkedRun.reminded, 0);
    assert.strictEqual(checkedRun.skippedCheckedIn, 1);

    console.log('ALL_WEBRTC_AND_ECOSYSTEM_TESTS_PASS');
  } finally {
    (prisma.notificationPreference as any).findMany = origPrefFindMany;
    (prisma.notificationPreference as any).update = origPrefUpdate;
    (prisma.notificationPreference as any).findUnique = origPrefFindUnique;
    (prisma.pointsTransaction as any).findFirst = origTxFindFirst;
    (prisma.devicePushToken as any).findFirst = origTokenFindFirst;
    (prisma.devicePushToken as any).findMany = origTokenFindMany;
    if ((prisma as any).notificationItem && origInboxCreate) {
      (prisma as any).notificationItem.create = origInboxCreate;
    }
    (axios as any).post = origPost;
  }
}

runTests().catch((err) => {
  console.error('WEBRTC_ECOSYSTEM_TEST_FAILED:', err);
  process.exit(1);
});
