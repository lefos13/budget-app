import type { User, WalletDetailData, WalletSummary } from '@/context/AppContext';

/**
 * Read-only offline cache for the last signed-in session and the last viewed budget.
 *
 * Storage layout (all keys are versioned so an old shape can never be read as the new one):
 * - `aura_offline_last_session_v1` — who was signed in and which budgets they could see, so a
 *   cold native launch with no network can boot straight into the saved session.
 * - `aura_offline_snapshot_v1:<userId>:<walletId>` — the latest snapshot for that budget, so
 *   opening `/` offline always finds the active budget immediately.
 * - `aura_offline_snapshot_v1:<userId>:<walletId>:<month>` — one snapshot per viewed month, so
 *   month navigation works offline for months the user had already visited.
 *
 * Everything here is defensive: storage may be unavailable (private mode, quota, WebView
 * security errors), entries may be corrupt or written by an older app version, and the app
 * must keep running read-only rather than crash. Logout and account deletion purge every key.
 */

export const SNAPSHOT_SCHEMA_VERSION = 1;
export const OFFLINE_SESSION_STORAGE_KEY = 'aura_offline_last_session_v1';
export const OFFLINE_WALLET_SNAPSHOT_PREFIX = 'aura_offline_snapshot_v1:';

export interface OfflineSessionSnapshot {
  version: typeof SNAPSHOT_SCHEMA_VERSION;
  savedAt: string;
  user: User;
  wallets: WalletSummary[];
  activeWalletId: string | null;
}

export interface OfflineWalletSnapshot {
  version: typeof SNAPSHOT_SCHEMA_VERSION;
  savedAt: string;
  userId: string;
  walletId: string;
  /** The calendar month the snapshot was taken for. */
  month: string;
  walletData: WalletDetailData;
}

/** Latest snapshot per budget, or the per-month snapshot when a month is given. */
export function walletSnapshotStorageKey(userId: string, walletId: string, month?: string): string {
  const base = `${OFFLINE_WALLET_SNAPSHOT_PREFIX}${userId}:${walletId}`;
  return month ? `${base}:${month}` : base;
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    // Accessing localStorage can throw when storage is disabled by the browser.
    return null;
  }
}

function readRaw(key: string): string | null {
  const store = getStorage();
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.setItem(key, value);
  } catch {
    // Quota exceeded or storage disabled: the app simply has no cache.
  }
}

function removeRaw(key: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // Nothing to do: a missing cache is not an error.
  }
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUser(value: unknown): value is User {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string' &&
    typeof value.email === 'string'
  );
}

function isWalletSummary(value: unknown): value is WalletSummary {
  return isRecord(value) && typeof value.id === 'string' && value.id.length > 0 && typeof value.name === 'string';
}

function isWalletDetailData(value: unknown): value is WalletDetailData {
  if (!isRecord(value)) return false;
  if (typeof value.month !== 'string') return false;
  if (!isRecord(value.wallet) || typeof value.wallet.id !== 'string' || value.wallet.id.length === 0) return false;
  if (!isRecord(value.metrics)) return false;
  return true;
}

function parseOfflineSession(raw: string | null): OfflineSessionSnapshot | null {
  const data = parseJson(raw);
  if (!isRecord(data)) return null;
  if (data.version !== SNAPSHOT_SCHEMA_VERSION) return null;
  if (typeof data.savedAt !== 'string') return null;
  if (!isUser(data.user)) return null;
  if (!Array.isArray(data.wallets) || !data.wallets.every(isWalletSummary)) return null;
  if (data.activeWalletId !== null && typeof data.activeWalletId !== 'string') return null;

  return {
    version: SNAPSHOT_SCHEMA_VERSION,
    savedAt: data.savedAt,
    user: data.user,
    wallets: data.wallets,
    activeWalletId: data.activeWalletId ?? null,
  };
}

function parseOfflineWalletSnapshot(
  raw: string | null,
  expectedUserId: string,
  expectedWalletId: string
): OfflineWalletSnapshot | null {
  const data = parseJson(raw);
  if (!isRecord(data)) return null;
  if (data.version !== SNAPSHOT_SCHEMA_VERSION) return null;
  if (typeof data.savedAt !== 'string') return null;
  if (typeof data.userId !== 'string' || data.userId !== expectedUserId) return null;
  if (typeof data.walletId !== 'string' || data.walletId !== expectedWalletId) return null;
  if (typeof data.month !== 'string') return null;
  if (!isWalletDetailData(data.walletData)) return null;
  if (data.walletData.wallet.id !== expectedWalletId) return null;

  return {
    version: SNAPSHOT_SCHEMA_VERSION,
    savedAt: data.savedAt,
    userId: data.userId,
    walletId: data.walletId,
    month: data.month,
    walletData: data.walletData,
  };
}

/** Store the session needed to boot the app read-only on a cold offline launch. */
export function saveOfflineSession(session: {
  user: User;
  wallets: WalletSummary[];
  activeWalletId: string | null;
}): void {
  if (!session || !isUser(session.user) || !Array.isArray(session.wallets)) return;
  const snapshot: OfflineSessionSnapshot = {
    version: SNAPSHOT_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    user: session.user,
    wallets: session.wallets.filter(isWalletSummary),
    activeWalletId: session.activeWalletId ?? null,
  };
  writeRaw(OFFLINE_SESSION_STORAGE_KEY, JSON.stringify(snapshot));
}

export function readOfflineSession(): OfflineSessionSnapshot | null {
  return parseOfflineSession(readRaw(OFFLINE_SESSION_STORAGE_KEY));
}

/**
 * Save a budget snapshot both as the latest snapshot for the budget and under its month, so
 * `/` can find the active budget immediately and previously viewed months stay navigable.
 */
export function saveWalletSnapshot(userId: string, walletData: WalletDetailData): void {
  if (!userId) return;
  const walletId = walletData?.wallet?.id;
  const month = walletData?.month;
  if (!walletId || !month) return;

  const snapshot: OfflineWalletSnapshot = {
    version: SNAPSHOT_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    userId,
    walletId,
    month,
    walletData,
  };
  const serialized = JSON.stringify(snapshot);
  writeRaw(walletSnapshotStorageKey(userId, walletId), serialized);
  writeRaw(walletSnapshotStorageKey(userId, walletId, month), serialized);
}

/**
 * Read the snapshot for a budget. A snapshot for `preferredMonth` wins; otherwise (or when that
 * month was never visited) the latest snapshot for the budget is returned, so an offline user
 * still sees the most recent figures instead of an empty screen.
 */
export function readWalletSnapshot(
  userId: string,
  walletId: string,
  preferredMonth?: string
): OfflineWalletSnapshot | null {
  if (!userId || !walletId) return null;

  if (preferredMonth) {
    const forMonth = parseOfflineWalletSnapshot(
      readRaw(walletSnapshotStorageKey(userId, walletId, preferredMonth)),
      userId,
      walletId
    );
    if (forMonth && forMonth.month === preferredMonth) return forMonth;
  }

  return parseOfflineWalletSnapshot(readRaw(walletSnapshotStorageKey(userId, walletId)), userId, walletId);
}

/** Remove the cached session and every per-user/per-wallet snapshot (logout, account deletion). */
export function clearAllOfflineSnapshots(): void {
  removeRaw(OFFLINE_SESSION_STORAGE_KEY);

  const store = getStorage();
  if (!store) return;

  const keys: string[] = [];
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && key.startsWith(OFFLINE_WALLET_SNAPSHOT_PREFIX)) keys.push(key);
    }
  } catch {
    return;
  }
  // Collect first, then remove: deleting while iterating by index skips entries.
  for (const key of keys) removeRaw(key);
}

const NETWORK_ERROR_PATTERN =
  /Failed to fetch|NetworkError|Network request failed|Load failed|fetch failed|The Internet connection appears to be offline|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|ERR_CONNECTION/i;

/**
 * True for a genuine transport failure — the request never reached the server. A parsed HTTP
 * response (401, 403, 404, 500...) is not a network error: the server answered, and the app must
 * treat it as an API error instead of falling back to an offline snapshot.
 */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;

  if (err instanceof TypeError) return true;

  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return err.name === 'NetworkError';
  }

  if (err instanceof Error) {
    return NETWORK_ERROR_PATTERN.test(err.name) || NETWORK_ERROR_PATTERN.test(err.message);
  }

  if (typeof err === 'string') return NETWORK_ERROR_PATTERN.test(err);

  return false;
}

/**
 * Boot the cached session only when the connection genuinely failed and there is a session to
 * boot from. Without a cache there is nothing to boot: the UI shows the offline empty state.
 */
export function shouldBootOfflineSnapshot(input: {
  navigatorOnline: boolean;
  networkError: boolean;
  hasCachedSession: boolean;
}): boolean {
  if (input.navigatorOnline && !input.networkError) return false;
  return input.hasCachedSession;
}

/** Short date + time for "updated at" copy; an invalid or missing value renders nothing. */
export function formatSnapshotTimestamp(isoString: string, locale: string, now: Date = new Date()): string {
  if (typeof isoString !== 'string' || isoString.trim() === '') return '';
  const time = Date.parse(isoString);
  if (Number.isNaN(time)) return '';
  try {
    const date = new Date(time);
    const isGreek = (locale || 'en').toLowerCase().startsWith('el');
    const tag = isGreek ? 'el-GR' : 'en-GB';
    const timeStr = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    if (sameDay) return `${isGreek ? 'σήμερα' : 'today'}, ${timeStr}`;
    const dayMonth = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short' }).format(date);
    return `${dayMonth}, ${timeStr}`;
  } catch {
    return '';
  }
}
