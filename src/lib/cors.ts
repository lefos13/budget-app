/**
 * CORS policy for the API routes.
 *
 * The bundled Capacitor shell loads its assets from `https://localhost` (Android) or
 * `capacitor://localhost` (iOS) and calls the production API cross-origin. Those two
 * origins are the only cross-origin callers allowed in production; local development
 * origins are added outside production so `next dev` on a laptop or emulator keeps working.
 *
 * Pure module (no request objects) so the Proxy and the unit tests share one policy.
 */

/** The Capacitor webview origins. Everything else is same-origin or rejected. */
export const CAPACITOR_ORIGINS = ['https://localhost', 'capacitor://localhost'] as const;

export interface CorsOptions {
  nodeEnv?: string;
  /** The deployed web origin (`PUBLIC_BASE_URL`), trusted so same-site calls survive a reverse proxy. */
  publicBaseUrl?: string | null;
  /** Comma-separated extra trusted origins (`CORS_ALLOWED_ORIGINS`). */
  extraOrigins?: string | null;
  /** Origin of the request itself; always trusted (that is what same-origin means). */
  requestOrigin?: string | null;
}

const DEV_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '10.0.2.2']);

function normalize(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin.toLowerCase();
    // Non-special schemes such as `capacitor://` report `null` as their origin.
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return null;
  }
}

function envOptions(options: CorsOptions): CorsOptions {
  return {
    nodeEnv: options.nodeEnv ?? process.env.NODE_ENV,
    publicBaseUrl: options.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? null,
    extraOrigins: options.extraOrigins ?? process.env.CORS_ALLOWED_ORIGINS ?? null,
    requestOrigin: options.requestOrigin ?? null,
  };
}

/** Every origin the API is willing to answer cross-origin. */
export function trustedOrigins(options: CorsOptions = {}): string[] {
  const { publicBaseUrl, extraOrigins, requestOrigin } = envOptions(options);
  const origins = new Set<string>(CAPACITOR_ORIGINS);

  for (const candidate of [publicBaseUrl, requestOrigin]) {
    if (!candidate) continue;
    const normalized = normalize(candidate);
    if (normalized) origins.add(normalized);
  }

  for (const candidate of (extraOrigins ?? '').split(',')) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    const normalized = normalize(trimmed);
    if (normalized) origins.add(normalized);
  }

  return [...origins];
}

/** True when a request with this `Origin` header may call the API. */
export function isTrustedOrigin(origin: string | null | undefined, options: CorsOptions = {}): boolean {
  // Non-browser callers (native HTTP, curl, same-origin navigations) do not send Origin.
  if (!origin) return true;

  const { nodeEnv, requestOrigin } = envOptions(options);
  const normalized = normalize(origin);
  if (!normalized) return false;

  if (trustedOrigins(options).includes(normalized)) return true;

  // Same-origin calls: the request's own origin is always fine, whatever the deployment.
  if (requestOrigin && normalize(requestOrigin) === normalized) return true;

  // Local development only: any loopback port (and the Android emulator's host alias).
  if (nodeEnv !== 'production') {
    try {
      const url = new URL(normalized);
      if (url.protocol === 'http:' && DEV_HOSTS.has(url.hostname)) return true;
    } catch {
      return false;
    }
  }

  return false;
}

// Protocol tokens, not UI copy.
const ALLOW_METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS'; // i18n-ignore
const ALLOW_HEADERS =
  'Authorization, Content-Type, Accept, X-Requested-With, X-User-Id, X-Auth-Mode, X-Client-Platform'; // i18n-ignore
const EXPOSE_HEADERS = 'X-Session-Token';

/**
 * CORS response headers. `Access-Control-Allow-Origin` is only present for a trusted
 * origin, so a browser refuses an untrusted one even before the Proxy rejects it.
 */
export function corsResponseHeaders(
  origin: string | null | undefined,
  options: CorsOptions = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': ALLOW_METHODS,
    'Access-Control-Allow-Headers': ALLOW_HEADERS,
    'Access-Control-Expose-Headers': EXPOSE_HEADERS,
    'Access-Control-Max-Age': '86400',
  };

  if (origin && isTrustedOrigin(origin, options)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }

  return headers;
}
