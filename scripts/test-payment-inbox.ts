import assert from 'node:assert/strict';
import { addDaysToCalendarDateKey, userTodayCalendarDateKey } from '../src/lib/calendar-date';
import {
  DEDUPE_WINDOW_MS,
  clearMerchantMemory,
  deduplicateDetectedPayments,
  isLikelyOutgoingPaymentText,
  lookupMerchantMemory,
  matchUpcomingPayment,
  normalizeForMatch,
  normalizeMerchantKey,
  readMerchantMemoryMap,
  rememberMerchantMapping,
  shouldIgnoreNotificationText,
  type DetectedPayment,
} from '../src/lib/payment-inbox';
import { createPaymentInboxAdapter } from '../src/lib/payment-inbox-adapter';
import type { NativeMockState } from '../src/lib/native-bridge';
import type { UpcomingPayment } from '../src/lib/upcoming-payments';

/*
 * Guards the pending-payments inbox: notification relevance, the two-minute cross-app merge,
 * upcoming-payment matching, per-user merchant memory, and the platform adapter's empty/safe
 * degradation on web and in the Play Store flavor.
 */

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, String(value));
    },
  } as Storage;
}

interface MockWindow {
  localStorage: Storage;
  __AURA_NATIVE_MOCK__?: NativeMockState;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
  dispatchEvent: (event: Event) => boolean;
}

const listeners = new Map<string, Set<(event: Event) => void>>();
const mockWindow: MockWindow = {
  localStorage: createStorage(),
  addEventListener: (type, listener) => {
    const set = listeners.get(type) ?? new Set();
    set.add(listener);
    listeners.set(type, set);
  },
  removeEventListener: (type, listener) => {
    listeners.get(type)?.delete(listener);
  },
  dispatchEvent: (event) => {
    for (const listener of listeners.get(event.type) ?? []) listener(event);
    return true;
  },
};

Object.defineProperty(globalThis, 'window', {
  value: mockWindow,
  configurable: true,
  writable: true,
});

function detected(overrides: Partial<DetectedPayment> = {}): DetectedPayment {
  return {
    id: 'detected-1',
    amount: 12.4,
    currency: 'EUR',
    merchant: 'Σκλαβενίτης',
    sourceApp: 'NBG',
    capturedAtMs: 1_700_000_000_000,
    captureSource: 'android_notification',
    ...overrides,
  };
}

function upcoming(overrides: Partial<UpcomingPayment> = {}): UpcomingPayment {
  return {
    key: 'bill:1',
    source: 'BILL',
    id: 'bill-1',
    seriesId: null,
    title: 'ΔΕΗ',
    amount: 12.4,
    category: null,
    dueDate: addDaysToCalendarDateKey(userTodayCalendarDateKey(), 5),
    repeatInterval: null,
    goal: null,
    reference: null,
    rfCode: null,
    overdue: false,
    dueSoon: false,
    carriedOver: false,
    ...overrides,
  };
}

async function run() {
  console.log('🧪 Starting pending payments inbox guard suite...\n');

  // 1. Relevance: OTPs, incoming money, balances and promotions never become expenses.
  for (const text of [
    'Your OTP is 482103',
    'Verification code 123456',
    '3DS verification code: 9911',
    'Your passcode is 0000',
    'One-time password 5566',
    'Κωδικός επιβεβαίωσης: 8821',
    'Ο κωδικός μιας χρήσης είναι 4455',
    'Κωδικός ασφαλείας 7788',
  ]) {
    assert.equal(shouldIgnoreNotificationText(text), true, `OTP ignored: ${text}`);
  }
  for (const text of [
    'You received €50.00 from Maria',
    'Credit of €120 to your account',
    'Your refund was processed',
    'Refunded €20.00',
    'Your salary has been deposited',
    'Πίστωση €30,00 στον λογαριασμό σας',
    'Πιστώθηκε το ποσό των €45,00',
    'Επιστροφή χρημάτων €18,00',
    'Εμβασμα εισερχόμενο από Γιώργος',
    'Κατάθεση €200,00',
    'Μισθός Δεκεμβρίου',
    'Λάβατε €25,00',
    'Εισερχόμενη μεταφορά',
  ]) {
    assert.equal(shouldIgnoreNotificationText(text), true, `incoming money ignored: ${text}`);
  }
  for (const text of [
    'Available balance: €1,240.00',
    'Your monthly statement is ready',
    'Διαθέσιμο υπόλοιπο: 1.240,00 €',
    'Ο λογαριασμός κίνησης είναι έτοιμος',
  ]) {
    assert.equal(shouldIgnoreNotificationText(text), true, `balance summary ignored: ${text}`);
  }
  for (const text of [
    'Special offer: 20% discount today',
    'Cashback up to €5 on your next purchase',
    'Προσφορά για εσάς',
    'Επιβράβευση πελατών',
    'Κέρδισε δώρα',
  ]) {
    assert.equal(shouldIgnoreNotificationText(text), true, `promotion ignored: ${text}`);
  }

  for (const text of [
    'Card purchase €12.40 at Σκλαβενίτης',
    'You paid €8.90 at Coffee Lab',
    'Payment to ΔΕΗ €45.00',
    'Your card was charged €19.99',
    'Debit card payment €5.50',
    'Αγορά με κάρτα €12,40',
    'Πληρωμή προς Cosmote €32,00',
    'Χρέωση κάρτας €9,90',
    'Συναλλαγή κάρτας σε Netflix',
    'Μεταφορά σε Vodafone',
  ]) {
    assert.equal(isLikelyOutgoingPaymentText(text), true, `outgoing recognized: ${text}`);
  }
  assert.equal(isLikelyOutgoingPaymentText('Your OTP is 123456'), false, 'an OTP is never outgoing');
  assert.equal(isLikelyOutgoingPaymentText('Καλημέρα!'), false, 'small talk is not a payment');
  assert.equal(isLikelyOutgoingPaymentText(''), false);
  console.log('✓ Test 1: Greek/English relevance and exclusion rules');

  // 2. Cross-app dedupe: the same card payment reported twice becomes one row.
  const base = 1_700_000_000_000;
  const merged = deduplicateDetectedPayments([
    detected({
      id: 'google',
      merchant: 'Google Wallet: Αγορά με κάρτα €12.40',
      sourceApp: 'Google Wallet',
      capturedAtMs: base,
    }),
    detected({
      id: 'nbg',
      merchant: 'Σκλαβενίτης',
      sourceApp: 'NBG',
      capturedAtMs: base + 60_000,
    }),
  ]);
  assert.equal(merged.length, 1, 'two reports of the same purchase collapse');
  assert.equal(merged[0].merchant, 'Σκλαβενίτης', 'the clean merchant title wins');
  assert.deepEqual(merged[0].mergedIds.sort(), ['google', 'nbg'], 'every original id is kept');
  assert.deepEqual(merged[0].sourceApps, ['Google Wallet', 'NBG'], 'every source app is kept');

  const tooLate = deduplicateDetectedPayments([
    detected({ id: 'a', capturedAtMs: base }),
    detected({ id: 'b', capturedAtMs: base + DEDUPE_WINDOW_MS + 1 }),
  ]);
  assert.equal(tooLate.length, 2, 'more than two minutes apart is two payments');

  const differentAmount = deduplicateDetectedPayments([
    detected({ id: 'a', amount: 12.4, capturedAtMs: base }),
    detected({ id: 'b', amount: 12.8, capturedAtMs: base + 60_000 }),
  ]);
  assert.equal(differentAmount.length, 2, 'different amounts are different payments');

  const differentCurrency = deduplicateDetectedPayments([
    detected({ id: 'a', currency: 'EUR', capturedAtMs: base }),
    detected({ id: 'b', currency: 'USD', capturedAtMs: base + 60_000 }),
  ]);
  assert.equal(differentCurrency.length, 2, 'different currencies never merge');
  console.log('✓ Test 2: 2-minute cross-app dedupe keeps the clean merchant and all ids');

  // 3. Matching: ±1% amount plus a Greek/English title or alias.
  assert.equal(normalizeForMatch('  ΔΕΗ  Α.Ε.  '), 'δεη α ε');
  assert.equal(normalizeForMatch('Σκλαβενίτης'), 'σκλαβενιτησ');

  const alias = matchUpcomingPayment(
    detected({ merchant: 'DEI', amount: 12.5, capturedAtMs: Date.now() }),
    [upcoming({ title: 'ΔΕΗ', amount: 12.5 })]
  );
  assert.ok(alias, 'ΔΕΗ and DEI are the same biller');
  assert.equal(alias?.reason, 'amount_and_title');
  assert.equal(alias?.confidence, 'high');

  const withinTolerance = matchUpcomingPayment(
    detected({ merchant: 'ΔΕΗ', amount: 10, capturedAtMs: Date.now() }),
    [upcoming({ title: 'ΔΕΗ λογαριασμός', amount: 10.1 })]
  );
  assert.ok(withinTolerance, '±1% absorbs a small bank fee');

  const outsideTolerance = matchUpcomingPayment(
    detected({ merchant: 'ΔΕΗ', amount: 10, capturedAtMs: Date.now() }),
    [upcoming({ title: 'ΔΕΗ λογαριασμός', amount: 10.3 })]
  );
  assert.equal(outsideTolerance, null, 'more than 1% away is not a match');

  const exactOnly = matchUpcomingPayment(
    detected({ merchant: 'Unknown Cafe', amount: 5, capturedAtMs: Date.now() }),
    [upcoming({ title: 'Something unrelated', amount: 5 })]
  );
  assert.ok(exactOnly, 'a single near-exact amount due soon is a suggestion');
  assert.equal(exactOnly?.reason, 'exact_amount');
  assert.equal(exactOnly?.confidence, 'medium');

  const ambiguous = matchUpcomingPayment(
    detected({ merchant: 'Unknown Cafe', amount: 5, capturedAtMs: Date.now() }),
    [
      upcoming({ id: 'one', key: 'bill:one', title: 'First', amount: 5, dueDate: addDaysToCalendarDateKey(userTodayCalendarDateKey(), 3) }),
      upcoming({ id: 'two', key: 'bill:two', title: 'Second', amount: 5, dueDate: addDaysToCalendarDateKey(userTodayCalendarDateKey(), 4) }),
    ]
  );
  assert.equal(ambiguous, null, 'two exact-amount candidates without a title are ambiguous');

  assert.equal(matchUpcomingPayment(detected({ amount: 0 }), [upcoming()]), null);
  assert.equal(matchUpcomingPayment(detected(), []), null);
  console.log('✓ Test 3: ±1% and Greek/English aliases, exact-amount only when unambiguous');

  // 4. Merchant memory is per user, normalized, capped and cleared.
  assert.equal(normalizeMerchantKey('  ΣΚΛΑΒΕΝΊΤΗΣ  Α.Ε. '), 'σκλαβενιτησ α.ε.');
  rememberMerchantMapping('userA', {
    merchant: 'Σκλαβενίτης',
    categoryId: 'cat-groceries',
    walletId: 'wallet-1',
    titleOverride: 'Σούπερ μάρκετ',
  });
  const remembered = lookupMerchantMemory('userA', 'ΣΚΛΑΒΕΝΙΤΗΣ');
  assert.ok(remembered, 'a remembered merchant is found regardless of case/accent');
  assert.equal(remembered?.categoryId, 'cat-groceries');
  assert.equal(remembered?.walletId, 'wallet-1');
  assert.equal(remembered?.titleOverride, 'Σούπερ μάρκετ');
  assert.equal(lookupMerchantMemory('userB', 'Σκλαβενίτης'), null, 'memory never crosses users');

  rememberMerchantMapping('userB', { merchant: 'Netflix', categoryId: null, walletId: 'wallet-2' });
  assert.equal(readMerchantMemoryMap('userA')['σκλαβενιτησ']?.walletId, 'wallet-1');
  assert.equal(readMerchantMemoryMap('userB')['netflix']?.walletId, 'wallet-2');

  clearMerchantMemory('userA');
  assert.equal(lookupMerchantMemory('userA', 'Σκλαβενίτης'), null);
  assert.ok(lookupMerchantMemory('userB', 'Netflix'), 'clearing one user leaves the other alone');
  clearMerchantMemory();
  assert.equal(lookupMerchantMemory('userB', 'Netflix'), null, 'sign-out clears every user');

  for (let index = 0; index < 205; index += 1) {
    rememberMerchantMapping('userA', {
      merchant: `Merchant ${index}`,
      categoryId: null,
      walletId: 'wallet-1',
    });
  }
  const capped = readMerchantMemoryMap('userA');
  assert.equal(Object.keys(capped).length, 200, 'memory keeps the 200 most recent merchants');
  assert.ok(capped['merchant 204'], 'the newest merchant survives the cap');
  assert.equal(capped['merchant 0'], undefined, 'the oldest merchant is pruned');
  clearMerchantMemory();
  console.log('✓ Test 4: local merchant memory is normalized, isolated, capped and cleared');

  // 5. Adapter: mock mode mirrors the native queue; web/play degrade to empty.
  const inboxItems = [
    {
      id: 'mock-1',
      amount: 9.9,
      merchant: 'Coffee Lab',
      sourceApp: 'Google Wallet',
      capturedAtMs: base,
    },
    {
      id: 'mock-invalid',
      amount: 0,
      merchant: 'Not a payment',
      sourceApp: 'Google Wallet',
      capturedAtMs: base,
    },
  ];
  mockWindow.__AURA_NATIVE_MOCK__ = { paymentInbox: { items: inboxItems } };

  const mockAdapter = createPaymentInboxAdapter();
  const listed = await mockAdapter.listPending();
  assert.equal(listed.length, 1, 'invalid mock items are filtered out');
  assert.equal(listed[0].id, 'mock-1');
  assert.equal(listed[0].currency, 'EUR', 'currency defaults to EUR');
  assert.equal(listed[0].captureSource, 'mock', 'mock capture source is explicit');

  let changes = 0;
  const unsubscribe = mockAdapter.subscribe?.(() => {
    changes += 1;
  });
  await mockAdapter.resolve(['mock-1']);
  assert.equal(
    mockWindow.__AURA_NATIVE_MOCK__.paymentInbox?.items?.some((item) => item.id === 'mock-1'),
    false,
    'resolve removes the item'
  );
  assert.equal(changes, 1, 'resolve notifies subscribers');
  unsubscribe?.();
  await mockAdapter.resolve(['mock-1']);
  assert.equal(changes, 1, 'unsubscribing stops notifications');

  delete mockWindow.__AURA_NATIVE_MOCK__;
  const webAdapter = createPaymentInboxAdapter();
  assert.deepEqual(await webAdapter.listPending(), [], 'the web has no inbox');
  await webAdapter.resolve(['anything']);

  // The Play Store flavor never touches the notification listener.
  mockWindow.__AURA_NATIVE_MOCK__ = { flavor: 'play' };
  assert.deepEqual(await createPaymentInboxAdapter().listPending(), []);

  // A real `full` shell before the plugin ships still degrades to an empty inbox.
  mockWindow.__AURA_NATIVE_MOCK__ = { flavor: 'full' };
  const capacitorGlobal = globalThis as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } };
  capacitorGlobal.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  assert.deepEqual(await createPaymentInboxAdapter().listPending(), [], 'a missing plugin is an empty inbox');
  delete capacitorGlobal.Capacitor;
  delete mockWindow.__AURA_NATIVE_MOCK__;
  console.log('✓ Test 5: mock adapter resolves through the DOM event; web/play are safely empty');

  console.log('\n✅ Pending payments inbox guards passed');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
