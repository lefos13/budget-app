import assert from 'node:assert/strict';
import {
  isAuthPath,
  isPublicPath,
  isLandingView,
  isSplashView,
  isPublicChromeView,
  safeNextPath,
  authHref,
  shouldRedirectAuthedAwayFrom,
  isMonthScopedPath,
  NAV_ITEMS,
  MOBILE_BAR_SLOTS,
  APP_ROUTE_HREFS,
  isNavItemActive,
} from '../src/lib/navigation';
import { LEGACY_PAYMENT_VIEWS, paymentsViewFromQuery } from '../src/lib/upcoming-payments';

type Mode = 'mock' | 'normal';
const view = (pathname: string, authMode: Mode, isAuthLoading: boolean, hasUser: boolean) => {
  if (isLandingView({ pathname, authMode, isAuthLoading, hasUser })) return 'landing';
  if (isSplashView({ pathname, authMode, isAuthLoading })) return 'splash';
  if (isPublicChromeView({ pathname, authMode, isAuthLoading, hasUser })) return 'public-chrome';
  return 'app';
};

function run() {
  console.log('🧪 Starting navigation gating test suite...\n');

  assert.equal(isAuthPath('/login'), true);
  assert.equal(isAuthPath('/register'), true);
  assert.equal(isAuthPath('/forgot-password'), true);
  assert.equal(isAuthPath('/reset-password'), true);
  assert.equal(isAuthPath('/'), false);
  assert.equal(isAuthPath('/invite/x'), false);
  assert.equal(isPublicPath('/invite/x'), true);
  assert.equal(isPublicPath('/login'), true);
  assert.equal(isPublicPath('/register'), true);
  assert.equal(isPublicPath('/forgot-password'), true);
  assert.equal(isPublicPath('/reset-password'), true);
  assert.equal(isPublicPath('/expenses'), false);
  assert.equal(isPublicPath('/invitefoo'), false);
  assert.equal(isPublicPath(null), false);
  /* Play Store compliance: the policy and the web deletion entry are readable without an account. */
  assert.equal(isPublicPath('/privacy'), true);
  assert.equal(isPublicPath('/delete-account'), true);
  assert.equal(isAuthPath('/privacy'), false);
  assert.equal(isAuthPath('/delete-account'), false);
  assert.equal(shouldRedirectAuthedAwayFrom('/privacy'), false);
  assert.equal(shouldRedirectAuthedAwayFrom('/delete-account'), false);
  console.log('✓ Test 1: isAuthPath / isPublicPath');

  assert.equal(shouldRedirectAuthedAwayFrom('/login'), true);
  assert.equal(shouldRedirectAuthedAwayFrom('/register'), true);
  assert.equal(shouldRedirectAuthedAwayFrom('/forgot-password'), true);
  assert.equal(shouldRedirectAuthedAwayFrom('/reset-password'), false);
  assert.equal(shouldRedirectAuthedAwayFrom('/'), false);
  assert.equal(shouldRedirectAuthedAwayFrom('/expenses'), false);
  assert.equal(shouldRedirectAuthedAwayFrom('/invite/x'), false);
  assert.equal(shouldRedirectAuthedAwayFrom(null), false);
  assert.equal(shouldRedirectAuthedAwayFrom(undefined), false);
  console.log('✓ Test 1b: shouldRedirectAuthedAwayFrom');

  // normal mode, `/`
  assert.equal(view('/', 'normal', false, false), 'landing');
  assert.equal(view('/', 'normal', false, true), 'app');
  assert.equal(view('/', 'normal', true, false), 'splash');
  assert.equal(view('/', 'normal', true, true), 'splash');
  console.log('✓ Test 2: normal mode "/" -> landing / app / splash');

  // mock mode never shows landing or splash
  for (const loading of [true, false]) {
    for (const user of [true, false]) {
      assert.equal(view('/', 'mock', loading, user), 'app');
    }
  }
  console.log('✓ Test 3: mock mode "/" is always the app');

  // private and auth paths never landing/splash/public-chrome
  for (const path of ['/expenses', '/login', '/forgot-password', '/reset-password']) {
    for (const loading of [true, false]) {
      for (const user of [true, false]) {
        assert.equal(view(path, 'normal', loading, user), 'app', `${path} ${loading} ${user}`);
      }
    }
  }
  console.log('✓ Test 4: private/auth non-root paths always use standard app chrome');

  // isSplashView for public non-auth paths
  assert.equal(isSplashView({ pathname: '/invite/x', authMode: 'normal', isAuthLoading: true }), true);
  assert.equal(isSplashView({ pathname: '/invite/x', authMode: 'mock', isAuthLoading: true }), false);
  assert.equal(isSplashView({ pathname: '/invite/x', authMode: 'normal', isAuthLoading: false }), false);
  console.log('✓ Test 5: isSplashView covers public non-auth paths while loading in normal mode');

  // isPublicChromeView matrix
  assert.equal(isPublicChromeView({ pathname: '/invite/x', authMode: 'normal', isAuthLoading: false, hasUser: false }), true);
  assert.equal(isPublicChromeView({ pathname: '/invite/x', authMode: 'normal', isAuthLoading: false, hasUser: true }), false);
  assert.equal(isPublicChromeView({ pathname: '/invite/x', authMode: 'normal', isAuthLoading: true, hasUser: false }), false);
  assert.equal(isPublicChromeView({ pathname: '/invite/x', authMode: 'mock', isAuthLoading: false, hasUser: false }), false);
  assert.equal(isPublicChromeView({ pathname: '/login', authMode: 'normal', isAuthLoading: false, hasUser: false }), false);
  assert.equal(isPublicChromeView({ pathname: '/forgot-password', authMode: 'normal', isAuthLoading: false, hasUser: false }), false);
  assert.equal(isPublicChromeView({ pathname: '/reset-password', authMode: 'normal', isAuthLoading: false, hasUser: false }), false);
  assert.equal(isPublicChromeView({ pathname: '/expenses', authMode: 'normal', isAuthLoading: false, hasUser: false }), false);
  assert.equal(isPublicChromeView({ pathname: '/', authMode: 'normal', isAuthLoading: false, hasUser: false }), false);

  // The policy and the web deletion entry use the minimal public chrome when signed out.
  assert.equal(view('/privacy', 'normal', false, false), 'public-chrome');
  assert.equal(view('/privacy', 'normal', false, true), 'app');
  assert.equal(view('/delete-account', 'normal', true, false), 'splash');
  assert.equal(view('/delete-account', 'normal', false, false), 'public-chrome');
  assert.equal(view('/delete-account', 'normal', false, true), 'app');

  // full view resolution for /invite/x
  assert.equal(view('/invite/x', 'normal', true, false), 'splash');
  assert.equal(view('/invite/x', 'normal', true, true), 'splash');
  assert.equal(view('/invite/x', 'normal', false, false), 'public-chrome');
  assert.equal(view('/invite/x', 'normal', false, true), 'app');
  assert.equal(view('/invite/x', 'mock', true, false), 'app');
  assert.equal(view('/invite/x', 'mock', false, false), 'app');
  console.log('✓ Test 6: isPublicChromeView and view resolution on public non-auth paths');

  for (const bad of [
    '//evil.com',
    '/\\evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    '%2F%2Fevil.com',
    '/%2F%2Fevil.com',
    '/%5Cevil.com',
    '/login',
    '/register?next=/x',
    '/forgot-password',
    '/reset-password?token=x',
    ' /x',
    '',
    null,
    undefined,
  ]) {
    assert.equal(safeNextPath(bad), '/', String(bad));
  }
  for (const good of ['/invite/JOIN-8899?join=1', '/expenses', '/']) {
    assert.equal(safeNextPath(good), good);
  }
  console.log('✓ Test 7: safeNextPath only allows same-origin relative paths');

  const href = new URL(authHref('register', '/invite/X?join=1', { email: 'a@b.c' }), 'http://x');
  assert.equal(href.pathname, '/register');
  assert.equal(href.searchParams.get('next'), '/invite/X?join=1');
  assert.equal(href.searchParams.get('email'), 'a@b.c');
  assert.equal(authHref('login'), '/login');
  assert.equal(authHref('login', 'https://evil.com'), '/login');
  assert.equal(authHref('forgot-password', '/expenses'), '/forgot-password?next=%2Fexpenses');
  console.log('✓ Test 8: authHref keeps a safe next and the email');

  // Five destinations, nothing else: Alerts/Recurring/Calendar are folded into Payments.
  assert.deepEqual(
    NAV_ITEMS.map((i) => [i.href, i.labelKey]),
    [
      ['/', 'month'],
      ['/expenses', 'expenses'],
      ['/payments', 'payments'],
      ['/savings', 'goals'],
      ['/wallet', 'settings'],
    ]
  );
  for (const gone of ['/alerts', '/recurring', '/calendar']) {
    assert.equal(NAV_ITEMS.some((i) => i.href === gone), false, `${gone} is not a destination`);
  }
  console.log('✓ Test 9: the registry lists exactly the five destinations');

  // The month bar shows on Month, Expenses and Payments only.
  assert.deepEqual(NAV_ITEMS.filter((i) => i.monthScoped).map((i) => i.href), ['/', '/expenses', '/payments']);
  for (const p of ['/', '/expenses', '/payments']) assert.equal(isMonthScopedPath(p), true, p);
  for (const p of ['/savings', '/wallet', '/profile', '/alerts', '/recurring', '/calendar', '/payments/x', '']) {
    assert.equal(isMonthScopedPath(p), false, p);
  }
  console.log('✓ Test 9b: month-scoped routes are Month, Expenses, Payments');

  // Phone bottom bar: Μήνας · Έξοδα · + · Πληρωμές · Στόχοι; Settings lives in the top bar.
  assert.deepEqual(
    MOBILE_BAR_SLOTS.map((s) => (s === 'add' ? '+' : s.href)),
    ['/', '/expenses', '+', '/payments', '/savings']
  );
  assert.equal(NAV_ITEMS.find((i) => i.href === '/wallet')!.mobileBar, false);
  console.log('✓ Test 9c: bottom bar slots with + in the middle');

  const month = NAV_ITEMS[0];
  const payments = NAV_ITEMS.find((i) => i.href === '/payments')!;
  assert.equal(isNavItemActive(month, '/'), true);
  assert.equal(isNavItemActive(month, '/expenses'), false);
  assert.equal(isNavItemActive(payments, '/payments'), true);
  assert.equal(isNavItemActive(payments, '/payments/abc'), true);
  assert.equal(isNavItemActive(payments, '/paymentsx'), false);
  assert.equal(isNavItemActive(payments, null), false);
  console.log('✓ Test 9d: active destination matching');

  assert.deepEqual(APP_ROUTE_HREFS, ['/', '/expenses', '/payments', '/savings', '/wallet']);
  console.log('✓ Test 9e: app routes (robots) are the five destinations');

  assert.deepEqual(LEGACY_PAYMENT_VIEWS, { '/alerts': 'overdue', '/recurring': 'repeating' });
  assert.equal(paymentsViewFromQuery('overdue'), 'overdue');
  assert.equal(paymentsViewFromQuery('repeating'), 'repeating');
  assert.equal(paymentsViewFromQuery('month'), 'month');
  assert.equal(paymentsViewFromQuery(null), 'month');
  assert.equal(paymentsViewFromQuery('bogus'), 'month');
  console.log('✓ Test 10: legacy URLs map to the matching filter and unknown views fall back to the month');

  console.log('\n🎉 All navigation tests passed!');
}

run();
