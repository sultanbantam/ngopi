import {
  locales,
  translateKey,
  validateTranslationParity,
} from '../locales';
import {
  formatLocaleCurrency,
  formatLocaleDate,
  formatLocaleNumber,
} from '../src/utils/formatters';
import { formatMessageTime } from '../src/utils/dateFormat';
import { explainAuthError } from '../src/utils/auth-errors';
import { resolveInitialLocale } from '../locales/resolveLocale';

const assert = (cond: boolean, msg?: string) => {
  if (!cond) throw new Error(msg || 'Assertion failed');
};
assert.strictEqual = <T>(actual: T, expected: T, msg?: string) => {
  if (actual !== expected) {
    throw new Error(msg || `Expected ${String(expected)} but got ${String(actual)}`);
  }
};

function verifyNoEmptyLeafStrings(obj: Record<string, any>, locale: string, prefix = '') {
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      assert(v.trim().length > 0, `Empty translation string at ${locale}.${full}`);
    } else if (v && typeof v === 'object') {
      verifyNoEmptyLeafStrings(v, locale, full);
    }
  }
}

async function runTests() {
  console.log('--- Starting Ngopi i18n Completeness & Formatting Tests ---');

  // 1. Key parity between ID and EN
  console.log('1. Testing ID <-> EN translation key parity...');
  const parity = validateTranslationParity();
  assert.strictEqual(parity.missingInEn.length, 0, `Missing in EN: ${parity.missingInEn.join(', ')}`);
  assert.strictEqual(parity.missingInId.length, 0, `Missing in ID: ${parity.missingInId.join(', ')}`);
  assert.strictEqual(parity.ok, true);

  // 2. No empty leaf strings
  console.log('2. Testing no empty leaf strings in ID and EN...');
  verifyNoEmptyLeafStrings(locales.id, 'id');
  verifyNoEmptyLeafStrings(locales.en, 'en');

  // 3. No silent cross-language fallback on missing keys
  console.log('3. Testing missing key returns explicit marker without silent fallback...');
  const missing = translateKey('en', 'nonexistent.key.check');
  assert.strictEqual(missing, '[MISSING:en:nonexistent.key.check]');

  // 4. Interpolation works for both locales
  console.log('4. Testing parameterized translations...');
  assert.strictEqual(translateKey('id', 'ngopinomic.streakDays', { count: 5 }), 'Streak: 5 hari');
  assert.strictEqual(translateKey('en', 'ngopinomic.streakDays', { count: 5 }), 'Streak: 5 days');

  // 5. Locale resolution priority
  console.log('5. Testing locale resolution priority...');
  assert.strictEqual(
    resolveInitialLocale({ profileLang: 'en', storedLang: 'id', navigatorLang: 'id-ID' }),
    'en'
  );
  assert.strictEqual(
    resolveInitialLocale({ profileLang: null, storedLang: 'en', navigatorLang: 'id-ID' }),
    'en'
  );
  assert.strictEqual(
    resolveInitialLocale({ profileLang: null, storedLang: null, navigatorLang: 'en-US' }),
    'en'
  );
  assert.strictEqual(
    resolveInitialLocale({ profileLang: null, storedLang: null, navigatorLang: 'id-ID' }),
    'id'
  );
  assert.strictEqual(resolveInitialLocale({}), 'id');

  // 6. Locale-aware formatting
  console.log('6. Testing locale-aware numbers, currency, dates, and auth errors...');
  assert.strictEqual(formatLocaleNumber(104991, 'id'), '104.991');
  assert.strictEqual(formatLocaleNumber(104991, 'en'), '104,991');
  assert(formatLocaleCurrency(25000, 'id', 'IDR').includes('25.000'));
  assert(formatLocaleCurrency(25, 'en', 'USD').includes('$25'));
  assert(formatLocaleDate('2026-05-10T10:00:00Z', 'id').includes('Mei'));
  assert(formatLocaleDate('2026-05-10T10:00:00Z', 'en').includes('May'));

  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  assert(formatMessageTime(yesterday, 'id').startsWith('Kemarin, '));
  assert(formatMessageTime(yesterday, 'en').startsWith('Yesterday, '));

  const errId = explainAuthError({ response: { status: 401, data: {} } }, 'login', 'id');
  const errEn = explainAuthError({ response: { status: 401, data: {} } }, 'login', 'en');
  assert(errId.includes('Username atau password tidak cocok'));
  assert(errEn.includes('Username or password does not match'));

  console.log('ALL_FRONTEND_I18N_COMPLETENESS_TESTS_PASS');
}

runTests().catch((err) => {
  console.error('I18N_TEST_FAILED:', err);
  process.exit(1);
});
