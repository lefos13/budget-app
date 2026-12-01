import { NextResponse } from 'next/server';
import { buildAssetLinksPayload, parseSha256Fingerprints } from '@/lib/assetlinks';

/*
 * Android App Links verification endpoint, served at `/.well-known/assetlinks.json`
 * through the rewrite in next.config.ts. The signing certificate fingerprints are
 * configured per environment; an empty list is valid JSON and simply verifies nothing.
 */
export const dynamic = 'force-dynamic';

export function GET() {
  const fingerprints = parseSha256Fingerprints(process.env.ANDROID_APP_LINK_SHA256_FINGERPRINTS);
  return NextResponse.json(buildAssetLinksPayload(fingerprints), {
    status: 200,
    headers: { 'Cache-Control': 'public, max-age=3600' },
  });
}
