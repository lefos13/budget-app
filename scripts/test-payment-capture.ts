import assert from 'node:assert/strict';
import { GREEK_BANKS } from '../src/lib/greek-banks';
import {
  CAPTURE_APP_CATALOG,
  countSelectedCaptureApps,
  defaultAllowedPackages,
  isCaptureAppSelected,
  selectAllCapturePackages,
  shouldShowPaymentCaptureSettings,
  toggleCaptureApp,
  type CaptureAppInfo,
} from '../src/lib/payment-capture';

/*
 * Guards the on-device payment-capture settings domain: one unique app/package per catalog entry,
 * the shared Greek bank coverage, multi-package toggling, and the `full`-flavor-only gate.
 */

function findApp(id: string): CaptureAppInfo {
  const app = CAPTURE_APP_CATALOG.find((entry) => entry.id === id);
  assert.ok(app, `catalog entry ${id} is missing`);
  return app;
}

async function run() {
  console.log('🧪 Starting payment capture guard suite...\n');

  // 1. Unique ids/packages and full coverage of the shared bank catalog + Google Wallet.
  const ids = CAPTURE_APP_CATALOG.map((app) => app.id);
  assert.equal(new Set(ids).size, ids.length, 'catalog ids must be unique');
  const packages = CAPTURE_APP_CATALOG.flatMap((app) => [...app.packages]);
  assert.equal(new Set(packages).size, packages.length, 'package names must be unique');
  assert.ok(ids.includes('google_wallet'));
  assert.ok(
    CAPTURE_APP_CATALOG.some((app) => app.packages.includes('com.google.android.apps.walletnfcrel')),
    'Google Wallet package must be covered'
  );
  for (const bank of GREEK_BANKS) {
    const app = findApp(bank.id);
    assert.deepEqual([...app.packages], [...bank.packages], `${bank.id} packages must match`);
  }
  console.log('✓ Test 1: unique catalog with Google Wallet and all Greek banks');

  // 2. Default allowlist includes every catalog package.
  const defaults = defaultAllowedPackages();
  assert.deepEqual(defaults, packages);
  assert.equal(countSelectedCaptureApps(defaults), CAPTURE_APP_CATALOG.length);
  assert.equal(defaults.length, packages.length);
  console.log('✓ Test 2: default allowlist selects every supported app');

  // 3. Multi-package banks toggle both their packages together.
  for (const id of ['piraeus', 'alpha']) {
    const app = findApp(id);
    assert.ok(app.packages.length >= 2, `${id} must have multiple packages in the catalog`);
    const off = toggleCaptureApp(app, defaults, false);
    assert.ok(
      app.packages.every((packageName) => !off.includes(packageName)),
      `${id} must remove every package when cleared`
    );
    assert.equal(isCaptureAppSelected(app, off), false);
    const on = toggleCaptureApp(app, off, true);
    assert.ok(
      app.packages.every((packageName) => on.includes(packageName)),
      `${id} must restore every package when checked`
    );
    assert.equal(isCaptureAppSelected(app, on), true);
  }
  console.log('✓ Test 3: Piraeus and Alpha Bank toggle both of their packages');

  // 4. Select all restores the full catalog after a clear.
  const cleared = toggleCaptureApp(findApp('nbg'), defaults, false);
  assert.equal(cleared.includes('com.nbg.mobile'), false);
  const all = selectAllCapturePackages();
  assert.deepEqual(all, defaults);
  assert.equal(countSelectedCaptureApps(all), CAPTURE_APP_CATALOG.length);
  console.log('✓ Test 4: select all restores every package');

  // 5. The profile card only exists on native + `full` + real auth.
  assert.equal(
    shouldShowPaymentCaptureSettings({ isNative: true, flavor: 'full', authMode: 'normal' }),
    true
  );
  assert.equal(
    shouldShowPaymentCaptureSettings({ isNative: true, flavor: 'play', authMode: 'normal' }),
    false,
    'the Play Store flavor must never show capture settings'
  );
  assert.equal(
    shouldShowPaymentCaptureSettings({ isNative: true, flavor: 'web', authMode: 'normal' }),
    false
  );
  assert.equal(
    shouldShowPaymentCaptureSettings({ isNative: false, flavor: 'full', authMode: 'normal' }),
    false,
    'the web app must never show capture settings'
  );
  assert.equal(
    shouldShowPaymentCaptureSettings({ isNative: true, flavor: 'full', authMode: 'mock' }),
    false,
    'mock auth must not show native capture settings'
  );
  console.log('✓ Test 5: settings are gated to native full-flavor normal auth');

  console.log('\n✅ Payment capture guard suite passed.');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
