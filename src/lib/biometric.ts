import type {
  BiometricAvailabilityReason,
  BiometricPromptOutcome,
} from './native-bridge';

/**
 * Optional biometric app-entry lock: the policy and the per-user preference.
 *
 * The preference is a plain `localStorage` flag keyed by user id. It never stores a secret —
 * the credential itself stays in Android's Keystore / biometric enrollment — so signing out
 * can drop the flag without touching the session token or the Keystore.
 */

export const BIOMETRIC_STORAGE_PREFIX = 'aura_biometric_unlock_v1:';

export function biometricStorageKey(userId: string): string {
  return `${BIOMETRIC_STORAGE_PREFIX}${userId}`;
}

/** Re-lock only after the app has been in the background longer than this. */
export const DEFAULT_BIOMETRIC_GRACE_MS = 5000;

export function isBiometricEnabledForUser(userId: string | null | undefined): boolean {
  if (!userId || typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(biometricStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function setBiometricEnabledForUser(userId: string, enabled: boolean): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(biometricStorageKey(userId), '1');
    } else {
      window.localStorage.removeItem(biometricStorageKey(userId));
    }
  } catch {
    // Storage can be unavailable (private mode); the setting simply does not persist.
  }
}

/** Remove one user's preference, or every biometric preference when no user is given. */
export function clearBiometricPreferences(userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    if (userId) {
      storage.removeItem(biometricStorageKey(userId));
      return;
    }

    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && key.startsWith(BIOMETRIC_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Storage can be unavailable; nothing to clear.
  }
}

/** The setting only exists on the native shell, in the real-auth flow, on capable hardware. */
export function shouldShowBiometricSetting(params: {
  isNative: boolean;
  authMode: 'mock' | 'normal';
  available: boolean;
}): boolean {
  return params.isNative && params.authMode === 'normal' && params.available;
}

/** A cold start with the preference on must be locked before any budget data renders. */
export function shouldLockOnColdStart(params: {
  isNative: boolean;
  hasUser: boolean;
  enabled: boolean;
  available: boolean;
}): boolean {
  return params.isNative && params.hasUser && params.enabled && params.available;
}

/**
 * The user turned the lock on, then removed every fingerprint/face at OS level. We must not
 * silently let them in (the setting is still on) and must not trap them (the prompt can never
 * succeed), so the gate shows the lock screen with the password fallback only.
 */
export function shouldPromptPasswordOnLostEnrollment(params: {
  isNative: boolean;
  hasUser: boolean;
  enabled: boolean;
  available: boolean;
  reason?: BiometricAvailabilityReason | BiometricPromptOutcome;
}): boolean {
  if (!params.isNative || !params.hasUser || !params.enabled || params.available) return false;
  return (
    params.reason === undefined ||
    params.reason === 'security_update_required' ||
    params.reason === 'unsupported' ||
    isBiometricEnrollmentLost(params.reason)
  );
}

/** Lock again after a real background trip, ignoring brief trips (or the system prompt itself). */
export function shouldLockOnResume(params: {
  isNative: boolean;
  hasUser: boolean;
  enabled: boolean;
  available: boolean;
  backgroundedAtMs: number | null;
  nowMs: number;
  graceMs?: number;
}): boolean {
  const graceMs = params.graceMs ?? DEFAULT_BIOMETRIC_GRACE_MS;
  return (
    params.isNative &&
    params.hasUser &&
    params.enabled &&
    params.available &&
    params.backgroundedAtMs !== null &&
    params.nowMs - params.backgroundedAtMs >= graceMs
  );
}

/** Reasons that mean the OS has no usable enrolled credential. */
export function isBiometricEnrollmentLost(
  reason: BiometricAvailabilityReason | BiometricPromptOutcome | undefined
): boolean {
  return reason === 'none_enrolled' || reason === 'no_hardware' || reason === 'not_enrolled';
}
