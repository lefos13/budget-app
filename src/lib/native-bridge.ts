'use client';

import { useSyncExternalStore } from 'react';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { copyToClipboard } from './clipboard';
import { defaultAllowedPackages, type PaymentCaptureStatus } from './payment-capture';
import { normalizeRfCode } from './rf-code';

/**
 * The one typed seam between the bundled Capacitor shell and the web app.
 *
 * Everything here is safe on the web: `isNativeShell()` is false, the plugin calls become
 * no-ops and the session token falls back to `localStorage`. Inside the real Android shell the
 * token lives in the Android Keystore through `AuraSecureStorage`, and Back / deep links /
 * status bar / splash are driven by native plugins.
 */

export type NativePlatform = 'android' | 'ios' | 'web';
export type NativeFlavor = 'play' | 'full' | 'web';

export interface NativeBuildInfo {
  versionName: string;
  versionCode: number;
  flavor: NativeFlavor;
  platform: NativePlatform;
}

export type BiometricAvailabilityReason =
  | 'ok'
  | 'no_hardware'
  | 'hw_unavailable'
  | 'none_enrolled'
  | 'security_update_required'
  | 'unsupported';

export interface BiometricAvailability {
  available: boolean;
  biometryType: 'biometric' | 'none';
  reason: BiometricAvailabilityReason;
}

export type BiometricPromptOutcome =
  | 'authenticated'
  | 'cancelled'
  | 'lockout'
  | 'not_enrolled'
  | 'failed'
  | 'error';

export interface BiometricPromptResult {
  authenticated: boolean;
  errorCode?: number;
  reason?: Exclude<BiometricPromptOutcome, 'authenticated'>;
}

export type AppUpdateMode = 'IMMEDIATE' | 'FLEXIBLE';

export interface StartNativeAppUpdateResult {
  method: 'play_in_app' | 'store_intent' | 'web_link';
  started: boolean;
}

/** Optional localized chrome for the native RF scanner (title, hint, close and torch labels). */
export interface RfScanUiCopy {
  title?: string;
  hint?: string;
  cancelLabel?: string;
  torchLabel?: string;
}

export type RfScanStatus = 'scanned' | 'cancelled' | 'permission_denied';

export interface RfScanResult {
  status: RfScanStatus;
  /** Normalized 25-character ISO 11649 code, when a scan succeeded. */
  rfCode?: string;
  /** The barcode payload or OCR text the code was read from. */
  rawText?: string;
  source?: 'barcode' | 'ocr';
  /** The billed amount stated by the same payload, when present. */
  amount?: number;
  /** True when Android will not show the camera prompt again without a Settings change. */
  permanentlyDenied?: boolean;
}

export interface BankLaunchResult {
  launched: boolean;
  copiedToClipboard: boolean;
}

/** One payment captured by the native shell's notification listener / iOS shortcut. */
export interface NativeDetectedPayment {
  id: string;
  amount: number;
  currency?: string;
  merchant: string;
  sourceApp: string;
  sourcePackage?: string;
  capturedAtMs: number;
  captureSource?: 'android_notification' | 'ios_shortcut' | 'mock';
  rawSummary?: string;
}

/** Playwright (and manual dev) hook: pretends the browser is the native shell. */
export interface NativeMockState {
  platform?: 'android' | 'ios';
  flavor?: NativeFlavor;
  versionName?: string;
  versionCode?: number;
  biometric?: {
    available: boolean;
    reason?: BiometricAvailabilityReason;
    nextOutcome?: BiometricPromptOutcome | BiometricPromptOutcome[];
    backgroundGraceMs?: number;
  };
  appUpdate?: {
    startUpdateMethod?: 'play_in_app' | 'store_intent';
    flexibleDownloaded?: boolean;
  };
  rfScanner?: {
    nextResult?: RfScanResult | RfScanResult[];
  };
  bankLauncher?: {
    installedPackages?: string[];
    launchSucceeds?: boolean;
  };
  /** Pending payments the mock native shell captured (drives the inbox in Playwright). */
  paymentInbox?: {
    items?: NativeDetectedPayment[];
  };
  /** On-device notification capture settings (only meaningful with `flavor: 'full'`). */
  paymentCapture?: {
    supported?: boolean;
    permissionGranted?: boolean;
    enabled?: boolean;
    disclosureAccepted?: boolean;
    allowedPackages?: string[];
    installedPackages?: string[];
  };
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

declare global {
  interface Window {
    __AURA_NATIVE_MOCK__?: NativeMockState;
    __AURA_LAST_UPDATE_CALL__?: { mode: AppUpdateMode; storeUrl: string };
    __AURA_LAST_BANK_LAUNCH__?: {
      packageName: string | null;
      rfCode: string;
      launched: boolean;
      copiedToClipboard: boolean;
      bankId?: string | null;
    };
    /** Timestamp of the last mock Notification Access settings launch (Playwright hook). */
    __AURA_LAST_NOTIFICATION_SETTINGS_OPENED__?: number;
    Capacitor?: CapacitorGlobal;
  }
}

/** Key shared with the native `AuraSecureStorage` plugin and the legacy web fallback. */
export const NATIVE_TOKEN_STORAGE_KEY = 'aura_mobile_session_token';

export const ANDROID_PACKAGE_NAME = 'gr.lnf.budget';

const WEB_BUILD_INFO: NativeBuildInfo = {
  versionName: '0.1.0',
  versionCode: 0,
  flavor: 'web',
  platform: 'web',
};

interface AuraSecureStoragePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

interface AuraShellPlugin {
  getBuildInfo(): Promise<NativeBuildInfo>;
}

interface AuraBiometricPlugin {
  isAvailable(): Promise<BiometricAvailability>;
  authenticate(options: {
    title: string;
    subtitle?: string;
    negativeButtonText: string;
  }): Promise<BiometricPromptResult>;
}

interface AuraAppUpdatePlugin {
  startUpdate(options: {
    mode: AppUpdateMode;
    storeUrl: string;
  }): Promise<StartNativeAppUpdateResult>;
  completeFlexibleUpdate(): Promise<void>;
  addListener(
    eventName: 'flexibleUpdateDownloaded',
    listener: () => void
  ): Promise<PluginListenerHandle>;
}

interface AuraRfScannerPlugin {
  scan(options: RfScanUiCopy): Promise<RfScanResult>;
}

interface AuraBankLauncherPlugin {
  listInstalledBanks(options: { packages: string[] }): Promise<{ installedPackages?: string[] }>;
  launchBank(options: {
    packageName?: string | null;
    rfCode?: string;
  }): Promise<BankLaunchResult>;
}

/**
 * The `full`-flavor payment inbox contract. The Android notification listener ships in a later
 * wave; registering the plugin name now means the app can talk to it as soon as it exists, and a
 * missing implementation degrades to an empty inbox (the adapter catches the plugin's rejection).
 */
export interface AuraPaymentInboxPlugin {
  listPending(): Promise<NativeDetectedPayment[] | { items: NativeDetectedPayment[] }>;
  markResolved(options: { ids: string[] }): Promise<void>;
  getCaptureStatus(): Promise<PaymentCaptureStatus>;
  setCaptureConfig(options: {
    enabled?: boolean;
    disclosureAccepted?: boolean;
    allowedPackages?: string[];
  }): Promise<PaymentCaptureStatus>;
  openNotificationAccessSettings(): Promise<{ opened: boolean }>;
  addListener(eventName: 'inboxChanged', listener: () => void): Promise<PluginListenerHandle>;
}

const AuraSecureStorage = registerPlugin<AuraSecureStoragePlugin>('AuraSecureStorage');
const AuraShell = registerPlugin<AuraShellPlugin>('AuraShell');
const AuraBiometric = registerPlugin<AuraBiometricPlugin>('AuraBiometric');
const AuraAppUpdate = registerPlugin<AuraAppUpdatePlugin>('AuraAppUpdate');
const AuraRfScanner = registerPlugin<AuraRfScannerPlugin>('RfScanner');
const AuraBankLauncher = registerPlugin<AuraBankLauncherPlugin>('BankLauncher');
export const AuraPaymentInbox = registerPlugin<AuraPaymentInboxPlugin>('AuraPaymentInbox');

function capacitorGlobal(): CapacitorGlobal | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  return (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** True only when a real Capacitor bridge is present (not the build flag or the mock hook). */
export function isNativePluginAvailable(): boolean {
  const capacitor = capacitorGlobal();
  try {
    return capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/**
 * True inside the bundled mobile shell: build-time flag, Playwright mock, or a real
 * Capacitor runtime. The build flag is constant, so it is also the SSR snapshot.
 */
export function isNativeShell(): boolean {
  if (process.env.NEXT_PUBLIC_MOBILE_SHELL === 'true') return true;
  if (typeof window === 'undefined') return false;
  if (window.__AURA_NATIVE_MOCK__) return true;
  return isNativePluginAvailable();
}

const emptySubscribe = () => () => {};

/**
 * React view of {@link isNativeShell}. The server snapshot is the build flag so hydration
 * never mismatches; the client snapshot re-reads the live runtime state.
 */
export function useIsNativeShell(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => isNativeShell(),
    () => process.env.NEXT_PUBLIC_MOBILE_SHELL === 'true'
  );
}

export function getNativePlatform(): NativePlatform {
  if (typeof window === 'undefined') return 'web';
  const mock = window.__AURA_NATIVE_MOCK__;
  if (mock?.platform) return mock.platform;
  if (isNativePluginAvailable()) {
    try {
      const platform = capacitorGlobal()?.getPlatform?.();
      if (platform === 'android' || platform === 'ios') return platform;
    } catch {
      // fall through to web
    }
  }
  return 'web';
}

async function readLegacyToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(NATIVE_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function removeLegacyToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(NATIVE_TOKEN_STORAGE_KEY);
  } catch {
    // storage may be unavailable
  }
}

/**
 * Read the Bearer token. Real native builds go through Android Keystore; everything else
 * (browser dev, Playwright mock) falls back to `localStorage` so the web flow is unchanged.
 */
export async function readNativeSessionToken(): Promise<string | null> {
  if (isNativePluginAvailable()) {
    try {
      const result = await AuraSecureStorage.get({ key: NATIVE_TOKEN_STORAGE_KEY });
      // A native build must never keep a plaintext token in WebView storage.
      removeLegacyToken();
      return result?.value ?? null;
    } catch {
      // Keystore invalidation: fall through to the legacy value so the user can re-login cleanly.
    }
  }
  return readLegacyToken();
}

/** Write (or clear) the Bearer token, preferring the native Keystore when available. */
export async function writeNativeSessionToken(token: string | null): Promise<void> {
  if (isNativePluginAvailable()) {
    try {
      if (token) {
        await AuraSecureStorage.set({ key: NATIVE_TOKEN_STORAGE_KEY, value: token });
      } else {
        await AuraSecureStorage.remove({ key: NATIVE_TOKEN_STORAGE_KEY });
      }
      removeLegacyToken();
      return;
    } catch {
      // Fall through to localStorage so a broken Keystore never locks the user out.
    }
  }
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(NATIVE_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(NATIVE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Storage can be unavailable (private mode); the app still works with cookies on web.
  }
}

/** Version/flavor/platform, from the native shell, the mock hook, or web defaults. */
export async function getAppBuildInfo(): Promise<NativeBuildInfo> {
  if (typeof window === 'undefined') return { ...WEB_BUILD_INFO };
  const mock = window.__AURA_NATIVE_MOCK__;
  if (mock) {
    return {
      versionName: mock.versionName ?? WEB_BUILD_INFO.versionName,
      versionCode: mock.versionCode ?? WEB_BUILD_INFO.versionCode,
      flavor: mock.flavor ?? 'web',
      platform: mock.platform ?? getNativePlatform(),
    };
  }
  if (isNativePluginAvailable()) {
    try {
      const info = await AuraShell.getBuildInfo();
      return {
        versionName: info?.versionName ?? WEB_BUILD_INFO.versionName,
        versionCode: info?.versionCode ?? WEB_BUILD_INFO.versionCode,
        flavor: info?.flavor ?? 'play',
        platform: info?.platform ?? getNativePlatform(),
      };
    } catch {
      // fall through to web defaults
    }
  }
  return { ...WEB_BUILD_INFO };
}

const SAFE_STORE_PROTOCOLS = new Set(['https:', 'http:', 'market:']);

/** Only web/market links may ever be handed to the OS from the update UI. */
export function isSafeStoreUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    return SAFE_STORE_PROTOCOLS.has(new URL(trimmed).protocol);
  } catch {
    return false;
  }
}

/**
 * Ask the native shell to start a Play in-app update, falling back to the store.
 *
 * Web, unsafe URLs and missing plugins never open anything unexpected: they resolve
 * with `web_link` / `started: false` and the UI can explain what to do.
 */
export async function startNativeAppUpdate(options: {
  mode: AppUpdateMode;
  storeUrl: string;
}): Promise<StartNativeAppUpdateResult> {
  if (!isSafeStoreUrl(options.storeUrl)) return { method: 'web_link', started: false };

  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    window.__AURA_LAST_UPDATE_CALL__ = { mode: options.mode, storeUrl: options.storeUrl };
    return {
      method: window.__AURA_NATIVE_MOCK__.appUpdate?.startUpdateMethod ?? 'play_in_app',
      started: true,
    };
  }

  if (isNativePluginAvailable()) {
    try {
      return await AuraAppUpdate.startUpdate(options);
    } catch {
      const opened =
        typeof window !== 'undefined'
          ? !!window.open(options.storeUrl, '_blank', 'noopener,noreferrer')
          : false;
      return { method: 'store_intent', started: opened };
    }
  }

  return { method: 'web_link', started: false };
}

/** Restart a downloaded flexible update. No-op on the web and in the mock shell. */
export async function completeFlexibleAppUpdate(): Promise<void> {
  if (!isNativePluginAvailable()) return;
  try {
    await AuraAppUpdate.completeFlexibleUpdate();
  } catch {
    // The update may already be installing; never surface this as a user-facing error.
  }
}

/**
 * Notify when a flexible update finished downloading. Native listeners are paired with a
 * DOM event (`aura:native-flexible-downloaded`) so Playwright can drive the same state.
 */
export function registerFlexibleUpdateDownloadedHandler(onDownloaded: () => void): () => void {
  let removed = false;
  let handle: PluginListenerHandle | null = null;

  if (isNativePluginAvailable()) {
    AuraAppUpdate.addListener('flexibleUpdateDownloaded', () => onDownloaded())
      .then((listener) => {
        if (removed) {
          void listener.remove();
          return;
        }
        handle = listener;
      })
      .catch(() => {});
  }

  const onMockEvent = () => onDownloaded();
  if (typeof window !== 'undefined') {
    window.addEventListener('aura:native-flexible-downloaded', onMockEvent);
  }

  return () => {
    removed = true;
    void handle?.remove();
    handle = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('aura:native-flexible-downloaded', onMockEvent);
    }
  };
}

/** Hide the launch splash once auth has resolved. No-op on the web. */
export async function hideNativeSplash(): Promise<void> {
  if (!isNativePluginAvailable()) return;
  try {
    await SplashScreen.hide();
  } catch {
    // the splash is already gone or the plugin is unavailable
  }
}

/** Edge-to-edge status bar with icons that follow the active theme. */
export async function configureNativeStatusBar(isDark: boolean): Promise<void> {
  if (!isNativePluginAvailable()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
  } catch {
    // StatusBar is best-effort; never block the app on it.
  }
}

/**
 * Whether this device has an enrolled biometric credential the app may use.
 *
 * The Playwright mock answers first so the native lock flow is testable in a browser; a real
 * Capacitor runtime goes through `AuraBiometric`. Every failure degrades to "unsupported"
 * rather than throwing, so the app can always fall back to the password.
 */
export async function checkBiometricAvailability(): Promise<BiometricAvailability> {
  if (typeof window !== 'undefined') {
    const mock = window.__AURA_NATIVE_MOCK__?.biometric;
    if (mock) {
      const available = Boolean(mock.available);
      return {
        available,
        biometryType: available ? 'biometric' : 'none',
        reason: mock.reason ?? (available ? 'ok' : 'unsupported'),
      };
    }
  }

  if (isNativePluginAvailable()) {
    try {
      const result = await AuraBiometric.isAvailable();
      const available = result?.available === true;
      return {
        available,
        biometryType: available ? 'biometric' : 'none',
        reason: result?.reason ?? (available ? 'ok' : 'unsupported'),
      };
    } catch {
      return { available: false, biometryType: 'none', reason: 'unsupported' };
    }
  }

  return { available: false, biometryType: 'none', reason: 'unsupported' };
}

/**
 * Show the system biometric prompt. Never rejects: a missing bridge, a broken plugin and a
 * dismissed sheet all come back as `{ authenticated: false }` so the caller can stay locked.
 */
export async function authenticateWithBiometrics(options: {
  title: string;
  subtitle?: string;
  negativeButtonText: string;
}): Promise<BiometricPromptResult> {
  if (typeof window !== 'undefined') {
    const mock = window.__AURA_NATIVE_MOCK__?.biometric;
    if (mock) {
      const next = mock.nextOutcome;
      let outcome: BiometricPromptOutcome = 'authenticated';
      if (Array.isArray(next)) {
        if (next.length > 1) {
          outcome = next.shift() ?? 'authenticated';
        } else {
          outcome = next[0] ?? 'authenticated';
        }
      } else if (next) {
        outcome = next;
      }
      return outcome === 'authenticated'
        ? { authenticated: true }
        : { authenticated: false, reason: outcome };
    }
  }

  if (isNativePluginAvailable()) {
    try {
      const result = await AuraBiometric.authenticate(options);
      if (result?.authenticated === true) return { authenticated: true };
      return {
        authenticated: false,
        errorCode: result?.errorCode,
        reason: result?.reason ?? 'error',
      };
    } catch {
      return { authenticated: false, reason: 'error' };
    }
  }

  return { authenticated: false, reason: 'error' };
}

/**
 * Subscribe to foreground/background changes. Real native builds use Capacitor's
 * `appStateChange`; mock mode (and the static shell) also listens to the
 * `aura:native-app-state` DOM event and `visibilitychange`, so a test can drive the
 * resume lock deterministically.
 */
export function registerAppStateChangeHandler(onChange: (isActive: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const cleanups: Array<() => void> = [];

  if (isNativePluginAvailable()) {
    let removed = false;
    let remove: (() => void) | null = null;

    CapacitorApp.addListener('appStateChange', ({ isActive }) => onChange(isActive))
      .then((handle) => {
        if (removed) {
          void handle.remove();
          return;
        }
        remove = () => void handle.remove();
      })
      .catch(() => {});

    cleanups.push(() => {
      removed = true;
      remove?.();
      remove = null;
    });
  }

  if (window.__AURA_NATIVE_MOCK__ || isNativeShell()) {
    const onNativeState = (event: Event) => {
      const detail = (event as CustomEvent<{ isActive?: boolean }>).detail;
      if (typeof detail?.isActive === 'boolean') onChange(detail.isActive);
    };
    window.addEventListener('aura:native-app-state', onNativeState);
    cleanups.push(() => window.removeEventListener('aura:native-app-state', onNativeState));

    if (typeof document !== 'undefined') {
      const onVisibilityChange = () => onChange(!document.hidden);
      document.addEventListener('visibilitychange', onVisibilityChange);
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibilityChange));
    }
  }

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

/** Subscribe to the Android hardware Back button. Returns an unsubscribe function. */
export function registerBackButtonHandler(onBack: () => void): () => void {
  if (!isNativePluginAvailable()) return () => {};

  let removed = false;
  let remove: (() => void) | null = null;

  CapacitorApp.addListener('backButton', () => onBack())
    .then((handle) => {
      if (removed) {
        void handle.remove();
        return;
      }
      remove = () => void handle.remove();
    })
    .catch(() => {});

  return () => {
    removed = true;
    remove?.();
    remove = null;
  };
}

/** Minimize the app (Android) or leave it; used when Back reaches the root screen. */
export async function exitOrMinimizeApp(): Promise<void> {
  if (!isNativePluginAvailable()) return;
  try {
    await CapacitorApp.minimizeApp();
  } catch {
    try {
      await CapacitorApp.exitApp();
    } catch {
      // nothing else to do
    }
  }
}

/**
 * Subscribe to App Links / universal links. Also checks the launch URL once, because a cold
 * start hands the URL over through `getLaunchUrl()` rather than an event.
 */
export function registerAppUrlOpenHandler(onUrl: (url: string) => void): () => void {
  if (!isNativePluginAvailable()) return () => {};

  let removed = false;
  let remove: (() => void) | null = null;

  CapacitorApp.addListener('appUrlOpen', (event) => {
    if (event?.url) onUrl(event.url);
  })
    .then((handle) => {
      if (removed) {
        void handle.remove();
        return;
      }
      remove = () => void handle.remove();
    })
    .catch(() => {});

  void CapacitorApp.getLaunchUrl()
    .then((launch) => {
      if (!removed && launch?.url) onUrl(launch.url);
    })
    .catch(() => {});

  return () => {
    removed = true;
    remove?.();
    remove = null;
  };
}

const ALLOWED_DEEP_LINK_HOSTS = new Set(['budget.lnf.gr', 'localhost', '127.0.0.1']);

const STATIC_DEEP_LINK_PATHS = new Set([
  '/privacy',
  '/delete-account',
  '/payments',
  '/expenses',
  '/savings',
  '/profile',
  '/wallet',
]);

/**
 * Map an App Link to an in-app path, or `null` when it is unknown or unsafe.
 *
 * `/invite/<code>` becomes `/invite?code=<code>` (the static export cannot prerender a dynamic
 * route), keeping any query parameters such as `join=1`. Only known paths on trusted hosts pass;
 * `//`, backslashes and traversal are rejected.
 */
export function mapDeepLinkToAppPath(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes('\\')) return null;

  // Reject traversal before `new URL` normalises it away (`/invite/..` becomes `/`).
  const rawPath = trimmed.split(/[?#]/)[0];
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decodedPath.includes('\\')) return null;
  if (decodedPath.split('/').some((segment) => segment === '.' || segment === '..')) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!ALLOWED_DEEP_LINK_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (!url.pathname.startsWith('/') || url.pathname.startsWith('//')) return null;

  const pathname =
    url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') || '/' : url.pathname;

  const withQuery = (path: string, overrides?: Record<string, string | null>): string => {
    const params = new URLSearchParams(url.search);
    if (overrides) {
      for (const [key, value] of Object.entries(overrides)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
      }
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path;
  };

  if (pathname === '/invite' || pathname.startsWith('/invite/')) {
    let code = pathname.startsWith('/invite/') ? pathname.slice('/invite/'.length) : '';
    if (code) {
      try {
        code = decodeURIComponent(code);
      } catch {
        return null;
      }
      if (
        !code ||
        code === '.' ||
        code === '..' ||
        code.includes('/') ||
        code.includes('\\') ||
        code.includes('..')
      ) {
        return null;
      }
    }
    if (!code) code = url.searchParams.get('code') ?? '';
    if (!code) return null;
    const params = new URLSearchParams(url.search);
    params.delete('code');
    const rest = params.toString();
    return `/invite?code=${encodeURIComponent(code)}${rest ? `&${rest}` : ''}`;
  }

  if (pathname === '/reset-password') return withQuery('/reset-password');
  if (pathname === '/') return '/';
  if (STATIC_DEEP_LINK_PATHS.has(pathname)) return withQuery(pathname);

  return null;
}

function mockRfScanResult(): RfScanResult {
  if (typeof window === 'undefined') return { status: 'cancelled' };
  const scanner = window.__AURA_NATIVE_MOCK__?.rfScanner;
  const next = scanner?.nextResult;
  if (Array.isArray(next)) {
    return next.length > 1 ? { ...(next.shift() ?? { status: 'cancelled' }) } : { ...(next[0] ?? { status: 'cancelled' }) };
  }
  return next ? { ...next } : { status: 'cancelled' };
}

/**
 * Open the on-device RF scanner (barcode + OCR). Mock mode answers from
 * `__AURA_NATIVE_MOCK__.rfScanner`; a web browser (or a broken bridge) resolves `cancelled`
 * instead of throwing. The optional copy is so the native chrome matches the active language.
 */
export async function scanRfCode(uiCopy: RfScanUiCopy = {}): Promise<RfScanResult> {
  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    return mockRfScanResult();
  }

  if (isNativePluginAvailable()) {
    try {
      const result = await AuraRfScanner.scan(uiCopy);
      if (result && typeof result.status === 'string') return result;
    } catch {
      // A scanner failure is never a crash: the field stays editable.
    }
  }

  return { status: 'cancelled' };
}

/** Installed packages among the catalog's banking apps; empty on the web and in a bare mock. */
export async function listInstalledBanks(packages: string[]): Promise<string[]> {
  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    return [...(window.__AURA_NATIVE_MOCK__.bankLauncher?.installedPackages ?? [])];
  }

  if (isNativePluginAvailable()) {
    try {
      const result = await AuraBankLauncher.listInstalledBanks({ packages });
      return [...(result?.installedPackages ?? [])];
    } catch {
      return [];
    }
  }

  return [];
}

/**
 * Copy the normalized RF code and open a banking app (or record the copy-only fallback).
 *
 * Mock and web modes still write the clipboard, so the UI's "copied" feedback is honest
 * everywhere. The last attempt is stored on `window.__AURA_LAST_BANK_LAUNCH__` for Playwright.
 */
export async function launchBankApp(options: {
  packageName?: string | null;
  rfCode: string;
  bankId?: string | null;
}): Promise<BankLaunchResult> {
  const rfCode = normalizeRfCode(options.rfCode ?? '');
  const packageName = options.packageName ?? null;
  const record = (result: BankLaunchResult): BankLaunchResult => {
    if (typeof window !== 'undefined') {
      window.__AURA_LAST_BANK_LAUNCH__ = {
        packageName,
        rfCode,
        launched: result.launched,
        copiedToClipboard: result.copiedToClipboard,
        bankId: options.bankId ?? null,
      };
    }
    return result;
  };

  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    const copiedToClipboard = rfCode ? await copyToClipboard(rfCode) : false;
    const launched = Boolean(packageName) && (window.__AURA_NATIVE_MOCK__.bankLauncher?.launchSucceeds ?? true);
    return record({ launched, copiedToClipboard });
  }

  if (isNativePluginAvailable()) {
    try {
      const result = await AuraBankLauncher.launchBank({ packageName, rfCode });
      return record({
        launched: result?.launched === true,
        copiedToClipboard: result?.copiedToClipboard === true,
      });
    } catch {
      // Fall through to the browser-safe copy so the user can still pay.
    }
  }

  const copiedToClipboard = rfCode ? await copyToClipboard(rfCode) : false;
  return record({ launched: false, copiedToClipboard });
}

/** Event the mock shell dispatches after capture settings change (Playwright hook). */
export const PAYMENT_CAPTURE_CHANGED_EVENT = 'aura:payment-capture-changed';

function unsupportedPaymentCaptureStatus(): PaymentCaptureStatus {
  return {
    supported: false,
    permissionGranted: false,
    enabled: false,
    disclosureAccepted: false,
    allowedPackages: [],
    installedPackages: [],
  };
}

function normalizePaymentCaptureStatus(raw: PaymentCaptureStatus | null | undefined): PaymentCaptureStatus {
  return {
    supported: raw?.supported === true,
    permissionGranted: raw?.permissionGranted === true,
    enabled: raw?.enabled === true,
    disclosureAccepted: raw?.disclosureAccepted === true,
    allowedPackages: Array.isArray(raw?.allowedPackages) ? [...raw.allowedPackages] : [],
    installedPackages: Array.isArray(raw?.installedPackages) ? [...raw.installedPackages] : [],
  };
}

function mockPaymentCaptureStatus(mock: NativeMockState): PaymentCaptureStatus {
  // Web and the Play Store flavor must be unsupported even when the mock is present.
  if ((mock.flavor ?? 'web') !== 'full' || mock.paymentCapture?.supported === false) {
    return unsupportedPaymentCaptureStatus();
  }
  const state = mock.paymentCapture ?? {};
  return {
    supported: state.supported ?? true,
    permissionGranted: state.permissionGranted ?? false,
    enabled: state.enabled ?? false,
    disclosureAccepted: state.disclosureAccepted ?? false,
    allowedPackages: state.allowedPackages ? [...state.allowedPackages] : defaultAllowedPackages(),
    installedPackages: state.installedPackages ? [...state.installedPackages] : [],
  };
}

function dispatchPaymentCaptureChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(PAYMENT_CAPTURE_CHANGED_EVENT));
  } catch {
    // The DOM event is a test hook; the setting must not depend on it.
  }
}

/**
 * Notification-capture settings for the profile card. Resolves an unsupported default on web,
 * the Play Store flavor and whenever the native bridge is missing — never throws.
 */
export async function getPaymentCaptureStatus(): Promise<PaymentCaptureStatus> {
  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    return mockPaymentCaptureStatus(window.__AURA_NATIVE_MOCK__);
  }

  if (isNativePluginAvailable()) {
    try {
      const info = await getAppBuildInfo();
      if (info.flavor !== 'full') return unsupportedPaymentCaptureStatus();
      return normalizePaymentCaptureStatus(await AuraPaymentInbox.getCaptureStatus());
    } catch {
      return unsupportedPaymentCaptureStatus();
    }
  }

  return unsupportedPaymentCaptureStatus();
}

/** Update the master switch, disclosure acknowledgement and/or allowlist. */
export async function setPaymentCaptureConfig(options: {
  enabled?: boolean;
  disclosureAccepted?: boolean;
  allowedPackages?: string[];
}): Promise<PaymentCaptureStatus> {
  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    const mock = window.__AURA_NATIVE_MOCK__;
    if ((mock.flavor ?? 'web') !== 'full' || mock.paymentCapture?.supported === false) {
      return unsupportedPaymentCaptureStatus();
    }
    const state = mock.paymentCapture ?? {};
    mock.paymentCapture = {
      supported: state.supported ?? true,
      permissionGranted: state.permissionGranted ?? false,
      enabled: options.enabled ?? state.enabled ?? false,
      disclosureAccepted: options.disclosureAccepted ?? state.disclosureAccepted ?? false,
      ...(options.allowedPackages
        ? { allowedPackages: [...options.allowedPackages] }
        : state.allowedPackages
          ? { allowedPackages: [...state.allowedPackages] }
          : {}),
      ...(state.installedPackages ? { installedPackages: [...state.installedPackages] } : {}),
    };
    dispatchPaymentCaptureChanged();
    return mockPaymentCaptureStatus(mock);
  }

  if (isNativePluginAvailable()) {
    try {
      const info = await getAppBuildInfo();
      if (info.flavor !== 'full') return unsupportedPaymentCaptureStatus();
      return normalizePaymentCaptureStatus(await AuraPaymentInbox.setCaptureConfig(options));
    } catch {
      return unsupportedPaymentCaptureStatus();
    }
  }

  return unsupportedPaymentCaptureStatus();
}

/** Open Android's Notification Access screen (prominent disclosure → settings flow). */
export async function openNotificationAccessSettings(): Promise<{ opened: boolean }> {
  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__) {
    const mock = window.__AURA_NATIVE_MOCK__;
    if ((mock.flavor ?? 'web') !== 'full' || mock.paymentCapture?.supported === false) {
      return { opened: false };
    }
    window.__AURA_LAST_NOTIFICATION_SETTINGS_OPENED__ = Date.now();
    dispatchPaymentCaptureChanged();
    return { opened: true };
  }

  if (isNativePluginAvailable()) {
    try {
      const info = await getAppBuildInfo();
      if (info.flavor !== 'full') return { opened: false };
      const result = await AuraPaymentInbox.openNotificationAccessSettings();
      return { opened: result?.opened === true };
    } catch {
      return { opened: false };
    }
  }

  return { opened: false };
}

