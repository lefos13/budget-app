'use client';

import {
  AuraPaymentInbox,
  getAppBuildInfo,
  isNativePluginAvailable,
  registerAppStateChangeHandler,
  type NativeDetectedPayment,
} from './native-bridge';
import type {
  DetectedPayment,
  PaymentCaptureSource,
  PaymentInboxAdapter,
} from './payment-inbox';

/**
 * The platform seam for the pending-payments inbox.
 *
 * - Playwright / dev mock: reads `window.__AURA_NATIVE_MOCK__.paymentInbox.items` and keeps it in
 *   sync through the `aura:payment-inbox-changed` DOM event.
 * - Android `full` flavor: the `AuraPaymentInbox` Capacitor plugin (shipped in a later wave).
 * - Web and the Play Store `play` flavor: an empty inbox; nothing is captured there.
 */

export const PAYMENT_INBOX_CHANGED_EVENT = 'aura:payment-inbox-changed';

const CAPTURE_SOURCES: readonly PaymentCaptureSource[] = [
  'android_notification',
  'ios_shortcut',
  'mock',
];

function toDetectedPayment(raw: NativeDetectedPayment): DetectedPayment | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount <= 0) return null;
  if (typeof raw.merchant !== 'string' || !raw.merchant.trim()) return null;
  if (typeof raw.capturedAtMs !== 'number' || !Number.isFinite(raw.capturedAtMs)) return null;

  const captureSource: PaymentCaptureSource = CAPTURE_SOURCES.includes(
    raw.captureSource as PaymentCaptureSource
  )
    ? (raw.captureSource as PaymentCaptureSource)
    : 'mock';

  return {
    id: raw.id,
    amount: raw.amount,
    currency: (raw.currency || 'EUR').toUpperCase(),
    merchant: raw.merchant.trim(),
    sourceApp: typeof raw.sourceApp === 'string' && raw.sourceApp.trim() ? raw.sourceApp : '—',
    ...(raw.sourcePackage ? { sourcePackage: raw.sourcePackage } : {}),
    capturedAtMs: raw.capturedAtMs,
    captureSource,
    ...(raw.rawSummary ? { rawSummary: raw.rawSummary } : {}),
  };
}

function normalizeList(
  result: NativeDetectedPayment[] | { items: NativeDetectedPayment[] } | null | undefined
): DetectedPayment[] {
  const items = Array.isArray(result) ? result : Array.isArray(result?.items) ? result.items : [];
  return items
    .map(toDetectedPayment)
    .filter((item): item is DetectedPayment => item !== null);
}

function emptyAdapter(): PaymentInboxAdapter {
  return {
    listPending: async () => [],
    resolve: async () => {},
  };
}

function createMockAdapter(): PaymentInboxAdapter {
  const itemsOf = (): NativeDetectedPayment[] => {
    const items = window.__AURA_NATIVE_MOCK__?.paymentInbox?.items;
    return Array.isArray(items) ? items : [];
  };

  return {
    listPending: async () => normalizeList(itemsOf()),
    resolve: async (ids) => {
      if (!Array.isArray(ids) || ids.length === 0) return;
      const inbox = window.__AURA_NATIVE_MOCK__?.paymentInbox;
      if (inbox && Array.isArray(inbox.items)) {
        const resolved = new Set(ids);
        inbox.items = inbox.items.filter((item) => !resolved.has(item.id));
      }
      try {
        window.dispatchEvent(new CustomEvent(PAYMENT_INBOX_CHANGED_EVENT));
      } catch {
        // the DOM event is a test hook; resolving must not depend on it
      }
    },
    subscribe: (onChanged) => {
      window.addEventListener(PAYMENT_INBOX_CHANGED_EVENT, onChanged);
      return () => window.removeEventListener(PAYMENT_INBOX_CHANGED_EVENT, onChanged);
    },
  };
}

function createNativeAdapter(): PaymentInboxAdapter {
  /*
   * The flavor is resolved lazily (getAppBuildInfo is async): the Play Store flavor must never
   * touch the notification listener, and a missing plugin degrades to an empty inbox.
   */
  let allowed: boolean | null = null;
  const isAllowed = async (): Promise<boolean> => {
    if (allowed !== null) return allowed;
    try {
      const info = await getAppBuildInfo();
      allowed = info.flavor === 'full';
    } catch {
      allowed = false;
    }
    return allowed;
  };

  return {
    listPending: async () => {
      if (!(await isAllowed())) return [];
      try {
        return normalizeList(await AuraPaymentInbox.listPending());
      } catch {
        // Plugin not installed yet (before the Android `full` wave): empty, never an error.
        return [];
      }
    },
    resolve: async (ids) => {
      if (!Array.isArray(ids) || ids.length === 0) return;
      if (!(await isAllowed())) return;
      try {
        await AuraPaymentInbox.markResolved({ ids });
      } catch {
        // resolving is best-effort; the queue keeps the item on the next refresh
      }
    },
    subscribe: (onChanged) => {
      let active = true;
      let removeListener: (() => void) | null = null;

      void isAllowed()
        .then((canUse) => {
          if (!canUse || !active) return;
          void AuraPaymentInbox.addListener('inboxChanged', onChanged)
            .then((handle) => {
              if (!active) {
                void handle.remove();
                return;
              }
              removeListener = () => void handle.remove();
            })
            .catch(() => {});
        })
        .catch(() => {});

      const unsubscribeResume = registerAppStateChangeHandler((isActive) => {
        if (isActive) onChanged();
      });

      return () => {
        active = false;
        removeListener?.();
        removeListener = null;
        unsubscribeResume();
      };
    },
  };
}

/** Builds the adapter for the current runtime; every call is safe on web. */
export function createPaymentInboxAdapter(): PaymentInboxAdapter {
  if (typeof window !== 'undefined' && window.__AURA_NATIVE_MOCK__?.paymentInbox) {
    return createMockAdapter();
  }
  if (isNativePluginAvailable()) {
    return createNativeAdapter();
  }
  return emptyAdapter();
}
