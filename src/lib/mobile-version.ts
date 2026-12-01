import type { NativeBuildInfo } from './native-bridge';

/**
 * Two-tier app update policy (issue #24).
 *
 * The server publishes a per-platform window:
 * - below `minVersionCode` the shell is blocked (FORCE),
 * - below `latestVersionCode` it is nudged with a dismissible banner (SOFT),
 * - otherwise the app keeps working (OK).
 *
 * Everything degrades to OK on the web, on unknown build info and on a malformed
 * server payload: an update check must never lock a working client out by accident.
 */

export const DEFAULT_ANDROID_STORE_URL =
  'https://play.google.com/store/apps/details?id=gr.lnf.budget';

export const DISMISSED_UPDATE_STORAGE_KEY = 'aura_dismissed_update_version_code';

export interface MobilePlatformVersionPolicy {
  minVersionCode: number;
  latestVersionCode: number;
  storeUrl: string;
}

export interface MobileVersionResponse {
  android: MobilePlatformVersionPolicy;
  ios: MobilePlatformVersionPolicy;
  message: {
    en?: string;
    el?: string;
  };
  forceMessage: {
    en?: string;
    el?: string;
  };
}

export type AppUpdateStatus = 'OK' | 'SOFT' | 'FORCE';

export interface AppVersionEvaluation {
  status: AppUpdateStatus;
  platform: 'android' | 'ios' | 'web';
  installedVersionCode: number;
  installedVersionName: string;
  minVersionCode: number;
  latestVersionCode: number;
  storeUrl: string;
  messageEn?: string;
  messageEl?: string;
  forceMessageEn?: string;
  forceMessageEl?: string;
}

const DEFAULT_VERSION_CODE = 1;
const SAFE_STORE_PROTOCOLS = new Set(['https:', 'http:', 'market:']);

function parsePositiveVersionCode(value: string | undefined): number {
  if (typeof value !== 'string') return DEFAULT_VERSION_CODE;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_VERSION_CODE;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return DEFAULT_VERSION_CODE;
  return parsed;
}

function parseStoreUrl(value: string | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  try {
    const url = new URL(trimmed);
    return SAFE_STORE_PROTOCOLS.has(url.protocol) ? trimmed : fallback;
  } catch {
    return fallback;
  }
}

function parseOptionalMessage(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function parseMobileVersionConfig(
  env: Record<string, string | undefined>
): MobileVersionResponse {
  const androidMin = parsePositiveVersionCode(env.MOBILE_ANDROID_MIN_VERSION_CODE);
  const androidLatest = Math.max(
    androidMin,
    parsePositiveVersionCode(env.MOBILE_ANDROID_LATEST_VERSION_CODE)
  );
  const iosMin = parsePositiveVersionCode(env.MOBILE_IOS_MIN_VERSION_CODE);
  const iosLatest = Math.max(
    iosMin,
    parsePositiveVersionCode(env.MOBILE_IOS_LATEST_VERSION_CODE)
  );

  const message: MobileVersionResponse['message'] = {};
  const messageEn = parseOptionalMessage(env.MOBILE_UPDATE_MESSAGE_EN);
  const messageEl = parseOptionalMessage(env.MOBILE_UPDATE_MESSAGE_EL);
  if (messageEn) message.en = messageEn;
  if (messageEl) message.el = messageEl;

  const forceMessage: MobileVersionResponse['forceMessage'] = {};
  const forceMessageEn = parseOptionalMessage(env.MOBILE_FORCE_UPDATE_MESSAGE_EN);
  const forceMessageEl = parseOptionalMessage(env.MOBILE_FORCE_UPDATE_MESSAGE_EL);
  if (forceMessageEn) forceMessage.en = forceMessageEn;
  if (forceMessageEl) forceMessage.el = forceMessageEl;

  return {
    android: {
      minVersionCode: androidMin,
      latestVersionCode: androidLatest,
      storeUrl: parseStoreUrl(env.MOBILE_ANDROID_STORE_URL, DEFAULT_ANDROID_STORE_URL),
    },
    ios: {
      minVersionCode: iosMin,
      latestVersionCode: iosLatest,
      storeUrl: typeof env.MOBILE_IOS_STORE_URL === 'string' ? env.MOBILE_IOS_STORE_URL.trim() : '',
    },
    message,
    forceMessage,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveVersionCode(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function baseEvaluation(buildInfo: NativeBuildInfo): AppVersionEvaluation {
  return {
    status: 'OK',
    platform: buildInfo.platform,
    installedVersionCode: Number.isSafeInteger(buildInfo.versionCode) ? buildInfo.versionCode : 0,
    installedVersionName: typeof buildInfo.versionName === 'string' ? buildInfo.versionName : '',
    minVersionCode: 0,
    latestVersionCode: 0,
    storeUrl: '',
  };
}

export function evaluateAppVersionPolicy(
  buildInfo: NativeBuildInfo,
  payload: unknown
): AppVersionEvaluation {
  const fallback = baseEvaluation(buildInfo);

  if (!buildInfo || buildInfo.platform === 'web') return fallback;
  if (!Number.isSafeInteger(buildInfo.versionCode) || buildInfo.versionCode <= 0) return fallback;
  if (!isRecord(payload)) return fallback;

  const platform = buildInfo.platform;
  const platformBlock = payload[platform];
  if (!isRecord(platformBlock)) return fallback;

  const { minVersionCode, latestVersionCode } = platformBlock;
  if (!isPositiveVersionCode(minVersionCode) || !isPositiveVersionCode(latestVersionCode)) {
    return fallback;
  }

  const effectiveLatest = Math.max(minVersionCode, latestVersionCode);
  const installed = buildInfo.versionCode;

  let status: AppUpdateStatus = 'OK';
  if (installed < minVersionCode) status = 'FORCE';
  else if (installed < effectiveLatest) status = 'SOFT';

  const message = isRecord(payload.message) ? payload.message : {};
  const forceMessage = isRecord(payload.forceMessage) ? payload.forceMessage : {};

  return {
    status,
    platform,
    installedVersionCode: installed,
    installedVersionName:
      typeof buildInfo.versionName === 'string' ? buildInfo.versionName : '',
    minVersionCode,
    latestVersionCode: effectiveLatest,
    storeUrl: typeof platformBlock.storeUrl === 'string' ? platformBlock.storeUrl.trim() : '',
    messageEn: optionalString(message.en),
    messageEl: optionalString(message.el),
    forceMessageEn: optionalString(forceMessage.en),
    forceMessageEl: optionalString(forceMessage.el),
  };
}

/** True only when the dismissed version still matches the currently published latest. */
export function isSoftUpdateDismissed(latestVersionCode: number): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem(DISMISSED_UPDATE_STORAGE_KEY);
    if (stored === null) return false;
    const parsed = Number.parseInt(stored, 10);
    return Number.isSafeInteger(parsed) && parsed === latestVersionCode;
  } catch {
    return false;
  }
}

/** Remember the dismissed latest version; bumping the server policy shows the banner again. */
export function dismissSoftUpdate(latestVersionCode: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISMISSED_UPDATE_STORAGE_KEY, String(latestVersionCode));
  } catch {
    // Storage may be unavailable (private mode); the banner simply reappears next launch.
  }
}
