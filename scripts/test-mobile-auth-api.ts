import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { createSessionToken, verifySessionToken, SESSION_MAX_AGE_SECONDS } from '../src/lib/session-token';
import { hashPassword } from '../src/lib/auth';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const DAY = 24 * 60 * 60 * 1000;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Reply {
  status: number;
  data: Json;
  headers: Headers;
  text: string;
}

async function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown
): Promise<Reply> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: Json = {};
  try {
    data = text ? (JSON.parse(text) as Json) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers, text };
}

function cookieToken(reply: Reply, name = 'aura_session'): string | null {
  const raw = reply.headers.getSetCookie?.() ?? [];
  for (const header of raw) {
    const match = new RegExp(`${name}=([^;]+)`).exec(header);
    if (match) return match[1];
  }
  return null;
}

function setCookieHeader(reply: Reply, name = 'aura_session'): string | null {
  const raw = reply.headers.getSetCookie?.() ?? [];
  return raw.find((header) => header.startsWith(`${name}=`)) ?? null;
}

/** Removes a wallet and everything the register endpoint created with it. */
async function removeWallet(walletId: string): Promise<void> {
  await prisma.activityLog.deleteMany({ where: { walletId } });
  await prisma.expense.deleteMany({ where: { walletId } });
  await prisma.plannedExpense.deleteMany({ where: { walletId } });
  await prisma.invoiceBill.deleteMany({ where: { walletId } });
  await prisma.walletInvite.deleteMany({ where: { walletId } });
  await prisma.walletMember.deleteMany({ where: { walletId } });
  await prisma.category.deleteMany({ where: { walletId } });
  await prisma.savingsTransaction.deleteMany({ where: { walletId } });
  await prisma.savingsBucket.deleteMany({ where: { walletId } });
  await prisma.monthBonus.deleteMany({ where: { walletId } });
  await prisma.wallet.deleteMany({ where: { id: walletId } });
}

/*
 * HTTP seam for issue #18: Bearer/cookie parity, the 90-day sliding session, password-change
 * revocation, CORS origin enforcement, the token opt-in on login/register, and the
 * query-parameter invite route. Needs the dev server (BASE_URL) on the same database.
 */
async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const password = `First-pass-${suffix}`;
  const nextPassword = `Second-pass-${suffix}`;
  const userIds: string[] = [];
  const walletIds: string[] = [];

  try {
    const user = await prisma.user.create({
      data: {
        name: `Mobile Auth ${suffix}`,
        email: `mobile-auth-${suffix}@example.com`,
        passwordHash: hashPassword(password),
      },
    });
    userIds.push(user.id);
    const wallet = await prisma.wallet.create({
      data: {
        name: `Mobile Auth Wallet ${suffix}`,
        members: { create: [{ userId: user.id, role: 'OWNER' }] },
      },
    });
    walletIds.push(wallet.id);

    // 1. Web login is unchanged: cookie only, no token in the body.
    console.log('1. Web login keeps its cookie-only response…');
    const webLogin = await call('POST', '/api/auth/login', {}, { email: user.email, password });
    assert.equal(webLogin.status, 200, `web login answered ${webLogin.status}`);
    assert.equal(webLogin.data.token, undefined, 'a web client does not receive the raw token');
    assert.ok(webLogin.data.user?.id === user.id);
    const webCookie = cookieToken(webLogin);
    assert.ok(webCookie, 'login still sets aura_session');
    const webCookieHeader = setCookieHeader(webLogin)!;
    assert.match(webCookieHeader, /HttpOnly/i, 'the cookie stays HTTP-only');
    assert.match(webCookieHeader, /Max-Age=7776000/i, 'the cookie lives 90 days');
    console.log('   ✓ cookie set, HTTP-only, Max-Age=7776000, no token in body');

    // 2. Native login options: header or body flag return the signed token.
    console.log('2. Native clients opt in to the raw token…');
    const headerLogin = await call(
      'POST',
      '/api/auth/login',
      { 'x-client-platform': 'mobile' },
      { email: user.email, password }
    );
    assert.equal(headerLogin.status, 200);
    assert.equal(typeof headerLogin.data.token, 'string', 'x-client-platform: mobile returns a token');
    assert.equal(headerLogin.headers.get('x-session-token'), headerLogin.data.token, 'header and body agree');

    const bodyLogin = await call(
      'POST',
      '/api/auth/login',
      {},
      { email: user.email, password, includeToken: true }
    );
    assert.equal(bodyLogin.status, 200);
    assert.equal(typeof bodyLogin.data.token, 'string', 'includeToken: true returns a token');

    const bearer = bodyLogin.data.token as string;
    const decoded = verifySessionToken(bearer);
    assert.ok(decoded, 'the returned token verifies');
    assert.equal(decoded.userId, user.id);
    assert.equal(decoded.maxAgeSeconds, SESSION_MAX_AGE_SECONDS, 'the token carries the 90-day lifetime');
    console.log('   ✓ x-client-platform: mobile and includeToken: true both return a valid token');

    // 3. Bearer is accepted exactly like the cookie on authenticated routes.
    console.log('3. Bearer auth matches cookie auth…');
    const meCookie = await call('GET', '/api/auth/me', { Cookie: `aura_session=${webCookie}` });
    const meBearer = await call('GET', '/api/auth/me', { Authorization: `Bearer ${bearer}` });
    assert.equal(meCookie.status, 200);
    assert.equal(meBearer.status, 200);
    assert.deepEqual(meBearer.data.user, meCookie.data.user, 'same user, same shape');

    const walletCookie = await call('GET', `/api/wallets/${wallet.id}`, {
      Cookie: `aura_session=${webCookie}`,
      'x-auth-mode': 'normal',
    });
    const walletBearer = await call('GET', `/api/wallets/${wallet.id}`, {
      Authorization: `Bearer ${bearer}`,
      'x-auth-mode': 'normal',
    });
    assert.equal(walletCookie.status, 200, `cookie wallet read answered ${walletCookie.status}`);
    assert.equal(walletBearer.status, 200, `bearer wallet read answered ${walletBearer.status}`);
    assert.equal(walletBearer.data.wallet.id, wallet.id);

    const anonymous = await call('GET', `/api/wallets/${wallet.id}`, { 'x-auth-mode': 'normal' });
    assert.equal(anonymous.status, 401, 'without a credential the route still refuses');
    console.log('   ✓ /api/auth/me and a wallet read answer identically for cookie and Bearer');

    // 4. Sliding renewal: a valid day-old token is reissued without losing `iat`.
    console.log('4. A day of activity slides the session…');
    const issuedAt = Date.now() - 2 * DAY;
    const oldToken = createSessionToken({
      userId: user.id,
      email: user.email,
      iat: issuedAt,
      renewedAt: issuedAt,
    });
    const renewed = await call('GET', '/api/auth/me', { Authorization: `Bearer ${oldToken}` });
    assert.equal(renewed.status, 200, 'the day-old token still authenticates');
    const refreshed = renewed.headers.get('x-session-token');
    assert.ok(refreshed, 'a refreshed Bearer token is handed back in x-session-token');
    assert.notEqual(refreshed, oldToken);
    const refreshedPayload = verifySessionToken(refreshed!)!;
    assert.equal(refreshedPayload.userId, user.id);
    assert.equal(refreshedPayload.iat, issuedAt, 'renewal keeps the original issue time');
    assert.ok(refreshedPayload.renewedAt > issuedAt, 'renewal moves the expiry window');

    const cookieRenewed = await call('GET', '/api/auth/me', { Cookie: `aura_session=${oldToken}` });
    assert.equal(cookieRenewed.status, 200);
    const renewedCookie = cookieToken(cookieRenewed);
    assert.ok(renewedCookie, 'a refreshed cookie is set');
    assert.notEqual(renewedCookie, oldToken);
    assert.match(setCookieHeader(cookieRenewed)!, /Max-Age=7776000/i, 'the renewed cookie also lives 90 days');
    assert.equal(verifySessionToken(renewedCookie!)!.iat, issuedAt, 'the refreshed cookie keeps iat too');
    console.log('   ✓ x-session-token + Set-Cookie slide the 90-day window while iat is preserved');

    // 5. A token idle for more than 90 days is dead.
    console.log('5. Sessions end after 90 days without activity…');
    const expired = createSessionToken({
      userId: user.id,
      iat: Date.now() - 91 * DAY,
      renewedAt: Date.now() - 91 * DAY,
    });
    assert.equal(
      (await call('GET', '/api/auth/me', { Authorization: `Bearer ${expired}` })).status,
      401,
      'an idle token is refused'
    );
    console.log('   ✓ a 91-day-old token answers 401');

    // 6. Changing the password revokes every older cookie and Bearer token.
    console.log('6. A password change revokes every older session…');
    const changed = await call(
      'PATCH',
      '/api/auth/me',
      { Authorization: `Bearer ${bearer}` },
      { currentPassword: password, newPassword: nextPassword, includeToken: true }
    );
    assert.equal(changed.status, 200, `password change answered ${changed.status}`);
    const rotated = changed.data.token as string;
    assert.equal(typeof rotated, 'string', 'the caller receives a fresh token');
    assert.equal(changed.headers.get('x-session-token'), rotated, 'and the same token in the header');
    assert.equal(
      (await call('GET', '/api/auth/me', { Authorization: `Bearer ${bearer}` })).status,
      401,
      'the pre-change Bearer token is revoked'
    );
    assert.equal(
      (await call('GET', '/api/auth/me', { Cookie: `aura_session=${webCookie}` })).status,
      401,
      'the pre-change cookie is revoked'
    );
    assert.equal(
      (await call('GET', '/api/auth/me', { Authorization: `Bearer ${oldToken}` })).status,
      401,
      'a renewed pre-change token is revoked too'
    );
    assert.equal(
      (await call('GET', '/api/auth/me', { Authorization: `Bearer ${rotated}` })).status,
      200,
      'the freshly issued token works'
    );

    // Registering also honours the native opt-in.
    const registered = await call(
      'POST',
      '/api/auth/register',
      { 'x-client-platform': 'mobile' },
      {
        name: `Mobile Register ${suffix}`,
        email: `mobile-register-${suffix}@example.com`,
        password,
      }
    );
    assert.equal(registered.status, 201, `register answered ${registered.status}`);
    assert.equal(typeof registered.data.token, 'string', 'register returns a token when asked');
    const registeredUserId = registered.data.user.id as string;
    const registeredWalletId = registered.data.wallet.id as string;
    await removeWallet(registeredWalletId);
    await prisma.user.delete({ where: { id: registeredUserId } });
    console.log('   ✓ pre-change tokens (cookie, Bearer, renewed) answer 401; register honours the opt-in');

    // 7. CORS: Capacitor origins and the API preflight only.
    console.log('7. CORS allows only trusted Capacitor origins…');
    const preflight = await call('OPTIONS', '/api/auth/login', {
      Origin: 'https://localhost',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type, authorization',
    });
    assert.ok([200, 204].includes(preflight.status), `preflight answered ${preflight.status}`);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://localhost');
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /authorization/i);

    const iosPreflight = await call('OPTIONS', '/api/wallets', {
      Origin: 'capacitor://localhost',
      'Access-Control-Request-Method': 'GET',
    });
    assert.ok([200, 204].includes(iosPreflight.status));
    assert.equal(iosPreflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');

    const evilPreflight = await call('OPTIONS', '/api/wallets', {
      Origin: 'https://evil.example',
      'Access-Control-Request-Method': 'GET',
    });
    assert.equal(evilPreflight.status, 403, 'an untrusted preflight is refused');

    const evilCall = await call('GET', '/api/wallets', { Origin: 'https://evil.example' });
    assert.equal(evilCall.status, 403, 'an untrusted origin never reaches a route');

    const trustedCall = await call('GET', '/api/auth/me', { Origin: 'https://localhost' });
    assert.equal(trustedCall.headers.get('access-control-allow-origin'), 'https://localhost', 'trusted origin echoed');
    assert.equal(trustedCall.headers.get('access-control-expose-headers'), 'X-Session-Token');
    console.log('   ✓ capacitor origins allowed, evil origin 403, refreshed token exposed');

    // 8. Invite query routing exists and keeps the API contract.
    console.log('8. /invite?code=… serves the invite screen…');
    const invitePage = await call('GET', '/invite?code=DOES-NOT-EXIST');
    assert.equal(invitePage.status, 200, `invite query route answered ${invitePage.status}`);
    assert.match(invitePage.headers.get('content-type') ?? '', /text\/html/);
    const dynamicPage = await call('GET', '/invite/DOES-NOT-EXIST');
    assert.equal(dynamicPage.status, 200, 'the dynamic route still answers too');
    const unknownInvite = await call('GET', '/api/invite/DOES-NOT-EXIST');
    assert.equal(unknownInvite.status, 404, 'the invite API still reports unknown codes');
    console.log('   ✓ /invite?code=… and /invite/<code> both serve the page');

    // 9. Android App Links verification endpoint.
    console.log('9. /.well-known/assetlinks.json serves the Digital Asset Links payload…');
    const assetLinks = await call('GET', '/.well-known/assetlinks.json');
    assert.equal(assetLinks.status, 200, `assetlinks answered ${assetLinks.status}`);
    assert.match(assetLinks.headers.get('content-type') ?? '', /application\/json/);
    assert.ok(Array.isArray(assetLinks.data), 'assetlinks is a JSON array');
    assert.equal(assetLinks.data[0]?.target?.namespace, 'android_app');
    assert.equal(assetLinks.data[0]?.target?.package_name, 'gr.lnf.budget');
    assert.ok(
      Array.isArray(assetLinks.data[0]?.target?.sha256_cert_fingerprints),
      'the target carries a fingerprint list'
    );
    assert.deepEqual(assetLinks.data[0]?.relation, ['delegate_permission/common.handle_all_urls']);
    console.log('   ✓ 200 application/json with the gr.lnf.budget target');

    console.log('\n✅ Mobile auth HTTP API tests passed.');
  } finally {
    for (const walletId of walletIds) {
      await removeWallet(walletId);
    }
    if (userIds.length > 0) {
      await prisma.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error('❌ Mobile auth API test failed:', error);
  await prisma.$disconnect();
  process.exit(1);
});
