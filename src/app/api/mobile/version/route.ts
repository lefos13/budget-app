import { NextResponse } from 'next/server';
import { parseMobileVersionConfig } from '@/lib/mobile-version';

/*
 * Public app-version policy (issue #24).
 *
 * Outdated and even signed-out clients must be able to check on launch, so this route
 * needs no auth. CORS for `/api/*` is handled by `src/proxy.ts`.
 */
export const dynamic = 'force-dynamic';

export function GET() {
  const config = parseMobileVersionConfig(process.env);
  return NextResponse.json(config, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
