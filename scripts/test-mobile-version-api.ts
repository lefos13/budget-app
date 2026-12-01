import assert from 'node:assert/strict';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, unknown>;

interface Reply {
  status: number;
  data: Json;
  headers: Headers;
  text: string;
}

async function get(path: string, headers: Record<string, string> = {}): Promise<Reply> {
  const res = await fetch(`${BASE_URL}${path}`, { headers });
  const text = await res.text();
  let data: Json = {};
  try {
    data = text ? (JSON.parse(text) as Json) : {};
  } catch {
    data = {};
  }
  return { status: res.status, data, headers: res.headers, text };
}

function assertPlatformPolicy(value: unknown, platform: string): void {
  assert.equal(typeof value, 'object', `${platform} policy is an object`);
  assert.notEqual(value, null);
  const policy = value as Record<string, unknown>;
  const min = policy.minVersionCode;
  const latest = policy.latestVersionCode;
  assert.equal(typeof min, 'number', `${platform}.minVersionCode is a number`);
  assert.equal(typeof latest, 'number', `${platform}.latestVersionCode is a number`);
  assert.ok(Number.isInteger(min) && (min as number) >= 1, `${platform}.minVersionCode >= 1`);
  assert.ok(
    Number.isInteger(latest) && (latest as number) >= (min as number),
    `${platform}.latestVersionCode >= minVersionCode`
  );
  assert.equal(typeof policy.storeUrl, 'string', `${platform}.storeUrl is a string`);
}

/*
 * HTTP seam for issue #24: the public version policy answers without auth, is never cached
 * and passes through the trusted Capacitor origin CORS headers.
 */
async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/mobile/version`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!probe.ok) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  console.log('1. GET /api/mobile/version answers a valid policy…');
  const plain = await get('/api/mobile/version');
  assert.equal(plain.status, 200, `version route answered ${plain.status}`);
  assert.match(plain.headers.get('cache-control') ?? '', /no-store/i, 'responses are never cached');
  assert.match(plain.headers.get('content-type') ?? '', /application\/json/i, 'JSON content type');
  assertPlatformPolicy(plain.data.android, 'android');
  assertPlatformPolicy(plain.data.ios, 'ios');
  assert.equal(typeof plain.data.message, 'object', 'message object is present');
  assert.equal(typeof plain.data.forceMessage, 'object', 'forceMessage object is present');
  console.log('   ✓ 200, Cache-Control: no-store, valid android/ios schema');

  console.log('2. The Capacitor origin gets CORS headers…');
  const capacitor = await get('/api/mobile/version', { Origin: 'https://localhost' });
  assert.equal(capacitor.status, 200, `expected 200, got ${capacitor.status}`);
  assert.equal(
    capacitor.headers.get('access-control-allow-origin'),
    'https://localhost',
    'trusted origin is echoed'
  );
  assert.match(capacitor.headers.get('cache-control') ?? '', /no-store/i);
  assertPlatformPolicy(capacitor.data.android, 'android');
  console.log('   ✓ access-control-allow-origin: https://localhost with no-store');

  console.log('\n✅ Mobile version HTTP API tests passed.');
}

main().catch((error) => {
  console.error('❌ Mobile version HTTP API test failed:', error);
  process.exit(1);
});
