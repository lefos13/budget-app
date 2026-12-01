import crypto from 'crypto';
import {
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  MOBILE_CLIENT_HEADER,
  MOBILE_CLIENT_VALUE,
} from './auth-constants';

/**
 * Session token primitives.
 *
 * Pure (no Next.js request APIs, no database) so the Proxy, the route handlers and the
 * test scripts can all share one implementation. `auth.ts` re-exports everything here.
 *
 * A session lasts 90 days of *activity*: the token stores when it was first issued (`iat`)
 * and when it was last renewed (`renewedAt`). Renewing moves `renewedAt` forward but keeps
 * `iat`, so a password change (`iat < passwordChangedAt`) still revokes the session.
 */

export {
  SESSION_COOKIE_NAME,
  AUTH_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  MOBILE_CLIENT_HEADER,
  MOBILE_CLIENT_VALUE,
  REFRESHED_TOKEN_HEADER,
  sessionCookieOptions,
} from './auth-constants';

const DEV_SESSION_SECRET = 'aura-budget-secret-key-2026';

/**
 * Resolved on first use, not at import, so `next build` can load this module without secrets.
 * Production refuses the public dev default: anyone could forge session tokens with it.
 */
function getSessionSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.SESSION_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET must be set in production');
  }
  return DEV_SESSION_SECRET;
}

export interface SessionTokenInput {
  userId: string;
  email?: string;
  iat?: number;
  renewedAt?: number;
  maxAgeSeconds?: number;
}

export interface SessionPayload {
  userId: string;
  email?: string;
  /** When the session was first issued. Password changes revoke on this value. */
  iat: number;
  /** When the session was last renewed. Expiry is measured from here. */
  renewedAt: number;
  /** The lifetime carried by the token (90 days for tokens this app issues). */
  maxAgeSeconds: number;
}

/**
 * Creates an HMAC-signed session token for a given user ID or payload.
 * `maxAgeSeconds` is stored inside the token so verification never guesses the policy.
 */
export function createSessionToken(
  userOrId: string | SessionTokenInput,
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS
): string {
  const userId = typeof userOrId === 'string' ? userOrId : userOrId.userId;
  const email = typeof userOrId === 'object' ? userOrId.email : undefined;
  const iat = typeof userOrId === 'object' && typeof userOrId.iat === 'number' ? userOrId.iat : Date.now();
  const renewedAt =
    typeof userOrId === 'object' && typeof userOrId.renewedAt === 'number' ? userOrId.renewedAt : iat;
  const lifetime =
    typeof userOrId === 'object' && typeof userOrId.maxAgeSeconds === 'number'
      ? userOrId.maxAgeSeconds
      : maxAgeSeconds;

  const payload = JSON.stringify({ userId, email, iat, renewedAt, maxAgeSeconds: lifetime });
  const payloadBase64 = Buffer.from(payload).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadBase64)
    .digest('base64url');
  return `${payloadBase64}.${signature}`;
}

/**
 * Validates a session token's signature and lifetime, and returns its payload.
 * Returns null for tampered, malformed or expired tokens.
 */
export function verifySessionToken(token: string, now: number = Date.now()): SessionPayload | null {
  try {
    const [payloadBase64, signature] = token.split('.');
    if (!payloadBase64 || !signature) return null;

    const expectedSignature = crypto
      .createHmac('sha256', getSessionSecret())
      .update(payloadBase64)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSignature);

    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadBase64, 'base64url').toString('utf8'));
    if (!payload.userId || typeof payload.iat !== 'number') return null;

    const maxAgeSeconds =
      typeof payload.maxAgeSeconds === 'number' ? payload.maxAgeSeconds : SESSION_MAX_AGE_SECONDS;
    const renewedAt = typeof payload.renewedAt === 'number' ? payload.renewedAt : payload.iat;

    if (now >= renewedAt + maxAgeSeconds * 1000) return null;

    return {
      userId: payload.userId,
      email: payload.email,
      iat: payload.iat,
      renewedAt,
      maxAgeSeconds,
    };
  } catch {
    return null;
  }
}

/** `Authorization: Bearer <token>` → token, or null for any other/malformed scheme. */
export function extractBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
  return match ? match[1] : null;
}

/** True when a valid token is old enough to be reissued (sliding session, at most daily). */
export function shouldRenewSessionToken(payload: SessionPayload, now: number = Date.now()): boolean {
  return now - payload.renewedAt >= SESSION_RENEW_AFTER_SECONDS * 1000;
}

/** Reissues a token with a fresh expiry window while keeping the original issue time. */
export function renewSessionToken(payload: SessionPayload, now: number = Date.now()): string {
  return createSessionToken(
    {
      userId: payload.userId,
      email: payload.email,
      iat: payload.iat,
      renewedAt: now,
      maxAgeSeconds: payload.maxAgeSeconds,
    },
    payload.maxAgeSeconds
  );
}

/** A session dies the moment its owner changes their password. */
export function isSessionRevokedByPasswordChange(
  payload: Pick<SessionPayload, 'iat'>,
  passwordChangedAt: Date | null | undefined
): boolean {
  return Boolean(passwordChangedAt && payload.iat < passwordChangedAt.getTime());
}

/** Requests to these paths issue a brand-new session, so they never slide an old one. */
const SESSION_ISSUING_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
  '/api/auth/password/reset',
  '/api/auth/passkey/login/verify',
]);

export function isSessionIssuingPath(pathname: string): boolean {
  return SESSION_ISSUING_PATHS.has(pathname);
}

/** A native client asked for the raw token (header or `includeToken: true`). */
export function isMobileClientRequest(
  headers: Pick<Headers, 'get'>,
  includeToken: boolean = false
): boolean {
  if (includeToken) return true;
  return (headers.get(MOBILE_CLIENT_HEADER) || '').toLowerCase() === MOBILE_CLIENT_VALUE;
}
