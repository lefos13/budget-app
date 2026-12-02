import { GREEK_BANKS } from './greek-banks';
import type { NativeFlavor } from './native-bridge';

/**
 * On-device payment capture: the app catalog, the allowlist helpers and the flavor gate.
 *
 * Pure functions only — no React and no native imports — so the profile settings card and
 * `scripts/test-payment-capture.ts` share exactly the same rules. Capture itself only exists in
 * the Android `full` flavor; web and the Play Store flavor never show these settings.
 */

export interface CaptureAppInfo {
  id: string;
  nameEn: string;
  nameEl: string;
  /** Monogram tile: at most 3 characters. */
  shortLabelEn: string;
  shortLabelEl: string;
  /** Monogram tile colours, light + dark. */
  accentClass: string;
  packages: readonly string[];
}

export interface PaymentCaptureStatus {
  supported: boolean;
  permissionGranted: boolean;
  enabled: boolean;
  disclosureAccepted: boolean;
  allowedPackages: string[];
  installedPackages: string[];
}

const GOOGLE_WALLET: CaptureAppInfo = {
  id: 'google_wallet',
  nameEn: 'Google Wallet', // i18n-ignore: app proper name
  nameEl: 'Google Wallet', // i18n-ignore: app proper name
  shortLabelEn: 'GW',
  shortLabelEl: 'GW',
  accentClass: 'bg-sky-100 text-sky-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  packages: ['com.google.android.apps.walletnfcrel'],
};

/** Wallet first, then the same Greek bank/wallet catalog used by the RF payment flow. */
export const CAPTURE_APP_CATALOG: readonly CaptureAppInfo[] = [
  GOOGLE_WALLET,
  ...GREEK_BANKS.map(
    (bank): CaptureAppInfo => ({
      id: bank.id,
      nameEn: bank.nameEn,
      nameEl: bank.nameEl,
      shortLabelEn: bank.shortLabelEn,
      shortLabelEl: bank.shortLabelEl,
      accentClass: bank.accentClass,
      packages: bank.packages,
    })
  ),
];

/** Every supported package, in catalog order. */
export function defaultAllowedPackages(): string[] {
  return CAPTURE_APP_CATALOG.flatMap((app) => [...app.packages]);
}

/** A multi-package bank counts as selected only when every one of its packages is allowed. */
export function isCaptureAppSelected(
  app: CaptureAppInfo,
  allowedPackages: readonly string[]
): boolean {
  if (app.packages.length === 0) return false;
  const allowed = new Set(allowedPackages);
  return app.packages.every((packageName) => allowed.has(packageName));
}

/** Selecting a bank adds all of its packages; clearing it removes all of them. */
export function toggleCaptureApp(
  app: CaptureAppInfo,
  allowedPackages: readonly string[],
  checked: boolean
): string[] {
  const next = new Set(allowedPackages);
  for (const packageName of app.packages) {
    if (checked) next.add(packageName);
    else next.delete(packageName);
  }
  return [...next];
}

export function selectAllCapturePackages(): string[] {
  return defaultAllowedPackages();
}

export function countSelectedCaptureApps(allowedPackages: readonly string[]): number {
  return CAPTURE_APP_CATALOG.filter((app) => isCaptureAppSelected(app, allowedPackages)).length;
}

/** Capture settings exist only on a real native shell, in the `full` flavor and real auth. */
export function shouldShowPaymentCaptureSettings(params: {
  isNative: boolean;
  flavor: NativeFlavor;
  authMode: 'mock' | 'normal';
}): boolean {
  return params.isNative && params.flavor === 'full' && params.authMode === 'normal';
}
