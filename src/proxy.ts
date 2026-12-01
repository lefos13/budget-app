import { NextResponse, type NextRequest } from 'next/server';
import { corsResponseHeaders, isTrustedOrigin } from './lib/cors';
import {
  REFRESHED_TOKEN_HEADER,
  SESSION_COOKIE_NAME,
  extractBearerToken,
  isSessionIssuingPath,
  renewSessionToken,
  sessionCookieOptions,
  shouldRenewSessionToken,
  verifySessionToken,
} from './lib/session-token';

/**
 * One Proxy for every `/api/*` request (Next 16's replacement for middleware):
 *
 * 1. CORS — the bundled Capacitor shell (`https://localhost`, `capacitor://localhost`) and
 *    local development are the only cross-origin callers; anything else is refused here,
 *    before a route handler runs. Preflights are answered directly.
 * 2. Sliding sessions — a request that carries a valid, day-old cookie or Bearer token gets
 *    a reissued token (90-day window from its last renewal). Cookies are refreshed in place;
 *    native callers receive the new token in `x-session-token`. `iat` is preserved inside
 *    the token, so changing the password still revokes every session issued before it.
 *
 * Login/register/reset answer with a brand-new session and are never slid here.
 */
export function proxy(request: NextRequest) {
  const origin = request.headers.get('origin');
  const requestOrigin = request.nextUrl.origin;
  const options = { requestOrigin };

  if (!isTrustedOrigin(origin, options)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 });
  }

  const corsHeaders = corsResponseHeaders(origin, options);

  if (request.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: corsHeaders });
  }

  const response = NextResponse.next();
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }

  if (!isSessionIssuingPath(request.nextUrl.pathname)) {
    // A missing AUTH_SECRET must not turn public API routes into 500s: skip renewal and let
    // the route decide (auth routes already refuse to sign/verify without a secret).
    try {
      const bearerToken = extractBearerToken(request.headers.get('authorization'));
      const cookieToken = request.cookies.get(SESSION_COOKIE_NAME)?.value || null;
      const token = bearerToken ?? cookieToken;

      if (token) {
        const payload = verifySessionToken(token);
        if (payload && shouldRenewSessionToken(payload)) {
          const renewed = renewSessionToken(payload);
          if (bearerToken) response.headers.set(REFRESHED_TOKEN_HEADER, renewed);
          if (cookieToken) response.cookies.set(SESSION_COOKIE_NAME, renewed, sessionCookieOptions());
        }
      }
    } catch (error) {
      console.error('Session renewal skipped:', error);
    }
  }

  return response;
}

export const config = {
  matcher: '/api/:path*',
};
