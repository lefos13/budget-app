import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  createSessionToken,
  verifySessionToken,
  extractBearerToken,
  shouldRenewSessionToken,
  renewSessionToken,
  isSessionRevokedByPasswordChange,
  sessionCookieOptions,
  isMobileClientRequest,
  isSessionIssuingPath,
} from '../src/lib/session-token';
import { CAPACITOR_ORIGINS, isTrustedOrigin, corsResponseHeaders } from '../src/lib/cors';
import { resolveApiUrl } from '../src/lib/api-client';
import { safeNextPath, authHref, isPublicPath } from '../src/lib/navigation';

/*
 * Pure seam for mobile auth (issue #18): the 90-day sliding session token, the Bearer
 * extraction and password-change rule, the CORS trust list, the centralized client URL
 * builder, and the source guard that keeps every browser call on that client.
 */

const ROOT = path.resolve(__dirname, '..');
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

function run() {
  console.log('🧪 Starting mobile auth pure seam...\n');

  // 1. Token lifetime is 90 days, measured from the last renewal.
  assert.equal(SESSION_MAX_AGE_SECONDS, 90 * 24 * 60 * 60);
  assert.equal(SESSION_RENEW_AFTER_SECONDS, 24 * 60 * 60);
  assert.equal(sessionCookieOptions().maxAge, SESSION_MAX_AGE_SECONDS, 'session cookie lasts 90 days');

  const fresh = createSessionToken({ userId: 'user-1', email: 'a@example.com' });
  const decoded = verifySessionToken(fresh);
  assert.ok(decoded, 'a fresh token verifies');
  assert.equal(decoded.userId, 'user-1');
  assert.equal(decoded.email, 'a@example.com');
  assert.equal(decoded.maxAgeSeconds, SESSION_MAX_AGE_SECONDS, 'the lifetime travels inside the token');

  const soon = createSessionToken({
    userId: 'user-1',
    iat: NOW - 89 * DAY,
    renewedAt: NOW - 89 * DAY,
  });
  assert.ok(verifySessionToken(soon, NOW), '89 days of inactivity is still a session');

  const stale = createSessionToken({
    userId: 'user-1',
    iat: NOW - 91 * DAY,
    renewedAt: NOW - 91 * DAY,
  });
  assert.equal(verifySessionToken(stale, NOW), null, '91 days of inactivity ends the session');

  const legacy = createSessionToken({ userId: 'user-1', iat: NOW - 20 * DAY });
  assert.ok(verifySessionToken(legacy, NOW), 'a token without explicit renewal time is valid');

  assert.equal(verifySessionToken(fresh.slice(0, -4) + 'abcd', NOW), null, 'a tampered token is refused');
  console.log('✓ Test 1: 90-day session lifetime, tamper refusal');

  // 2. Sliding renewal: after a day of activity the token is reissued, but `iat` is kept
  //    so a password change still revokes it.
  assert.equal(shouldRenewSessionToken(verifySessionToken(fresh, NOW)!, NOW), false, 'a new token is not renewed again');
  const dayOld = createSessionToken({ userId: 'user-1', email: 'a@example.com', iat: NOW - DAY, renewedAt: NOW - DAY });
  const dayOldPayload = verifySessionToken(dayOld, NOW)!;
  assert.equal(shouldRenewSessionToken(dayOldPayload, NOW), true, 'a day-old token slides');

  const renewedToken = renewSessionToken(dayOldPayload, NOW);
  const renewed = verifySessionToken(renewedToken, NOW)!;
  assert.equal(renewed.userId, 'user-1');
  assert.equal(renewed.iat, dayOldPayload.iat, 'renewal keeps the original issue time');
  assert.equal(renewed.renewedAt, NOW, 'renewal moves the expiry window forward');
  assert.ok(verifySessionToken(renewedToken, NOW + 89 * DAY), 'the renewed session also lasts 90 days from renewal');
  assert.equal(verifySessionToken(renewedToken, NOW + 91 * DAY), null, '…and expires 90 days after renewal');
  console.log('✓ Test 2: sliding renewal keeps iat and moves the expiry window');

  // 3. Password change revokes every token issued before it, renewed or not.
  const before = Date.now() - 5 * DAY;
  const payload = verifySessionToken(createSessionToken({ userId: 'u', iat: before, renewedAt: NOW }), NOW)!;
  assert.equal(isSessionRevokedByPasswordChange(payload, new Date(NOW + DAY)), true, 'older session is revoked');
  assert.equal(isSessionRevokedByPasswordChange(payload, new Date(before - DAY)), false, 'session after the change survives');
  assert.equal(isSessionRevokedByPasswordChange(payload, null), false, 'no password change, no revocation');
  console.log('✓ Test 3: iat < passwordChangedAt revokes, renewal cannot bypass it');

  // 4. Bearer header parsing is strict and case-insensitive on the scheme.
  assert.equal(extractBearerToken('Bearer abc.def'), 'abc.def');
  assert.equal(extractBearerToken('bearer   abc.def  '), 'abc.def');
  assert.equal(extractBearerToken('Basic abc.def'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken(null), null);
  console.log('✓ Test 4: Authorization: Bearer parsing');

  // 5. Login/register only hand the raw token to a native client that asks for it.
  const headers = (value?: string) => ({ get: (name: string) => (name === 'x-client-platform' && value ? value : null) });
  assert.equal(isMobileClientRequest(headers(), false), false);
  assert.equal(isMobileClientRequest(headers('web'), false), false);
  assert.equal(isMobileClientRequest(headers('mobile'), false), true);
  assert.equal(isMobileClientRequest(headers(), true), true, 'includeToken: true is enough');
  assert.equal(isSessionIssuingPath('/api/auth/login'), true);
  assert.equal(isSessionIssuingPath('/api/auth/wallets'), false);
  console.log('✓ Test 5: token is returned only when a native client asks');

  // 6. CORS: only the Capacitor shells (and local dev) may call the API cross-origin.
  assert.deepEqual([...CAPACITOR_ORIGINS], ['https://localhost', 'capacitor://localhost']);
  for (const origin of CAPACITOR_ORIGINS) {
    assert.equal(isTrustedOrigin(origin, { nodeEnv: 'production' }), true, `${origin} is trusted in production`);
  }
  assert.equal(isTrustedOrigin('https://evil.example', { nodeEnv: 'production' }), false, 'unknown origin rejected');
  assert.equal(isTrustedOrigin('http://localhost:3000', { nodeEnv: 'production' }), false, 'dev origin refused in production');
  assert.equal(isTrustedOrigin('http://localhost:3000', { nodeEnv: 'development' }), true, 'dev origin allowed locally');
  assert.equal(isTrustedOrigin('http://127.0.0.1:3118', { nodeEnv: 'development' }), true, '127.0.0.1 allowed locally');
  assert.equal(isTrustedOrigin(null, { nodeEnv: 'production' }), true, 'same-origin requests carry no Origin');
  assert.equal(
    isTrustedOrigin('https://budget.lnf.gr', { nodeEnv: 'production', publicBaseUrl: 'https://budget.lnf.gr' }),
    true,
    'the deployed web origin is trusted'
  );
  assert.equal(
    isTrustedOrigin('https://app.example', { nodeEnv: 'production', extraOrigins: 'https://app.example' }),
    true,
    'extra origins can be configured'
  );

  const corsHeaders = corsResponseHeaders('https://localhost', { nodeEnv: 'production' });
  assert.equal(corsHeaders['Access-Control-Allow-Origin'], 'https://localhost');
  assert.equal(corsHeaders['Access-Control-Allow-Credentials'], 'true');
  assert.match(corsHeaders['Access-Control-Allow-Headers']!, /authorization/i);
  assert.match(corsHeaders['Access-Control-Expose-Headers']!, /x-session-token/i);
  console.log('✓ Test 6: CORS trust list and headers');

  // 7. The client builds every API URL from one place, and knows where the token lives.
  assert.equal(resolveApiUrl('/api/auth/me', ''), '/api/auth/me', 'web keeps same-origin paths');
  assert.equal(
    resolveApiUrl('/api/auth/me', 'https://budget.lnf.gr/'),
    'https://budget.lnf.gr/api/auth/me',
    'mobile prepends the API origin'
  );
  assert.equal(
    resolveApiUrl('https://budget.lnf.gr/api/auth/me', 'https://other.example'),
    'https://budget.lnf.gr/api/auth/me',
    'absolute URLs are left alone'
  );
  console.log('✓ Test 7: centralized API URL builder');

  // 8. Invite query routing keeps the post-auth redirect rules.
  assert.equal(isPublicPath('/invite'), true);
  assert.equal(safeNextPath('/invite?code=ABC&join=1'), '/invite?code=ABC&join=1');
  assert.equal(authHref('login', '/invite?code=ABC&join=1'), '/login?next=%2Finvite%3Fcode%3DABC%26join%3D1');
  assert.equal(authHref('register', '/invite/X/../..', { email: 'a@b.gr' }), '/register?next=%2Finvite%2FX%2F..%2F..&email=a%40b.gr');
  console.log('✓ Test 8: /invite?code= routing stays inside safeNextPath');

  // 9. Source guard: no browser code calls `fetch` directly any more.
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      const rel = path.relative(ROOT, full);
      if (rel === path.join('src', 'lib', 'api-client.ts')) continue;
      const source = fs.readFileSync(full, 'utf8');
      if (/\bfetch\s*\(/.test(source)) offenders.push(rel);
    }
  };
  walk(path.join(ROOT, 'src'));
  assert.deepEqual(offenders, [], 'every client API call goes through apiFetch()');
  console.log('✓ Test 9: every src/ fetch call goes through the centralized client');

  console.log('\n✅ Mobile auth pure seam passed.');
}

try {
  run();
} catch (error) {
  console.error('❌ Mobile auth pure seam failed:', error);
  process.exit(1);
}
