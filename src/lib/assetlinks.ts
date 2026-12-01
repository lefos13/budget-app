/**
 * Android App Links verification payload for `gr.lnf.budget`.
 *
 * Google fetches `https://budget.lnf.gr/.well-known/assetlinks.json` and matches the
 * SHA-256 fingerprints below against the certificate that signed the installed APK/AAB.
 * Fingerprints come from `ANDROID_APP_LINK_SHA256_FINGERPRINTS` (comma or space separated).
 */

export const ANDROID_APP_LINK_PACKAGE = 'gr.lnf.budget';

const SHA256_HEX = /^[0-9a-f]{64}$/i;

/** Normalise one fingerprint: strip separators/prefix, uppercase, colon-grouped hex. */
function normalizeFingerprint(value: string): string | null {
  const hex = value
    .trim()
    .replace(/^sha-?256[:/]/i, '')
    .replace(/[^0-9a-f]/gi, '')
    .toUpperCase();
  if (!SHA256_HEX.test(hex)) return null;
  return hex.match(/.{2}/g)!.join(':');
}

/**
 * Parse raw fingerprints into Google's canonical uppercase, colon-separated form.
 * Accepts comma/space/semicolon separated values with or without colons; drops invalid
 * entries and de-duplicates.
 */
export function parseSha256Fingerprints(raw?: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const fingerprints: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    if (!part) continue;
    const normalized = normalizeFingerprint(part);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    fingerprints.push(normalized);
  }
  return fingerprints;
}

export interface AssetLinksTarget {
  namespace: 'android_app';
  package_name: string;
  sha256_cert_fingerprints: string[];
}

export interface AssetLinksStatement {
  relation: string[];
  target: AssetLinksTarget;
}

/** The Standard Digital Asset Links array Google expects. */
export function buildAssetLinksPayload(
  fingerprints: string[],
  packageName: string = ANDROID_APP_LINK_PACKAGE
): AssetLinksStatement[] {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}
