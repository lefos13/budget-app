/**
 * Session constants shared by the server (token signing) and the browser bundle (the
 * centralized API client). No Node-only imports here, so client components can use it.
 */

export const SESSION_COOKIE_NAME = 'aura_session';
export const AUTH_COOKIE_NAME = SESSION_COOKIE_NAME;

/** A session lasts 90 days of activity; each renewal restarts the window. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;
/** Renew at most once a day, so a busy client does not reissue a token on every call. */
export const SESSION_RENEW_AFTER_SECONDS = 60 * 60 * 24;

/** Native clients identify themselves with this header; `includeToken: true` does the same. */
export const MOBILE_CLIENT_HEADER = 'x-client-platform';
export const MOBILE_CLIENT_VALUE = 'mobile';

/** Responses that issued or renewed a session hand the new token back in this header. */
export const REFRESHED_TOKEN_HEADER = 'x-session-token';

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}
