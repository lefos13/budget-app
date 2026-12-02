import type { UpcomingPayment } from './upcoming-payments';

/**
 * Greek banks and payment apps a household can pay an RF bill from.
 *
 * This file is pure (no React, no native imports) so screens, scripts and tests can share the same
 * catalog. Package names are the ones verified against the Play Store listings; `webUrl` is the
 * safe fallback when the app is missing (or when the person is in a browser).
 */

export interface GreekBank {
  id: string;
  nameEn: string;
  nameEl: string;
  /** Monogram tiles: at most 3 characters. */
  shortLabelEn: string;
  shortLabelEl: string;
  /** Genitive form for Greek sentences ("Άνοιγμα της {bank}"). */
  nameGenitiveEl: string;
  /** Monogram tile colours, light + dark. */
  accentClass: string;
  packages: readonly string[];
  webUrl: string;
}

/** Monogram for the tile, in the household's language. */
export function bankMonogram(bank: GreekBank, language: 'el' | 'en'): string {
  return language === 'el' ? bank.shortLabelEl : bank.shortLabelEn;
}

export const GREEK_BANKS: readonly GreekBank[] = [
  {
    id: 'nbg',
    nameEn: 'National Bank', // i18n-ignore: bank proper name
    nameEl: 'Εθνική Τράπεζα', // i18n-ignore: bank proper name
    shortLabelEn: 'NBG',
    shortLabelEl: 'ΕΤΕ',
    nameGenitiveEl: 'Εθνικής Τράπεζας', // i18n-ignore: bank proper name
    accentClass: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    packages: ['com.nbg.mobile'],
    webUrl: 'https://www.nbg.gr/el/retail/digital-banking',
  },
  {
    id: 'eurobank',
    nameEn: 'Eurobank', // i18n-ignore: bank proper name
    nameEl: 'Eurobank', // i18n-ignore: bank proper name
    shortLabelEn: 'EB',
    shortLabelEl: 'EB',
    nameGenitiveEl: 'Eurobank', // i18n-ignore: bank proper name
    accentClass: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    packages: ['com.eurobank.mobile'],
    webUrl: 'https://www.eurobank.gr/el/retail/proionta-upiresies/upiresies/ebanking',
  },
  {
    id: 'piraeus',
    nameEn: 'Piraeus', // i18n-ignore: bank proper name
    nameEl: 'Τράπεζα Πειραιώς', // i18n-ignore: bank proper name
    shortLabelEn: 'PIR',
    shortLabelEl: 'ΠΕΙ',
    nameGenitiveEl: 'Τράπεζας Πειραιώς', // i18n-ignore: bank proper name
    accentClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    packages: ['gr.winbank.mobile.redesign', 'gr.winbank.mobile'],
    webUrl: 'https://www.piraeusbank.gr/el/idiwtes/trapezikes-ypiresies/e-banking',
  },
  {
    id: 'alpha',
    nameEn: 'Alpha Bank', // i18n-ignore: bank proper name
    nameEl: 'Alpha Bank', // i18n-ignore: bank proper name
    shortLabelEn: 'ALP',
    shortLabelEl: 'ALP',
    nameGenitiveEl: 'Alpha Bank', // i18n-ignore: bank proper name
    accentClass: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
    packages: ['gr.alpha.retail', 'gr.alpha.mobilebanking'],
    webUrl: 'https://www.alpha.gr/el/idiotes/myalpha/myalpha-web',
  },
  {
    id: 'viva',
    nameEn: 'Viva Wallet / viva.com', // i18n-ignore: bank proper name
    nameEl: 'Viva Wallet / viva.com', // i18n-ignore: bank proper name
    shortLabelEn: 'VIV',
    shortLabelEl: 'VIV',
    nameGenitiveEl: 'Viva Wallet', // i18n-ignore: bank proper name
    accentClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    packages: ['gr.viva.vivagr'],
    webUrl: 'https://www.viva.com/',
  },
  {
    id: 'optima',
    nameEn: 'Optima bank', // i18n-ignore: bank proper name
    nameEl: 'Optima bank', // i18n-ignore: bank proper name
    shortLabelEn: 'OPT',
    shortLabelEl: 'OPT',
    nameGenitiveEl: 'Optima bank', // i18n-ignore: bank proper name
    accentClass: 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
    packages: ['com.optimabank.mobile'],
    webUrl: 'https://www.optimabank.gr/',
  },
  {
    id: 'attica',
    nameEn: 'Attica Bank / CrediaBank', // i18n-ignore: bank proper name
    nameEl: 'Attica Bank / CrediaBank', // i18n-ignore: bank proper name
    shortLabelEn: 'ATT',
    shortLabelEl: 'ATT',
    nameGenitiveEl: 'Attica Bank', // i18n-ignore: bank proper name
    accentClass: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
    packages: ['eu.afse.omnia.attica'],
    webUrl: 'https://www.atticabank.gr/',
  },
  {
    id: 'revolut',
    nameEn: 'Revolut', // i18n-ignore: bank proper name
    nameEl: 'Revolut', // i18n-ignore: bank proper name
    shortLabelEn: 'REV',
    shortLabelEl: 'REV',
    nameGenitiveEl: 'Revolut', // i18n-ignore: bank proper name
    accentClass: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200',
    packages: ['com.revolut.revolut'],
    webUrl: 'https://app.revolut.com/',
  },
  {
    id: 'payzy',
    nameEn: 'payzy', // i18n-ignore: bank proper name
    nameEl: 'payzy', // i18n-ignore: bank proper name
    shortLabelEn: 'PZY',
    shortLabelEl: 'PZY',
    nameGenitiveEl: 'payzy', // i18n-ignore: bank proper name
    accentClass: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300',
    packages: ['gr.cosmote.payzy'],
    webUrl: 'https://www.payzy.gr/',
  },
];

const PREFERRED_BANK_KEY = 'aura_preferred_bank_v1';
const BANK_RETURN_KEY = 'aura_bank_return_intent_v1';

/** A returned payment is still relevant for half an hour; after that the bill may have changed. */
export const BANK_RETURN_TTL_MS = 30 * 60 * 1000;

export interface BankReturnIntent {
  paymentKey: string;
  paymentTitle: string;
  amount: number;
  currency: string;
  bankId: string | null;
  bankName: string | null;
  launchedAtMs: number;
}

export interface InstalledBankMatch {
  bank: GreekBank;
  matchedPackage: string;
}

export function findGreekBank(bankId: string): GreekBank | null {
  return GREEK_BANKS.find((bank) => bank.id === bankId) ?? null;
}

/** Catalog order, first matching package per bank. `installedPackages` may contain unrelated apps. */
export function matchInstalledBanks(installedPackages: string[]): InstalledBankMatch[] {
  if (!Array.isArray(installedPackages) || installedPackages.length === 0) return [];
  const installed = new Set(installedPackages);
  const matches: InstalledBankMatch[] = [];
  for (const bank of GREEK_BANKS) {
    const matchedPackage = bank.packages.find((packageName) => installed.has(packageName));
    if (matchedPackage) matches.push({ bank, matchedPackage });
  }
  return matches;
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    // Private mode or a hardened browser can throw on access.
    return null;
  }
}

function readJson<T>(key: string): T | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private mode: the flow still works for this session.
  }
}

function removeKey(key: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // Nothing to clean up.
  }
}

export function readPreferredBankId(): string | null {
  const store = storage();
  if (!store) return null;
  try {
    const value = store.getItem(PREFERRED_BANK_KEY);
    return value && findGreekBank(value) ? value : null;
  } catch {
    return null;
  }
}

export function savePreferredBankId(bankId: string): void {
  if (!findGreekBank(bankId)) return;
  const store = storage();
  if (!store) return;
  try {
    store.setItem(PREFERRED_BANK_KEY, bankId);
  } catch {
    // Preference is best-effort.
  }
}

export function clearPreferredBankId(): void {
  removeKey(PREFERRED_BANK_KEY);
}

export function saveBankReturnIntent(intent: BankReturnIntent): void {
  writeJson(BANK_RETURN_KEY, intent);
}

function isValidReturnIntent(value: unknown): value is BankReturnIntent {
  if (!value || typeof value !== 'object') return false;
  const intent = value as Partial<BankReturnIntent>;
  return (
    typeof intent.paymentKey === 'string' &&
    intent.paymentKey.length > 0 &&
    typeof intent.paymentTitle === 'string' &&
    typeof intent.amount === 'number' &&
    Number.isFinite(intent.amount) &&
    typeof intent.currency === 'string' &&
    (intent.bankId === null || typeof intent.bankId === 'string') &&
    (intent.bankName === null || typeof intent.bankName === 'string') &&
    typeof intent.launchedAtMs === 'number' &&
    Number.isFinite(intent.launchedAtMs)
  );
}

/**
 * Read the return intent, discarding one that is malformed or older than the 30-minute TTL. The
 * prompt must never ask about a payment from an earlier day.
 */
export function readBankReturnIntent(nowMs: number = Date.now()): BankReturnIntent | null {
  const stored = readJson<unknown>(BANK_RETURN_KEY);
  if (!isValidReturnIntent(stored)) {
    if (stored !== null) clearBankReturnIntent();
    return null;
  }
  const age = nowMs - stored.launchedAtMs;
  if (age < 0 || age > BANK_RETURN_TTL_MS) {
    clearBankReturnIntent();
    return null;
  }
  return stored;
}

export function clearBankReturnIntent(): void {
  removeKey(BANK_RETURN_KEY);
}

/**
 * Find the still-unsettled payment a return intent belongs to. `unsettledItems` is the upcoming
 * payments model's `items`, which already excludes paid rows, so a settled payment can never prompt
 * again. The TTL is re-checked here because a caller may hold an old intent object.
 */
export function findMatchingReturnPayment(
  intent: BankReturnIntent | null,
  unsettledItems: readonly UpcomingPayment[],
  nowMs: number = Date.now()
): UpcomingPayment | null {
  if (!intent) return null;
  const age = nowMs - intent.launchedAtMs;
  if (age < 0 || age > BANK_RETURN_TTL_MS) return null;
  return unsettledItems.find((item) => item.key === intent.paymentKey) ?? null;
}
