import crypto from 'crypto';
import { cookies, headers } from 'next/headers';
import type { NextRequest } from 'next/server';
import { prisma } from './prisma';

import { NextResponse } from 'next/server';
import {
  REFRESHED_TOKEN_HEADER,
  SESSION_COOKIE_NAME,
  extractBearerToken,
  isSessionRevokedByPasswordChange,
  sessionCookieOptions,
  verifySessionToken,
} from './session-token';

export {
  SESSION_COOKIE_NAME,
  AUTH_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  MOBILE_CLIENT_HEADER,
  MOBILE_CLIENT_VALUE,
  REFRESHED_TOKEN_HEADER,
  createSessionToken,
  verifySessionToken,
  extractBearerToken,
  shouldRenewSessionToken,
  renewSessionToken,
  isSessionRevokedByPasswordChange,
  isSessionIssuingPath,
  isMobileClientRequest,
  sessionCookieOptions,
  type SessionPayload,
  type SessionTokenInput,
} from './session-token';

/** 90-day sliding session cookie (see `session-token.ts`). */
export const COOKIE_OPTIONS = sessionCookieOptions();

export function setSessionCookie(response: NextResponse, token: string) {
  response.cookies.set(SESSION_COOKIE_NAME, token, COOKIE_OPTIONS);
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    ...COOKIE_OPTIONS,
    maxAge: 0,
  });
}

/**
 * Starts (or restarts) a session on a response.
 *
 * Web clients get exactly what they always got: the HTTP-only `aura_session` cookie.
 * A native client that asked for the token (`x-client-platform: mobile` or
 * `includeToken: true`) also receives it in `x-session-token` so the shell can store it
 * in Keystore/Keychain and send it back as `Authorization: Bearer`.
 */
export function attachSession(response: NextResponse, token: string, includeToken: boolean) {
  setSessionCookie(response, token);
  if (includeToken) {
    response.headers.set(REFRESHED_TOKEN_HEADER, token);
  }
}

export async function getSessionTokenFromCookies(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    return cookieStore.get(SESSION_COOKIE_NAME)?.value || null;
  } catch {
    return null;
  }
}

/**
 * The session credential a route request carries: `Authorization: Bearer <token>` for the
 * native shell, or the `aura_session` cookie for the web. Bearer wins when both are present.
 */
export async function getSessionTokenFromRequest(req?: NextRequest | null): Promise<string | null> {
  const authorization = req ? req.headers.get('authorization') : await readAuthorizationHeader();
  const bearer = extractBearerToken(authorization);
  if (bearer) return bearer;
  if (req) return req.cookies.get(SESSION_COOKIE_NAME)?.value || null;
  return getSessionTokenFromCookies();
}

async function readAuthorizationHeader(): Promise<string | null> {
  try {
    return (await headers()).get('authorization');
  } catch {
    return null;
  }
}

/**
 * Hashes a plain password using Node crypto.scryptSync with a random salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Verifies a password against the stored salt:hash.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) return false;
    const keyBuffer = Buffer.from(key, 'hex');
    const derivedKey = crypto.scryptSync(password, salt, 64);
    if (keyBuffer.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
  } catch {
    return false;
  }
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

/**
 * Validates the session cookie (or Bearer token) and returns the authenticated User.
 * Used by the passkey endpoints, which accept a real session credential only — never the
 * mock `x-user-id` header.
 */
export async function getSessionUser(req?: NextRequest | null): Promise<SessionUser | null> {
  try {
    const token = await getSessionTokenFromRequest(req);
    if (!token) return null;

    const payload = verifySessionToken(token);
    if (!payload) return null;

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        name: true,
        email: true,
        avatarUrl: true,
        passwordChangedAt: true,
      },
    });

    if (!user) return null;
    if (isSessionRevokedByPasswordChange(payload, user.passwordChangedAt)) return null;

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl,
    };
  } catch (err) {
    console.error('Error retrieving session user:', err);
    return null;
  }
}
