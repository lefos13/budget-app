'use client';

import {
  MOBILE_CLIENT_HEADER,
  MOBILE_CLIENT_VALUE,
  REFRESHED_TOKEN_HEADER,
} from './auth-constants';
import {
  isNativePluginAvailable,
  isNativeShell,
  readNativeSessionToken,
  writeNativeSessionToken,
} from './native-bridge';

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

/** In-memory copy of the Bearer token. Hydrated once on native boot before /api/auth/me. */
let cachedSessionToken: string | null = null;
let cachedTokenLoaded = false;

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

/**
 * True inside the bundled native shell. Kept as the long-standing name; the runtime
 * detection now lives in `native-bridge` (build flag, Playwright mock and Capacitor bridge).
 */
export function isMobileClient(): boolean {
  return isNativeShell();
}

/**
 * Load the persisted Bearer token into memory. Idempotent; called once from `initUser()`
 * before the first authenticated request so the very first `/api/auth/me` carries it.
 */
export async function hydrateSessionToken(): Promise<string | null> {
  if (cachedTokenLoaded) return cachedSessionToken;
  cachedSessionToken = await readNativeSessionToken();
  cachedTokenLoaded = true;
  return cachedSessionToken;
}

/**
 * The in-memory token once hydrated. Before hydration, a real native build still reads the
 * in-memory value (never the WebView's plaintext storage); browser dev/mock falls back to
 * `localStorage` so the web flow keeps working.
 */
export function getStoredSessionToken(): string | null {
  if (cachedTokenLoaded) return cachedSessionToken;
  if (isNativePluginAvailable()) return cachedSessionToken;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(MOBILE_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storeSessionToken(token: string | null): void {
  cachedSessionToken = token;
  cachedTokenLoaded = true;
  void writeNativeSessionToken(token);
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
