import assert from 'node:assert/strict';
import {
  DEFAULT_ANDROID_STORE_URL,
  DISMISSED_UPDATE_STORAGE_KEY,
  dismissSoftUpdate,
  evaluateAppVersionPolicy,
  isSoftUpdateDismissed,
  parseMobileVersionConfig,
} from '../src/lib/mobile-version';
import type { NativeBuildInfo } from '../src/lib/native-bridge';

/*
 * Pure seam for issue #24: environment parsing, the FORCE / SOFT / OK evaluation and the
 * dismissed-version storage that re-shows the banner when the server bumps `latest`.
 */

function androidBuild(overrides: Partial<NativeBuildInfo> = {}): NativeBuildInfo {
  return {
    versionName: '1.0.0',
    versionCode: 1,
    flavor: 'play',
    platform: 'android',
    ...overrides,
  };
}

function iosBuild(overrides: Partial<NativeBuildInfo> = {}): NativeBuildInfo {
  return androidBuild({ platform: 'ios', flavor: 'full', ...overrides });
}

const validPayload = {
  android: {
    minVersionCode: 5,
    latestVersionCode: 9,
    storeUrl: 'https://play.google.com/store/apps/details?id=gr.lnf.budget',
  },
  ios: {
    minVersionCode: 3,
    latestVersionCode: 7,
    storeUrl: 'https://apps.apple.com/app/id000000000',
  },
  message: { en: 'A new version is ready.', el: 'Μια νέα έκδοση είναι έτοιμη.' },
  forceMessage: { en: 'Please update to continue.', el: 'Ενημερώστε για να συνεχίσετε.' },
};

function run() {
  console.log('🧪 Starting mobile version policy tests...\n');

  // 1. Defaults: both platforms start at version 1, Android gets the Play listing.
  assert.deepEqual(parseMobileVersionConfig({}), {
    android: {
      minVersionCode: 1,
      latestVersionCode: 1,
      storeUrl: DEFAULT_ANDROID_STORE_URL,
    },
    ios: { minVersionCode: 1, latestVersionCode: 1, storeUrl: '' },
    message: {},
    forceMessage: {},
  });
  assert.equal(
    DEFAULT_ANDROID_STORE_URL,
    'https://play.google.com/store/apps/details?id=gr.lnf.budget'
  );
  console.log('✓ Test 1: defaults');

  // 2. Valid positive integers and custom store URLs are kept.
  const configured = parseMobileVersionConfig({
    MOBILE_ANDROID_MIN_VERSION_CODE: ' 4 ',
    MOBILE_ANDROID_LATEST_VERSION_CODE: '12',
    MOBILE_ANDROID_STORE_URL: 'market://details?id=gr.lnf.budget',
    MOBILE_IOS_MIN_VERSION_CODE: '2',
    MOBILE_IOS_LATEST_VERSION_CODE: '6',
    MOBILE_IOS_STORE_URL: '  https://apps.apple.com/app/id42  ',
  });
  assert.deepEqual(configured.android, {
    minVersionCode: 4,
    latestVersionCode: 12,
    storeUrl: 'market://details?id=gr.lnf.budget',
  });
  assert.deepEqual(configured.ios, {
    minVersionCode: 2,
    latestVersionCode: 6,
    storeUrl: 'https://apps.apple.com/app/id42',
  });
  console.log('✓ Test 2: configured version windows and store URLs');

  // 3. Invalid, zero, negative and fractional values fall back to 1.
  for (const invalid of ['0', '-3', '2.5', 'abc', '', '  ']) {
    const config = parseMobileVersionConfig({
      MOBILE_ANDROID_MIN_VERSION_CODE: invalid,
      MOBILE_ANDROID_LATEST_VERSION_CODE: invalid,
      MOBILE_IOS_MIN_VERSION_CODE: invalid,
      MOBILE_IOS_LATEST_VERSION_CODE: invalid,
    });
    assert.equal(config.android.minVersionCode, 1, `android min falls back for "${invalid}"`);
    assert.equal(config.android.latestVersionCode, 1, `android latest falls back for "${invalid}"`);
    assert.equal(config.ios.minVersionCode, 1, `ios min falls back for "${invalid}"`);
    assert.equal(config.ios.latestVersionCode, 1, `ios latest falls back for "${invalid}"`);
  }
  console.log('✓ Test 3: invalid version codes fall back to 1');

  // 4. A latest below min is clamped up so FORCE always implies below latest too.
  const clamped = parseMobileVersionConfig({
    MOBILE_ANDROID_MIN_VERSION_CODE: '10',
    MOBILE_ANDROID_LATEST_VERSION_CODE: '3',
    MOBILE_IOS_MIN_VERSION_CODE: '8',
    MOBILE_IOS_LATEST_VERSION_CODE: '2',
  });
  assert.equal(clamped.android.latestVersionCode, 10);
  assert.equal(clamped.ios.latestVersionCode, 8);
  console.log('✓ Test 4: latest clamps up to min');

  // 5. Unsafe or empty Android store URLs fall back; iOS keeps a trimmed string.
  for (const unsafe of ['', '   ', 'not a url', 'javascript:alert(1)', 'ftp://example.com/app']) {
    const config = parseMobileVersionConfig({ MOBILE_ANDROID_STORE_URL: unsafe });
    assert.equal(
      config.android.storeUrl,
      DEFAULT_ANDROID_STORE_URL,
      `unsafe store URL "${unsafe}" falls back`
    );
  }
  assert.equal(
    parseMobileVersionConfig({ MOBILE_ANDROID_STORE_URL: 'http://example.com/app' }).android.storeUrl,
    'http://example.com/app'
  );
  assert.equal(
    parseMobileVersionConfig({ MOBILE_ANDROID_STORE_URL: 'https://example.com/app' }).android.storeUrl,
    'https://example.com/app'
  );
  console.log('✓ Test 5: only safe store URL schemes pass');

  // 6. Optional messages are trimmed and omitted when blank.
  const messages = parseMobileVersionConfig({
    MOBILE_UPDATE_MESSAGE_EN: '  Update for new features  ',
    MOBILE_UPDATE_MESSAGE_EL: '   ',
    MOBILE_FORCE_UPDATE_MESSAGE_EN: '',
    MOBILE_FORCE_UPDATE_MESSAGE_EL: '  Απαιτείται ενημέρωση  ',
  });
  assert.deepEqual(messages.message, { en: 'Update for new features' });
  assert.deepEqual(messages.forceMessage, { el: 'Απαιτείται ενημέρωση' });
  console.log('✓ Test 6: optional messages');

  // 7. Evaluation degrades safely to OK: web, unknown build, malformed payloads.
  assert.equal(evaluateAppVersionPolicy(androidBuild({ platform: 'web' }), validPayload).status, 'OK');
  assert.equal(evaluateAppVersionPolicy(androidBuild({ versionCode: 0 }), validPayload).status, 'OK');
  assert.equal(evaluateAppVersionPolicy(androidBuild({ versionCode: -2 }), validPayload).status, 'OK');
  for (const payload of [
    null,
    undefined,
    'nope',
    42,
    [],
    {},
    { android: null },
    { android: { minVersionCode: 5 } },
    { android: { minVersionCode: 5, latestVersionCode: '9' } },
    { android: { minVersionCode: 0, latestVersionCode: 9 } },
    { android: { minVersionCode: 5, latestVersionCode: -1 } },
    { android: { minVersionCode: 5.5, latestVersionCode: 9 } },
  ]) {
    const result = evaluateAppVersionPolicy(androidBuild({ versionCode: 1 }), payload);
    assert.equal(result.status, 'OK', `malformed payload ${JSON.stringify(payload)} degrades to OK`);
  }
  console.log('✓ Test 7: safe degradation to OK');

  // 8. FORCE below min, SOFT between min and latest, OK at/above latest.
  const forced = evaluateAppVersionPolicy(androidBuild({ versionCode: 4, versionName: '0.4' }), validPayload);
  assert.equal(forced.status, 'FORCE');
  assert.equal(forced.platform, 'android');
  assert.equal(forced.minVersionCode, 5);
  assert.equal(forced.latestVersionCode, 9);
  assert.equal(forced.installedVersionCode, 4);
  assert.equal(forced.installedVersionName, '0.4');
  assert.equal(forced.messageEn, 'A new version is ready.');
  assert.equal(forced.messageEl, 'Μια νέα έκδοση είναι έτοιμη.');
  assert.equal(forced.forceMessageEn, 'Please update to continue.');
  assert.equal(forced.forceMessageEl, 'Ενημερώστε για να συνεχίσετε.');

  assert.equal(evaluateAppVersionPolicy(androidBuild({ versionCode: 5 }), validPayload).status, 'SOFT');
  assert.equal(evaluateAppVersionPolicy(androidBuild({ versionCode: 8 }), validPayload).status, 'SOFT');
  assert.equal(evaluateAppVersionPolicy(androidBuild({ versionCode: 9 }), validPayload).status, 'OK');
  assert.equal(evaluateAppVersionPolicy(androidBuild({ versionCode: 12 }), validPayload).status, 'OK');
  console.log('✓ Test 8: FORCE / SOFT / OK boundaries');

  // 9. The platform block is selected by build platform; latest is clamped.
  const iosSoft = evaluateAppVersionPolicy(iosBuild({ versionCode: 3 }), validPayload);
  assert.equal(iosSoft.status, 'SOFT');
  assert.equal(iosSoft.platform, 'ios');
  assert.equal(iosSoft.minVersionCode, 3);
  assert.equal(iosSoft.latestVersionCode, 7);

  const clampedPayload = {
    android: { minVersionCode: 8, latestVersionCode: 2, storeUrl: 'https://example.com' },
    ios: { minVersionCode: 1, latestVersionCode: 1, storeUrl: '' },
    message: {},
    forceMessage: {},
  };
  const clampedEval = evaluateAppVersionPolicy(androidBuild({ versionCode: 7 }), clampedPayload);
  assert.equal(clampedEval.status, 'FORCE');
  assert.equal(clampedEval.latestVersionCode, 8, 'evaluation clamps latest to min');
  assert.equal(
    evaluateAppVersionPolicy(androidBuild({ versionCode: 8 }), clampedPayload).status,
    'OK'
  );
  console.log('✓ Test 9: platform selection and latest clamp');

  // 10. Dismissal is keyed to latestVersionCode, so a bump shows the banner again.
  const store = new Map<string, string>();
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
    },
  };
  (globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow;

  assert.equal(isSoftUpdateDismissed(9), false, 'nothing dismissed yet');
  dismissSoftUpdate(9);
  assert.equal(store.get(DISMISSED_UPDATE_STORAGE_KEY), '9');
  assert.equal(isSoftUpdateDismissed(9), true, 'the same latest stays dismissed');
  assert.equal(isSoftUpdateDismissed(10), false, 'a newer latest shows the banner again');
  dismissSoftUpdate(10);
  assert.equal(isSoftUpdateDismissed(10), true);
  assert.equal(isSoftUpdateDismissed(9), false, 'older versions are not dismissed');

  store.set(DISMISSED_UPDATE_STORAGE_KEY, 'not-a-number');
  assert.equal(isSoftUpdateDismissed(10), false, 'corrupt storage is ignored');

  delete (globalThis as unknown as { window?: typeof fakeWindow }).window;
  assert.equal(isSoftUpdateDismissed(10), false, 'no window in SSR');
  dismissSoftUpdate(10);
  console.log('✓ Test 10: dismissal storage re-shows on a latest bump');

  console.log('\n✅ Mobile version policy tests passed.');
}

try {
  run();
} catch (error) {
  console.error('❌ Mobile version policy tests failed:', error);
  process.exit(1);
}
