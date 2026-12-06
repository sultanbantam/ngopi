import assert from 'assert';
import axios from 'axios';
import { prisma } from '../src/utils/prisma';
import { pushNotificationService } from '../src/services/pushNotification.service';

async function runTests() {
  console.log('--- Starting Backend Recipient Locale & Push i18n Tests ---');

  const origUserSettings = (prisma as any).userSettings;
  const origPref = (prisma as any).notificationPreference;
  const origToken = (prisma as any).devicePushToken;
  const origInbox = (prisma as any).notificationItem;
  const origPost = axios.post;

  const sentBatches: any[] = [];
  const savedInbox: any[] = [];
  const localeMap = new Map<string, string>([
    ['user_en', 'en'],
    ['user_id', 'id'],
  ]);

  (prisma as any).userSettings = {
    findUnique: async ({ where }: any) => {
      const lang = localeMap.get(where.user_id);
      return lang ? { preferred_language: lang } : null;
    },
  };
  (prisma as any).notificationPreference = {
    findUnique: async ({ where }: any) => ({
      user_id: where.user_id,
      messages_enabled: true,
      calls_enabled: true,
      community_enabled: true,
      activities_enabled: true,
      system_enabled: true,
      show_message_preview: true,
      muted_rooms: [],
      blocked_users: [],
    }),
  };
  (prisma as any).devicePushToken = {
    findMany: async () => [{ id: 'tok_1', token: 'ExponentPushToken[test_token_1234567890]' }],
  };
  (prisma as any).notificationItem = {
    create: async ({ data }: any) => {
      savedInbox.push(data);
      return data;
    },
  };
  (axios as any).post = async (_url: string, body: any) => {
    sentBatches.push(body);
    return { data: { data: [{ status: 'ok', id: 'rcpt_1' }] } };
  };

  try {
    console.log('1. Verifying EN recipient receives English push & inbox notification...');
    await pushNotificationService.sendToUser({
      recipientUserId: 'user_en',
      channelId: 'ngopi_activities',
      category: 'ngopinomic',
      title: 'Check-in Harian Ngopi Berhasil ☕',
      body: 'Anda mendapatkan +5 Poin Ngopi (Streak hari ke-3).',
      dedupKey: `test-en-${Date.now()}`,
    });
    assert.strictEqual(savedInbox[0].title, 'Ngopi Daily Check-in Successful ☕');
    assert.strictEqual(savedInbox[0].body, 'You earned +5 Ngopi Points (Day 3 streak).');
    assert.strictEqual(sentBatches[0][0].title, 'Ngopi Daily Check-in Successful ☕');

    console.log('2. Verifying ID recipient receives Indonesian push & inbox notification...');
    await pushNotificationService.sendToUser({
      recipientUserId: 'user_id',
      channelId: 'ngopi_activities',
      category: 'ngopinomic',
      title: 'Check-in Harian Ngopi Berhasil ☕',
      body: 'Anda mendapatkan +5 Poin Ngopi (Streak hari ke-3).',
      dedupKey: `test-id-${Date.now()}`,
    });
    assert.strictEqual(savedInbox[1].title, 'Check-in Harian Ngopi Berhasil ☕');
    assert.strictEqual(savedInbox[1].body, 'Anda mendapatkan +5 Poin Ngopi (Streak hari ke-3).');

    console.log('ALL_BACKEND_I18N_LOCALE_TESTS_PASS');
  } finally {
    (prisma as any).userSettings = origUserSettings;
    (prisma as any).notificationPreference = origPref;
    (prisma as any).devicePushToken = origToken;
    (prisma as any).notificationItem = origInbox;
    (axios as any).post = origPost;
  }
}

runTests().catch((err) => {
  console.error('BACKEND_I18N_TEST_FAILED:', err);
  process.exit(1);
});
