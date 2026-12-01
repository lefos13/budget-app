import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mapDeepLinkToAppPath } from '../src/lib/native-bridge';
import { buildAssetLinksPayload, parseSha256Fingerprints, ANDROID_APP_LINK_PACKAGE } from '../src/lib/assetlinks';
import {
  isAuthPath,
  isLandingView,
  isMonthScopedPath,
  isNavItemActive,
  isPublicPath,
  normalizePathname,
  safeNextPath,
  NAV_ITEMS,
} from '../src/lib/navigation';

/*
 * Guards the native shell seam (issue #21): App Link mapping, App Links verification payload,
 * trailing-slash route normalisation, and the source invariants that keep Play Store-restricted
 * UI out of the Android shell while leaving the web untouched.
 */

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const HEX_A = 'AB'.repeat(32);
const HEX_B = 'CD'.repeat(32);

function run() {
  console.log('🧪 Starting native shell guard suite...\n');

  // 1. App Links map onto static-export-friendly paths.
  assert.equal(mapDeepLinkToAppPath('https://budget.lnf.gr/invite/ABC123'), '/invite?code=ABC123');
  assert.equal(mapDeepLinkToAppPath('https://budget.lnf.gr/invite/ABC123/'), '/invite?code=ABC123');
  assert.equal(
    mapDeepLinkToAppPath('https://budget.lnf.gr/invite/ABC123?join=1'),
    '/invite?code=ABC123&join=1'
  );
  assert.equal(
    mapDeepLinkToAppPath('https://budget.lnf.gr/invite?code=ABC123&join=1'),
    '/invite?code=ABC123&join=1'
  );
  assert.equal(
    mapDeepLinkToAppPath('https://budget.lnf.gr/invite/ABC%20123'),
    '/invite?code=ABC%20123'
  );
  assert.equal(
    mapDeepLinkToAppPath('https://budget.lnf.gr/reset-password?token=tok_123'),
    '/reset-password?token=tok_123'
  );
  for (const pathname of ['/privacy', '/delete-account', '/payments', '/expenses', '/savings', '/profile', '/wallet']) {
    assert.equal(
      mapDeepLinkToAppPath(`https://budget.lnf.gr${pathname}`),
      pathname,
      `${pathname} maps straight through`
    );
    assert.equal(mapDeepLinkToAppPath(`https://budget.lnf.gr${pathname}/`), pathname, `${pathname}/ loses the slash`);
  }
  assert.equal(mapDeepLinkToAppPath('https://budget.lnf.gr/'), '/');
  assert.equal(mapDeepLinkToAppPath('https://localhost/payments'), '/payments');
  assert.equal(mapDeepLinkToAppPath('http://127.0.0.1:3000/invite/ABC'), '/invite?code=ABC');
  console.log('✓ Test 1: trusted hosts and known routes map to app paths');

  // 2. Unknown hosts, schemes and traversal never reach the router.
  for (const hostile of [
    'https://evil.example/invite/ABC',
    'https://budget.lnf.gr.evil.example/invite/ABC',
    'https://budget.lnf.gr/unknown',
    'https://budget.lnf.gr/login',
    'https://budget.lnf.gr/invite',
    'https://budget.lnf.gr/invite/',
    'https://budget.lnf.gr/invite/..',
    'https://budget.lnf.gr/invite/..%2F..',
    'https://budget.lnf.gr/invite//ABC',
    'https://budget.lnf.gr\\@evil.example/invite/ABC',
    '//budget.lnf.gr/invite/ABC',
    'javascript:alert(1)',
    'not a url',
    '',
  ]) {
    assert.equal(mapDeepLinkToAppPath(hostile), null, `${JSON.stringify(hostile)} is refused`);
  }
  console.log('✓ Test 2: untrusted hosts, bad schemes and traversal are refused');

  // 3. App Links verification payload.
  assert.deepEqual(parseSha256Fingerprints(undefined), []);
  assert.deepEqual(parseSha256Fingerprints(''), []);
  const colonA = HEX_A.match(/.{2}/g)!.join(':');
  assert.deepEqual(parseSha256Fingerprints(HEX_A), [colonA], 'plain hex is grouped');
  assert.deepEqual(parseSha256Fingerprints(HEX_A.toLowerCase()), [colonA], 'lowercase normalises to uppercase');
  assert.deepEqual(parseSha256Fingerprints(`${colonA}, ${HEX_B}`), [colonA, HEX_B.match(/.{2}/g)!.join(':')]);
  assert.deepEqual(parseSha256Fingerprints(`${HEX_A} ${HEX_A}`), [colonA], 'duplicates collapse');
  assert.deepEqual(parseSha256Fingerprints('not-a-fingerprint, ZZZZ'), []);

  const payload = buildAssetLinksPayload([colonA]);
  assert.equal(payload.length, 1);
  assert.deepEqual(payload[0].relation, ['delegate_permission/common.handle_all_urls']);
  assert.deepEqual(payload[0].target, {
    namespace: 'android_app',
    package_name: 'gr.lnf.budget',
    sha256_cert_fingerprints: [colonA],
  });
  assert.equal(ANDROID_APP_LINK_PACKAGE, 'gr.lnf.budget');
  assert.equal(buildAssetLinksPayload([], 'gr.example.other')[0].target.package_name, 'gr.example.other');
  console.log('✓ Test 3: assetlinks fingerprints and payload');

  // 4. Trailing-slash routing from the static export.
  assert.equal(normalizePathname('/payments/'), '/payments');
  assert.equal(normalizePathname('/payments//'), '/payments');
  assert.equal(normalizePathname('/'), '/');
  assert.equal(normalizePathname(''), '');
  assert.equal(normalizePathname(null), null);

  assert.equal(isMonthScopedPath('/payments/'), true);
  assert.equal(isMonthScopedPath('/savings/'), false, 'savings is not month-scoped');
  const payments = NAV_ITEMS.find((item) => item.href === '/payments')!;
  assert.equal(isNavItemActive(payments, '/payments/'), true);
  assert.equal(isNavItemActive(payments, '/payments/overdue/'), true);
  assert.equal(isAuthPath('/login/'), true);
  assert.equal(isAuthPath('/reset-password/'), true);
  assert.equal(isPublicPath('/invite/'), true);
  assert.equal(isPublicPath('/privacy/'), true);
  assert.equal(safeNextPath('/login/'), '/', 'a trailing-slash auth path still cannot be a next target');
  assert.equal(safeNextPath('/payments/?view=overdue'), '/payments/?view=overdue', 'valid paths keep their query');

  const baseView = { pathname: '/', authMode: 'normal' as const, isAuthLoading: false, hasUser: false };
  assert.equal(isLandingView(baseView), true, 'web still shows the landing');
  assert.equal(isLandingView({ ...baseView, isNative: true }), false, 'native never shows the marketing landing');
  console.log('✓ Test 4: trailing-slash routing and native landing suppression');

  // 5. Native-only UI filtering (web stays unchanged).
  for (const file of [
    'src/components/support-strip.tsx',
    'src/components/support/profile-support-card.tsx',
    'src/components/landing/sections/support.tsx',
    'src/components/passkey-setup-prompt.tsx',
    'src/components/profile/profile-passkeys-card.tsx',
    'src/app/(app)/login/page.tsx',
  ]) {
    const source = read(file);
    assert.match(source, /useIsNativeShell/, `${file} asks whether it is native`);
    assert.match(source, /\bisNative\b/, `${file} gates on the native flag`);
    assert.match(source, /return null|!isNative/, `${file} hides native-only-restricted UI`);
  }
  assert.match(read('src/app/(app)/profile/page.tsx'), /!isNative/, 'Profile guards passkeys and support');
  assert.match(
    read('src/components/shell/mobile-top-bar.tsx'),
    /SHOW_DEV_MODE && !isNative/,
    'the dev auth switch is hidden in the native shell'
  );
  console.log('✓ Test 5: support links and browser Passkeys are hidden natively');

  // 5b. Adaptive icon foregrounds stay inside the 66dp circular safe zone.
  for (const file of [
    'android/app/src/main/res/drawable/ic_launcher_foreground.xml',
    'android/app/src/main/res/drawable/ic_launcher_monochrome.xml',
  ]) {
    const icon = read(file);
    assert.match(icon, /android:scaleX="2\.25"/, `${file} scales the 24dp glyph to 54dp`);
    assert.match(icon, /android:scaleY="2\.25"/, `${file} keeps the glyph square`);
    assert.match(icon, /android:translateX="27"/, `${file} centres the 54dp mark horizontally`);
    assert.match(icon, /android:translateY="27"/, `${file} centres the 54dp mark vertically`);
    assert.doesNotMatch(icon, /android:scaleX="2\.75"/, `${file} no longer overflows the 33dp safe radius`);
  }

  // Dev-only login helpers never reach the native shell or a production build.
  const loginSource = read('src/app/(app)/login/page.tsx');
  assert.match(
    loginSource,
    /\{!isNative && process\.env\.NODE_ENV !== 'production' && \([\s\S]*?quickTestAccounts/,
    'quick test accounts are hidden natively and in production'
  );
  console.log('✓ Test 5b: adaptive icons fit the circular safe zone and dev auth helpers stay off native');

  // 6. Android contract: flavors, package, no notification listener in play.
  const buildGradle = read('android/app/build.gradle');
  assert.match(buildGradle, /flavorDimensions\s*[+=]/, 'product flavors define a dimension');
  assert.match(buildGradle, /productFlavors\s*\{/, 'product flavors exist');
  assert.match(buildGradle, /play\s*\{/, 'the play flavor exists');
  assert.match(buildGradle, /full\s*\{/, 'the full flavor exists');
  assert.match(buildGradle, /gr\.lnf\.budget/, 'the application id is gr.lnf.budget');
  assert.match(buildGradle, /APP_FLAVOR/, 'the flavor is exposed to native code');

  const variablesGradle = read('android/variables.gradle');
  assert.match(variablesGradle, /minSdkVersion\s*=\s*24/);
  assert.match(variablesGradle, /compileSdkVersion\s*=\s*36/);
  assert.match(variablesGradle, /targetSdkVersion\s*=\s*36/);

  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.doesNotMatch(manifest, /BIND_NOTIFICATION_LISTENER_SERVICE/, 'no restricted notification permission');
  assert.doesNotMatch(manifest, /NotificationListenerService/, 'no notification listener service');
  assert.match(manifest, /android:host="budget\.lnf\.gr"/, 'App Link host');
  assert.match(manifest, /android:pathPrefix="\/invite"/, 'invite App Link');
  assert.match(manifest, /android:pathPrefix="\/reset-password"/, 'reset App Link');
  assert.match(manifest, /android:autoVerify="true"/, 'App Links auto-verify');

  for (const flavor of ['play', 'full']) {
    const strings = read(`android/app/src/${flavor}/res/values/strings.xml`);
    assert.match(strings, /<resources>/, `${flavor} flavor placeholder exists`);
  }
  console.log('✓ Test 6: Android flavors, SDK levels and App Links contract');

  // 7. Native bridge / controller wiring stays in the app shell.
  const layout = read('src/app/(app)/layout.tsx');
  assert.match(layout, /NativeShellController/, 'the native controller mounts in the app layout');
  assert.match(layout, /viewportFit:\s*'cover'/, 'edge-to-edge viewport');
  const controller = read('src/components/native/native-shell-controller.tsx');
  assert.match(controller, /registerBackButtonHandler/);
  assert.match(controller, /closeTopmostDialog/);
  assert.match(controller, /registerAppUrlOpenHandler/);
  assert.match(read('src/components/ui/dialog.tsx'), /export function closeTopmostDialog/);
  console.log('✓ Test 7: Back button, deep links and edge-to-edge wiring');

  console.log('\n✅ Native shell guards passed.');
}

try {
  run();
} catch (error) {
  console.error('❌ Native shell guards failed:', error);
  process.exit(1);
}
