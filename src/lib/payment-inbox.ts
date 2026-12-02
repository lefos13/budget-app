import {
  daysBetweenCalendarDates,
  toCalendarDateKey,
  userTodayCalendarDateKey,
  type CalendarDate,
} from './calendar-date';
import type { UpcomingPayment } from './upcoming-payments';

/**
 * The pending-payments inbox domain.
 *
 * Payments captured by the native shell (Android notification listener / iOS shortcut) land in a
 * local-only queue. This module owns the parts that must be identical on every platform: deciding
 * whether a captured notification is really an outgoing payment, collapsing the same purchase
 * reported by two apps, suggesting the upcoming payment it settles, and remembering the category
 * and wallet a merchant was filed under. No React and no DOM beyond guarded `localStorage` access,
 * so the same rules run in the app and in `scripts/test-payment-inbox.ts`.
 */

export type PaymentCaptureSource = 'android_notification' | 'ios_shortcut' | 'mock';

export interface DetectedPayment {
  id: string;
  amount: number;
  currency: string;
  merchant: string;
  sourceApp: string;
  sourcePackage?: string;
  capturedAtMs: number;
  captureSource: PaymentCaptureSource;
  rawSummary?: string;
}

export interface QueuedDetectedPayment extends DetectedPayment {
  /** Every detected id that collapsed into this row (cross-app duplicates). */
  mergedIds: string[];
  /** Unique source apps, e.g. ["Google Wallet", "NBG"]. */
  sourceApps: string[];
}

export type UpcomingMatchReason = 'amount_and_title' | 'exact_amount';

export interface UpcomingMatch {
  payment: UpcomingPayment;
  reason: UpcomingMatchReason;
  confidence: 'high' | 'medium';
}

export interface MerchantMemoryEntry {
  merchantKey: string;
  categoryId: string | null;
  walletId: string;
  titleOverride?: string;
  updatedAtMs: number;
}

export interface PaymentInboxAdapter {
  listPending(): Promise<DetectedPayment[]>;
  resolve(ids: string[]): Promise<void>;
  subscribe?(onChanged: () => void): () => void;
}

/** Two apps reporting the same card payment usually do so within a couple of minutes. */
export const DEDUPE_WINDOW_MS = 120_000;

/* `\b` only understands ASCII, so Greek words at the start of a notification need Unicode edges. */
function boundedPattern(source: string): RegExp {
  // Greek letters are "non-word" to \b; a Unicode leading edge plus an ASCII trailing guard keeps
  // `paid`/`pin` from matching inside English words without breaking Greek prefixes like «εισερχ…».
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${source})(?![A-Za-z0-9])`, 'iu');
}

const IGNORE_PATTERNS: readonly RegExp[] = [
  boundedPattern(
    'otp|3d\\s?secure|pin|κωδικ[όο]ς\\s*(?:επιβεβα[ίι]ωσης|μ[ίι]ας\\s*χρ[ήη]σης|ασφαλε[ίι]ας)|verification\\s*code|passcode|one-time'
  ),
  boundedPattern(
    'credit|credited|refund|refunded|received|deposit(?:ed)?|salary|π[ίι]στωση|πιστ[ώω]θηκε|επιστροφ[ήη]|εμβασμ[άα]\\s*(?:εισερχ|προς)|κατ[άα]θ[έε]ση|μισθ[όο]ς|λ[άα]βατε|εισερχ[όο]μενη'
  ),
  boundedPattern(
    'διαθ[έε]σιμο\\s*υπ[όο]λοιπο|available\\s*balance|monthly\\s*statement|λογαριασμ[όο]ς\\s*κ[ίι]νησης'
  ),
  boundedPattern('offer|promo|discount|cashback\\s*up\\s*to|προσφορ[άα]|επιβρ[άα]βευση|κ[έε]ρδισε|win\\s+up'),
];

const OUTGOING_PATTERN = boundedPattern(
  'αγορ[άα]|πληρωμ[ήη]|χρ[έε]ωση|συναλλαγ[ήη]|μεταφορ[άα]|purchase|paid|spent|charged|debit|debited|payment\\s+to|sent\\s+to|card\\s+payment'
);

/** True for OTPs, incoming money, balance statements and marketing: never an expense to approve. */
export function shouldIgnoreNotificationText(text: string): boolean {
  if (!text) return false;
  return IGNORE_PATTERNS.some((pattern) => pattern.test(text));
}

/** True when a notification reads like an outgoing card/account payment. */
export function isLikelyOutgoingPaymentText(text: string): boolean {
  if (!text || shouldIgnoreNotificationText(text)) return false;
  return OUTGOING_PATTERN.test(text);
}

/** Accent folding shared by matching and merchant memory. */
function foldAccents(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

/** Lowercase, accent-free, punctuation-free words for title matching. */
export function normalizeForMatch(value: string): string {
  return foldAccents(value)
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Stable per-user merchant key: accent-folded, lowercase and whitespace-collapsed. */
export function normalizeMerchantKey(merchant: string): string {
  return foldAccents(merchant)
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .trim()
    .replace(/\s+/g, ' ');
}

/* Boilerplate titles that say nothing about where the money went. */
// i18n-ignore: normalized matcher tokens, never shown to the user
const GENERIC_MERCHANT_PATTERNS: readonly string[] = [
  'card purchase',
  'google wallet',
  'apple pay',
  'payment',
  'transaction',
  'αγορα με καρτα',
  'συναλλαγη καρτασ',
  'πληρωμη',
  'χρεωση καρτασ',
];

function isGenericMerchantName(merchant: string): boolean {
  const normalized = normalizeForMatch(merchant);
  return GENERIC_MERCHANT_PATTERNS.some((pattern) => normalized.includes(pattern));
}

function merchantSpecificity(merchant: string): number {
  if (isGenericMerchantName(merchant)) return 0;
  return normalizeForMatch(merchant).length > 0 ? 2 : 1;
}

function sameCurrency(a: string | undefined, b: string | undefined): boolean {
  return (a || 'EUR').toUpperCase() === (b || 'EUR').toUpperCase();
}

/**
 * Collapses the same payment reported by two apps inside {@link DEDUPE_WINDOW_MS}. The cleanest
 * merchant title wins ("Σκλαβενίτης" over "Google Wallet: Αγορά με κάρτα €12.40") while every
 * original id and source app is retained for resolving the queue.
 */
export function deduplicateDetectedPayments(
  items: DetectedPayment[],
  windowMs: number = DEDUPE_WINDOW_MS
): QueuedDetectedPayment[] {
  const sorted = [...items].sort((a, b) => a.capturedAtMs - b.capturedAtMs);
  const clusters: DetectedPayment[][] = [];

  for (const item of sorted) {
    const cluster = clusters.find((candidate) => {
      const first = candidate[0];
      return (
        Math.abs(first.amount - item.amount) <= 0.005 &&
        sameCurrency(first.currency, item.currency) &&
        Math.abs(first.capturedAtMs - item.capturedAtMs) <= windowMs
      );
    });
    if (cluster) cluster.push(item);
    else clusters.push([item]);
  }

  return clusters
    .map((cluster) => {
      const representative = cluster.reduce((best, current) =>
        merchantSpecificity(current.merchant) > merchantSpecificity(best.merchant) ? current : best
      );
      const sourceApps: string[] = [];
      for (const item of cluster) {
        if (item.sourceApp && !sourceApps.includes(item.sourceApp)) sourceApps.push(item.sourceApp);
      }
      return {
        ...representative,
        mergedIds: cluster.map((item) => item.id),
        sourceApps,
      };
    })
    .sort((a, b) => b.capturedAtMs - a.capturedAtMs);
}

/* Bidirectional Greek/English aliases for the billers a household actually pays. */
const BILLER_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['δεη', 'dei', 'ppc'],
  ['ευδαπ', 'eydap'],
  ['cosmote', 'ote'],
  ['vodafone', 'βονταφον'],
  ['nova', 'wind'],
  ['ηρων', 'heron'],
  ['protergia', 'προτεργεια'],
  ['ενοικιο', 'rent'],
  ['netflix'],
  ['spotify'],
];

const NORMALIZED_ALIAS_GROUPS = BILLER_ALIAS_GROUPS.map((group) =>
  group.flatMap((alias) => normalizeForMatch(alias).split(' ')).filter(Boolean)
);

function wordsOf(value: string): string[] {
  return normalizeForMatch(value)
    .split(' ')
    .filter((token) => token.length >= 2);
}

function titlesMatch(detected: DetectedPayment, upcomingTitle: string): boolean {
  const detectedWords = new Set([
    ...wordsOf(detected.merchant),
    ...wordsOf(detected.sourceApp),
    ...(detected.rawSummary ? wordsOf(detected.rawSummary) : []),
  ]);
  const upcomingWords = new Set(wordsOf(upcomingTitle));

  for (const word of upcomingWords) {
    if (detectedWords.has(word)) return true;
  }

  for (const group of NORMALIZED_ALIAS_GROUPS) {
    const detectedHit = group.some((alias) => detectedWords.has(alias));
    const upcomingHit = group.some((alias) => upcomingWords.has(alias));
    if (detectedHit && upcomingHit) return true;
  }

  return false;
}

function capturedCalendarDate(detected: DetectedPayment): CalendarDate {
  const captured = new Date(detected.capturedAtMs);
  if (Number.isNaN(captured.getTime())) return userTodayCalendarDateKey();
  return toCalendarDateKey(captured);
}

/**
 * Suggests the unsettled upcoming payment a captured payment settles.
 *
 * A ±1% amount match plus a title/alias hit is a high-confidence match. With no title signal, a
 * single near-exact amount due within two weeks is a medium-confidence suggestion; two equally
 * plausible candidates return null instead of guessing.
 */
export function matchUpcomingPayment(
  detected: DetectedPayment,
  upcomingItems: UpcomingPayment[]
): UpcomingMatch | null {
  if (!(detected.amount > 0) || upcomingItems.length === 0) return null;

  const reference = capturedCalendarDate(detected);
  const amountCandidates = upcomingItems.filter(
    (item) =>
      item.amount > 0 &&
      Math.abs(detected.amount - item.amount) / Math.max(item.amount, 0.01) <= 0.01
  );

  const titled = amountCandidates.filter((item) => titlesMatch(detected, item.title));
  if (titled.length > 0) {
    const score = (item: UpcomingPayment): number => {
      const amountGap = Math.abs(detected.amount - item.amount) / Math.max(item.amount, 0.01);
      const dayGap = Math.abs(daysBetweenCalendarDates(item.dueDate, reference));
      // Within ±10 days is a bonus; further out is penalised.
      return amountGap * 100 + (dayGap <= 10 ? dayGap : dayGap + 10);
    };
    const best = [...titled].sort((a, b) => score(a) - score(b))[0];
    return { payment: best, reason: 'amount_and_title', confidence: 'high' };
  }

  const exact = amountCandidates.filter(
    (item) =>
      Math.abs(detected.amount - item.amount) <= 0.05 &&
      Math.abs(daysBetweenCalendarDates(item.dueDate, reference)) <= 14
  );
  if (exact.length === 1) {
    return { payment: exact[0], reason: 'exact_amount', confidence: 'medium' };
  }

  return null;
}

/* -------------------------------------------------------------------------------------------------
 * Local merchant memory (per user, on-device only)
 * ----------------------------------------------------------------------------------------------- */

export const MERCHANT_MEMORY_STORAGE_PREFIX = 'aura_merchant_memory_v1:';
const MERCHANT_MEMORY_LIMIT = 200;

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // storage can be unavailable (private mode / SSR)
  }
  return null;
}

function memoryKey(userId: string): string {
  return `${MERCHANT_MEMORY_STORAGE_PREFIX}${userId}`;
}

function isValidEntry(value: unknown): value is MerchantMemoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<MerchantMemoryEntry>;
  return (
    typeof entry.merchantKey === 'string' &&
    typeof entry.walletId === 'string' &&
    (entry.categoryId === null || typeof entry.categoryId === 'string') &&
    typeof entry.updatedAtMs === 'number' &&
    (entry.titleOverride === undefined || typeof entry.titleOverride === 'string')
  );
}

/** Every remembered merchant for one user, keyed by {@link normalizeMerchantKey}. */
export function readMerchantMemoryMap(userId: string): Record<string, MerchantMemoryEntry> {
  const storage = getLocalStorage();
  if (!storage || !userId) return {};
  try {
    const raw = storage.getItem(memoryKey(userId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, MerchantMemoryEntry> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidEntry(value)) result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

export function lookupMerchantMemory(userId: string, merchant: string): MerchantMemoryEntry | null {
  const key = normalizeMerchantKey(merchant);
  if (!key) return null;
  return readMerchantMemoryMap(userId)[key] ?? null;
}

/** Remembers how a merchant was filed; keeps only the 200 most recently used entries. */
export function rememberMerchantMapping(
  userId: string,
  entry: { merchant: string; categoryId: string | null; walletId: string; titleOverride?: string }
): void {
  const storage = getLocalStorage();
  const key = normalizeMerchantKey(entry.merchant);
  if (!storage || !userId || !key) return;

  try {
    const map = readMerchantMemoryMap(userId);
    const latest = Object.values(map).reduce((max, item) => Math.max(max, item.updatedAtMs), 0);
    const next: MerchantMemoryEntry = {
      merchantKey: key,
      categoryId: entry.categoryId,
      walletId: entry.walletId,
      // Strictly increasing: a burst of approvals in the same millisecond still has an order.
      updatedAtMs: Math.max(Date.now(), latest + 1),
    };
    if (entry.titleOverride) next.titleOverride = entry.titleOverride;
    map[key] = next;

    const pruned = Object.values(map)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, MERCHANT_MEMORY_LIMIT);
    const compact: Record<string, MerchantMemoryEntry> = {};
    for (const item of pruned) compact[item.merchantKey] = item;

    storage.setItem(memoryKey(userId), JSON.stringify(compact));
  } catch {
    // a full or unavailable storage never blocks approving a payment
  }
}

/** Clears one user's memory, or every user's on sign-out / account deletion when `userId` is omitted. */
export function clearMerchantMemory(userId?: string): void {
  const storage = getLocalStorage();
  if (!storage) return;

  try {
    if (userId) {
      storage.removeItem(memoryKey(userId));
      return;
    }
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && key.startsWith(MERCHANT_MEMORY_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // nothing to clear if storage is unavailable
  }
}
