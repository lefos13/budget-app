import assert from 'node:assert/strict';
import type { WalletDetailData } from '../src/context/AppContext';
import {
  OFFLINE_SESSION_STORAGE_KEY,
  OFFLINE_WALLET_SNAPSHOT_PREFIX,
  SNAPSHOT_SCHEMA_VERSION,
  clearAllOfflineSnapshots,
  formatSnapshotTimestamp,
  isNetworkError,
  readOfflineSession,
  readWalletSnapshot,
  saveOfflineSession,
  saveWalletSnapshot,
  shouldBootOfflineSnapshot,
  walletSnapshotStorageKey,
} from '../src/lib/offline-snapshot';

/*
 * Ticket #23, pure seam: the read-only offline cache. These tests own a fake localStorage, so
 * they exercise the real storage keys, validation and purge rules without a browser.
 */

class MemoryStorage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const memory = new MemoryStorage();
(globalThis as unknown as { localStorage: Storage }).localStorage = memory as unknown as Storage;

const user = (id: string) => ({ id, name: `User ${id}`, email: `${id}@example.com`, avatarUrl: null });

const walletSummary = (id: string) => ({
  id,
  name: `Budget ${id}`,
  currency: 'EUR',
  monthlyBudget: 1000,
  color: '#6366f1',
  icon: 'wallet',
  userRole: 'OWNER',
  members: [],
  categories: [],
});

const walletData = (walletId: string, month: string, freeToSpend: number): WalletDetailData =>
  ({
    wallet: walletSummary(walletId),
    userRole: 'OWNER',
    currentUser: user('u1'),
    month,
    monthExpenses: [
      {
        id: `expense-${month}`,
        walletId,
        userId: 'u1',
        categoryId: null,
        title: 'Groceries',
        amount: 42.5,
        date: `${month}-03`,
        notes: null,
        isRecurring: false,
        category: null,
        user: user('u1'),
      },
    ],
    bonuses: [],
    plannedExpenses: [],
    metrics: {
      monthlyBudget: 1000,
      totalSpentMonth: 350,
      remainingBudget: 650,
      savings: { deposited: 0, savingsDue: 0, boost: 0 },
      bonus: 0,
      pendingCount: 1,
      overdueCount: 0,
      paidCount: 0,
      projection: {} as never,
      summary: { freeToSpend } as never,
    },
    categories: [],
    recentExpenses: [],
    invoices: [],
    upcomingPayments: {
      today: '2026-12-02',
      monthKey: month,
      items: [
        {
          key: `${walletId}:${month}:bill`,
          source: 'BILL',
          id: 'bill-1',
          title: 'ΔΕΗ',
          amount: 80,
          dueDate: `${month}-10`,
          overdue: false,
          dueSoon: true,
          carriedOver: false,
          rfCode: '1234567890123456789012345',
        },
      ],
      overdueItems: [],
      summary: {} as never,
    } as never,
    today: '2026-12-02',
  }) as unknown as WalletDetailData;

function run() {
  console.log('🧪 Starting offline snapshot suite...\n');

  /* Sessions remember who was signed in, which budgets they saw and which one was active. */
  saveOfflineSession({ user: user('u1'), wallets: [walletSummary('w1'), walletSummary('w2')], activeWalletId: 'w2' });
  const session = readOfflineSession();
  assert.ok(session, 'a saved session is readable');
  assert.equal(session?.version, SNAPSHOT_SCHEMA_VERSION);
  assert.equal(session?.user.id, 'u1');
  assert.deepEqual(
    session?.wallets.map((w) => w.id),
    ['w1', 'w2']
  );
  assert.equal(session?.activeWalletId, 'w2');
  console.log('✓ Test 1: session saves and reads back the active budget');

  /* A budget snapshot round-trips the read-only figures, the expense rows and the RF code. */
  const december = walletData('w1', '2026-12', 650);
  saveWalletSnapshot('u1', december);
  const saved = readWalletSnapshot('u1', 'w1', '2026-12');
  assert.ok(saved, 'the December snapshot is readable');
  assert.equal(saved?.month, '2026-12');
  assert.equal(saved?.walletData.metrics.summary.freeToSpend, 650);
  assert.equal(saved?.walletData.monthExpenses[0]?.title, 'Groceries');
  assert.equal(saved?.walletData.upcomingPayments.items[0]?.rfCode, '1234567890123456789012345');
  assert.equal(saved?.walletData.wallet.id, 'w1');
  assert.equal(walletSnapshotStorageKey('u1', 'w1'), `${OFFLINE_WALLET_SNAPSHOT_PREFIX}u1:w1`);
  assert.equal(walletSnapshotStorageKey('u1', 'w1', '2026-12'), `${OFFLINE_WALLET_SNAPSHOT_PREFIX}u1:w1:2026-12`);
  console.log('✓ Test 2: per-user/per-wallet snapshot keeps figures, expenses and RF codes');

  /* Month navigation works for viewed months; an unvisited month falls back to the latest one. */
  const november = walletData('w1', '2026-11', 500);
  saveWalletSnapshot('u1', november);
  assert.equal(readWalletSnapshot('u1', 'w1', '2026-11')?.walletData.metrics.summary.freeToSpend, 500);
  assert.equal(
    readWalletSnapshot('u1', 'w1', '2026-10')?.walletData.metrics.summary.freeToSpend,
    500,
    'an unvisited month falls back to the latest snapshot for the budget'
  );
  assert.equal(readWalletSnapshot('u2', 'w1', '2026-11'), null, 'another user cannot read the snapshot');
  assert.equal(readWalletSnapshot('u1', 'w2', '2026-11'), null, 'another budget has no snapshot');
  console.log('✓ Test 3: preferred month wins, other months fall back to the latest snapshot');

  /* Corrupt JSON and older/newer schema versions are ignored rather than trusted. */
  memory.setItem(OFFLINE_SESSION_STORAGE_KEY, '{not json');
  assert.equal(readOfflineSession(), null, 'corrupt session JSON is ignored');
  memory.setItem(OFFLINE_SESSION_STORAGE_KEY, JSON.stringify({ version: 2, savedAt: 'x', user: user('u1'), wallets: [], activeWalletId: null }));
  assert.equal(readOfflineSession(), null, 'a wrong session version is ignored');

  memory.setItem(walletSnapshotStorageKey('u1', 'w1', '2026-11'), JSON.stringify({ ...november, version: 99 }));
  assert.equal(
    readWalletSnapshot('u1', 'w1', '2026-11')?.walletData.metrics.summary.freeToSpend,
    500,
    'a wrong snapshot version falls through to the valid latest snapshot'
  );
  memory.setItem(walletSnapshotStorageKey('u1', 'w1'), 'not-json-at-all');
  assert.equal(readWalletSnapshot('u1', 'w1'), null, 'non-JSON snapshot bytes are ignored');
  console.log('✓ Test 4: corrupt JSON and wrong versions are ignored cleanly');

  /* Logout / account deletion must purge the session and every user's snapshots. */
  saveOfflineSession({ user: user('u1'), wallets: [walletSummary('w1')], activeWalletId: 'w1' });
  saveWalletSnapshot('u1', walletData('w1', '2026-12', 650));
  saveWalletSnapshot('u2', walletData('w2', '2026-12', 300));
  clearAllOfflineSnapshots();
  assert.equal(readOfflineSession(), null);
  assert.equal(readWalletSnapshot('u1', 'w1'), null);
  assert.equal(readWalletSnapshot('u2', 'w2'), null);
  const leftover: string[] = [];
  for (let index = 0; index < memory.length; index += 1) {
    const key = memory.key(index);
    if (key && (key === OFFLINE_SESSION_STORAGE_KEY || key.startsWith(OFFLINE_WALLET_SNAPSHOT_PREFIX))) {
      leftover.push(key);
    }
  }
  assert.deepEqual(leftover, [], 'no offline key survives the purge');
  console.log('✓ Test 5: clearAllOfflineSnapshots purges the session and every wallet snapshot');

  /* Transport failures fall back offline; HTTP answers never do. */
  assert.equal(isNetworkError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkError(new TypeError('Load failed')), true);
  assert.equal(isNetworkError(new Error('NetworkError when attempting to fetch resource.')), true);
  assert.equal(isNetworkError(new Error('The Internet connection appears to be offline.')), true);
  if (typeof DOMException !== 'undefined') {
    assert.equal(isNetworkError(new DOMException('offline', 'NetworkError')), true);
  }
  assert.equal(isNetworkError(new Error('Unauthorized')), false);
  assert.equal(isNetworkError({ status: 500, message: 'Internal Server Error' }), false);
  assert.equal(isNetworkError(new Response(null, { status: 401 })), false);
  console.log('✓ Test 6: network failures are distinguished from parsed HTTP errors');

  /* Booting the cache needs both a failed connection and a saved session. */
  assert.equal(
    shouldBootOfflineSnapshot({ navigatorOnline: true, networkError: false, hasCachedSession: true }),
    false
  );
  assert.equal(
    shouldBootOfflineSnapshot({ navigatorOnline: false, networkError: false, hasCachedSession: true }),
    true
  );
  assert.equal(
    shouldBootOfflineSnapshot({ navigatorOnline: true, networkError: true, hasCachedSession: true }),
    true
  );
  assert.equal(
    shouldBootOfflineSnapshot({ navigatorOnline: false, networkError: true, hasCachedSession: false }),
    false,
    'without a cache there is nothing to boot (the empty state shows instead)'
  );
  console.log('✓ Test 7: shouldBootOfflineSnapshot requires a failure and a cached session');

  /* "Updated at" is a compact localized date-time, or nothing for garbage. */
  const iso = new Date(2026, 11, 2, 1, 26).toISOString();
  const sameDay = new Date(2026, 11, 2, 18, 0);
  const otherDay = new Date(2026, 11, 9, 18, 0);
  assert.equal(formatSnapshotTimestamp(iso, 'en', sameDay), 'today, 01:26');
  assert.equal(formatSnapshotTimestamp(iso, 'el', sameDay), 'σήμερα, 01:26');
  const enOther = formatSnapshotTimestamp(iso, 'en', otherDay);
  const elOther = formatSnapshotTimestamp(iso, 'el', otherDay);
  assert.ok(/^2 Dec/.test(enOther) && enOther.endsWith('01:26'), enOther);
  assert.ok(/^2 Δεκ/.test(elOther) && elOther.endsWith('01:26'), elOther);
  assert.ok(!enOther.includes('/') && !elOther.includes('/'), 'never numeric d/m/yy');
  assert.equal(formatSnapshotTimestamp('not-a-date', 'en'), '');
  assert.equal(formatSnapshotTimestamp('', 'el'), '');
  console.log('✓ Test 8: snapshot timestamps format compactly and fail cleanly');

  console.log('\n✅ Offline snapshot suite passed!\n');
}

run();
