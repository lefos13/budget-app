import assert from 'node:assert/strict';
import {
  BANK_RETURN_TTL_MS,
  GREEK_BANKS,
  clearBankReturnIntent,
  clearPreferredBankId,
  findGreekBank,
  findMatchingReturnPayment,
  matchInstalledBanks,
  readBankReturnIntent,
  readPreferredBankId,
  saveBankReturnIntent,
  savePreferredBankId,
  type BankReturnIntent,
} from '../src/lib/greek-banks';
import { launchBankApp, listInstalledBanks, scanRfCode } from '../src/lib/native-bridge';
import type { UpcomingPayment } from '../src/lib/upcoming-payments';

/*
 * Pure RF bank-launcher rules: the Greek bank catalog, installed-package matching, the preferred
 * bank preference, the 30-minute return intent (and its "still unsettled" match), plus the mocked
 * native scanner and bank launcher. The same rules drive the real Android plugins.
 */

const store = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, String(value));
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => store.clear(),
  key: (index: number) => [...store.keys()][index] ?? null,
  get length() {
    return store.size;
  },
};

let clipboardText = '';
const fakeNavigator = {
  clipboard: {
    writeText: async (text: string) => {
      clipboardText = text;
    },
  },
};

const fakeWindow: Record<string, unknown> = {
  localStorage,
  __AURA_NATIVE_MOCK__: {},
  addEventListener: () => {},
  removeEventListener: () => {},
  open: () => null,
};

Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true });
try {
  Object.defineProperty(globalThis, 'navigator', { value: fakeNavigator, configurable: true });
} catch {
  (globalThis as unknown as { navigator: typeof fakeNavigator }).navigator = fakeNavigator;
}

const mock = fakeWindow.__AURA_NATIVE_MOCK__ as {
  rfScanner?: { nextResult?: unknown };
  bankLauncher?: { installedPackages?: string[]; launchSucceeds?: boolean };
};

const VALID = 'RF09539007547034123456789';

function paymentOf(key: string, title = 'ΔΕΗ'): UpcomingPayment {
  return {
    key,
    source: 'BILL',
    id: key.split(':')[1] ?? key,
    seriesId: null,
    title,
    amount: 87.2,
    category: null,
    dueDate: '2026-12-05',
    repeatInterval: null,
    goal: null,
    reference: null,
    rfCode: VALID,
    overdue: false,
    dueSoon: true,
    carriedOver: false,
  };
}

async function main() {
  console.log('🧪 Starting RF bank launcher suite...\n');

  // --- Catalog --------------------------------------------------------------------------------
  assert.equal(GREEK_BANKS.length, 9);
  assert.equal(findGreekBank('nbg')?.nameEn, 'National Bank');
  assert.equal(findGreekBank('piraeus')?.packages.length, 2, 'winbank has the new and old package');
  assert.equal(findGreekBank('missing'), null);
  console.log('✓ Test 1: nine Greek banks with verified package names');

  // --- Installed matching ---------------------------------------------------------------------
  assert.deepEqual(matchInstalledBanks([]), []);
  const matches = matchInstalledBanks(['gr.winbank.mobile', 'com.nbg.mobile', 'com.unrelated.app']);
  assert.deepEqual(
    matches.map((match) => match.bank.id),
    ['nbg', 'piraeus'],
    'catalog order, unrelated packages ignored'
  );
  assert.equal(matches[1].matchedPackage, 'gr.winbank.mobile');
  assert.deepEqual(
    matchInstalledBanks(['gr.winbank.mobile.redesign']).map((match) => match.matchedPackage),
    ['gr.winbank.mobile.redesign'],
    'the redesigned winbank package wins when present'
  );
  console.log('✓ Test 2: installed packages map to the right bank');

  // --- Preferred bank -------------------------------------------------------------------------
  clearPreferredBankId();
  assert.equal(readPreferredBankId(), null);
  savePreferredBankId('eurobank');
  assert.equal(readPreferredBankId(), 'eurobank');
  savePreferredBankId('not-a-bank');
  assert.equal(readPreferredBankId(), 'eurobank', 'an unknown id never replaces the preference');
  clearPreferredBankId();
  assert.equal(readPreferredBankId(), null);
  console.log('✓ Test 3: preferred bank persists safely and can be cleared');

  // --- Return intent + TTL --------------------------------------------------------------------
  const now = 1_000_000_000_000;
  const intent: BankReturnIntent = {
    paymentKey: 'bill:abc',
    paymentTitle: 'ΔΕΗ',
    amount: 87.2,
    currency: 'EUR',
    bankId: 'nbg',
    bankName: 'National Bank',
    launchedAtMs: now,
  };
  const unsettled = [paymentOf('bill:abc')];

  saveBankReturnIntent(intent);
  assert.deepEqual(readBankReturnIntent(now + 60_000), intent);
  assert.equal(findMatchingReturnPayment(intent, unsettled, now + 60_000)?.key, 'bill:abc');
  assert.equal(findMatchingReturnPayment(intent, unsettled, now + BANK_RETURN_TTL_MS + 1), null);
  assert.equal(findMatchingReturnPayment({ ...intent, paymentKey: 'bill:other' }, unsettled, now), null);
  assert.equal(findMatchingReturnPayment(intent, [], now), null, 'a settled/absent bill cannot prompt');
  assert.equal(findMatchingReturnPayment(intent, unsettled, now - 1), null, 'a future launch time is invalid');

  assert.equal(readBankReturnIntent(now + BANK_RETURN_TTL_MS + 1), null, 'an expired intent is discarded');
  assert.equal(readBankReturnIntent(now), null, 'discarding removes the stored intent');

  saveBankReturnIntent(intent);
  clearBankReturnIntent();
  assert.equal(readBankReturnIntent(now), null);
  console.log('✓ Test 4: return intent expires after 30 minutes and only matches unsettled bills');

  // --- Mock scanner ---------------------------------------------------------------------------
  mock.rfScanner = {
    nextResult: {
      status: 'scanned',
      rfCode: VALID,
      rawText: `DIAS|${VALID}|AMOUNT:87,20`,
      source: 'barcode',
      amount: 87.2,
    },
  };
  const scanned = await scanRfCode({ title: 'Σάρωση' });
  assert.deepEqual(scanned, {
    status: 'scanned',
    rfCode: VALID,
    rawText: `DIAS|${VALID}|AMOUNT:87,20`,
    source: 'barcode',
    amount: 87.2,
  });

  mock.rfScanner = { nextResult: { status: 'permission_denied', permanentlyDenied: true } };
  assert.deepEqual(await scanRfCode(), { status: 'permission_denied', permanentlyDenied: true });

  mock.rfScanner = {};
  assert.deepEqual(await scanRfCode(), { status: 'cancelled' }, 'no queued result is a clean cancel');
  console.log('✓ Test 5: scanRfCode mocks a scan, permission denial and a cancel');

  // --- Mock bank launcher ---------------------------------------------------------------------
  mock.bankLauncher = { installedPackages: ['com.nbg.mobile'], launchSucceeds: true };
  assert.deepEqual(await listInstalledBanks(['com.nbg.mobile']), ['com.nbg.mobile']);
  assert.deepEqual(await listInstalledBanks(['com.eurobank.mobile']), ['com.nbg.mobile'], 'the mock owns the answer');

  clipboardText = '';
  const launched = await launchBankApp({ packageName: 'com.nbg.mobile', rfCode: 'rf09 5390 0754 7034 1234 56789', bankId: 'nbg' });
  assert.deepEqual(launched, { launched: true, copiedToClipboard: true });
  assert.equal(clipboardText, VALID, 'the clipboard receives the normalized code');
  assert.deepEqual(fakeWindow.__AURA_LAST_BANK_LAUNCH__, {
    packageName: 'com.nbg.mobile',
    rfCode: VALID,
    launched: true,
    copiedToClipboard: true,
    bankId: 'nbg',
  });

  mock.bankLauncher = { installedPackages: [], launchSucceeds: false };
  assert.deepEqual(await launchBankApp({ packageName: 'com.nbg.mobile', rfCode: VALID, bankId: 'nbg' }), {
    launched: false,
    copiedToClipboard: true,
  });
  assert.equal(
    (fakeWindow.__AURA_LAST_BANK_LAUNCH__ as { launched: boolean }).launched,
    false,
    'a failed launch is recorded honestly'
  );
  console.log('✓ Test 6: launchBankApp copies the RF code and records the attempt');

  // --- Web fallback ---------------------------------------------------------------------------
  delete fakeWindow.__AURA_NATIVE_MOCK__;
  clipboardText = '';
  assert.deepEqual(await listInstalledBanks(['com.nbg.mobile']), [], 'the web has no installed apps');
  const fallback = await launchBankApp({ packageName: 'com.nbg.mobile', rfCode: VALID, bankId: 'nbg' });
  assert.deepEqual(fallback, { launched: false, copiedToClipboard: true }, 'the web still copies the code');
  assert.equal(clipboardText, VALID);
  assert.deepEqual(await scanRfCode(), { status: 'cancelled' }, 'no native scanner on the web');
  console.log('✓ Test 7: the web falls back to clipboard + no launch');

  console.log('\n✅ RF bank launcher rules passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
