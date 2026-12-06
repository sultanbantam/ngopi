import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { lookupKey, validateTranslationParity } from '../../frontend/locales';

const FRONTEND_ROOT = path.resolve(__dirname, '../../frontend');

const WRAPPER_OR_SHELL_ROUTES = new Set([
  'app/+html.tsx',
  'app/(auth)/_layout.tsx',
  'app/(main)/bambupedia.tsx',
  'app/(main)/boomboom.tsx',
  'app/(main)/cekkes.tsx',
  'app/(main)/green.tsx',
  'app/(main)/green/admin.tsx',
  'app/(main)/health.tsx',
  'app/(main)/merchant/index.tsx',
  'app/(main)/partnership.tsx'.replace('(main)/', ''), // root partnership.tsx wraps (main)/partnership.tsx
  'app/partnership.tsx',
  'app/(main)/warung/[id].tsx',
]);

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsx(full));
    } else if (entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

async function runTests() {
  console.log('--- Starting Route & Component i18n Coverage Tests ---');

  const parity = validateTranslationParity();
  assert.strictEqual(parity.ok, true, 'ID/EN translation parity must be 100%');

  const appFiles = walkTsx(path.join(FRONTEND_ROOT, 'app'));
  const missingRouteHooks: string[] = [];

  for (const file of appFiles) {
    const rel = path.relative(FRONTEND_ROOT, file).replace(/\\/g, '/');
    if (WRAPPER_OR_SHELL_ROUTES.has(rel)) continue;
    const content = fs.readFileSync(file, 'utf-8');
    if (!/(useLanguage|translateKey|LanguageProvider)/.test(content)) {
      missingRouteHooks.push(rel);
    }
  }

  assert.strictEqual(
    missingRouteHooks.length,
    0,
    `Routes missing i18n integration: ${missingRouteHooks.join(', ')}`
  );
  console.log(`✓ All ${appFiles.length} app routes verified (wrappers/shells + i18n-integrated screens).`);

  // Verify every tk('...') or t('namespace.key') key across frontend/app and frontend/src exists in both locales
  const allFiles = [
    ...appFiles,
    ...walkTsx(path.join(FRONTEND_ROOT, 'src')),
  ];
  const missingKeys: string[] = [];
  const keyCallRegex = /\b(?:tk|t)\(\s*['"]([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)['"]\s*(?:\)|,\s*\{)/g;

  for (const file of allFiles) {
    const rel = path.relative(FRONTEND_ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf-8');
    let match: RegExpExecArray | null;
    while ((match = keyCallRegex.exec(content)) !== null) {
      const key = match[1];
      if (lookupKey('id', key) === undefined || lookupKey('en', key) === undefined) {
        missingKeys.push(`${rel} -> ${key}`);
      }
    }
  }

  assert.strictEqual(
    missingKeys.length,
    0,
    `Undefined translation keys found:\n${missingKeys.join('\n')}`
  );
  console.log(`✓ All dictionary key references across ${allFiles.length} TSX files exist in both ID & EN.`);
  console.log('ALL_ROUTE_AND_COMPONENT_I18N_TESTS_PASS');
}

runTests().catch((err) => {
  console.error('ROUTE_I18N_TEST_FAILED:', err);
  process.exit(1);
});
