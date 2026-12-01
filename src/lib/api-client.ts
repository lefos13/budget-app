'use client';

import {
  MOBILE_CLIENT_HEADER,
  MOBILE_CLIENT_VALUE,
  REFRESHED_TOKEN_HEADER,
} from './auth-constants';

/**
 * The one client entry point for the Aura Budget API.
 *
 * Web clients call same-origin paths with the HTTP-only `aura_session` cookie, exactly as
 * before. The bundled Capacitor shell calls the deployed API origin cross-origin with
 * `Authorization: Bearer <token>`; the token is kept in the shell's storage (backed by
 * Android Keystore / iOS Keychain in the native shell) and refreshed whenever the server
 * answers with `x-session-token` (90-day sliding session).
 *
 * Every browser call to `/api/*` goes through `apiFetch()` (enforced by
 * `scripts/test-mobile-auth.ts`), so the base origin and credentials live in one place.
 */

/** Storage key used by the native shell for the Bearer session token. */
export const MOBILE_TOKEN_STORAGE_KEY = 'aura_mobile_session_token';

/** Empty on the web → requests stay same-origin relative paths. */
export function getApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

/** Absolute URLs are left alone; API paths get the configured base origin prepended. */
export function resolveApiUrl(path: string, baseUrl: string = getApiBaseUrl()): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) return path;
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
}

/**
 * True inside the bundled native shell. `NEXT_PUBLIC_MOBILE_SHELL` is the build-time flag;
 * the Capacitor bridge check covers the same build running in a browser during development.
 */
export function isMobileClient(): boolean {
  if (process.env.NEXT_PUBLIC_MOBILE_SHELL === 'true') return true;
  if (typeof globalThis === 'undefined') return false;
  const capacitor = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  try {
    return capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

export function getStoredSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(MOBILE_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storeSessionToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(MOBILE_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(MOBILE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Storage can be unavailable (private mode); the app still works with cookies on web.
  }
}

/**
 * Drop-in replacement for `fetch` on API paths.
 *
 * - web: same-origin, `credentials: 'include'`, cookie session
 * - native shell: configured API origin, `Authorization: Bearer`, `x-client-platform: mobile`
 * - both: store a token the server refreshed (`x-session-token`)
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const mobile = isMobileClient();
  const headers = new Headers(init.headers);

  if (mobile) {
    const token = getStoredSessionToken();
    if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    if (!headers.has(MOBILE_CLIENT_HEADER)) {
      headers.set(MOBILE_CLIENT_HEADER, MOBILE_CLIENT_VALUE);
    }
  }

  const response = await fetch(resolveApiUrl(input), {
    ...init,
    credentials: init.credentials ?? (mobile ? 'omit' : 'include'),
    headers,
  });

  const refreshed = response.headers.get(REFRESHED_TOKEN_HEADER);
  if (refreshed && mobile && response.status !== 401) storeSessionToken(refreshed);

  return response;
}
