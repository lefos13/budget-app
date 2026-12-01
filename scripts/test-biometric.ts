import assert from 'node:assert/strict';
import {
  BIOMETRIC_STORAGE_PREFIX,
  DEFAULT_BIOMETRIC_GRACE_MS,
  biometricStorageKey,
  clearBiometricPreferences,
  isBiometricEnabledForUser,
  isBiometricEnrollmentLost,
  setBiometricEnabledForUser,
  shouldLockOnColdStart,
  shouldLockOnResume,
  shouldPromptPasswordOnLostEnrollment,
  shouldShowBiometricSetting,
} from '../src/lib/biometric';
import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
  type NativeMockState,
} from '../src/lib/native-bridge';

/*
 * Guards the optional native biometric entry lock: the pure policy decisions, the per-user
 * storage flag, and the Playwright mock bridge that drives the whole flow without a device.
 */

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, String(value));
    },
  } as Storage;
}

interface MockWindow {
  localStorage: Storage;
  __AURA_NATIVE_MOCK__?: NativeMockState;
}

const mockWindow: MockWindow = { localStorage: createStorage() };
Object.defineProperty(globalThis, 'window', {
  value: mockWindow,
  configurable: true,
  writable: true,
});

async function run() {
  console.log('🧪 Starting biometric lock guard suite...\n');

  // 1. The profile switch appears only on native + real auth + capable hardware.
  assert.equal(
    shouldShowBiometricSetting({ isNative: true, authMode: 'normal', available: true }),
    true
  );
  assert.equal(
    shouldShowBiometricSetting({ isNative: false, authMode: 'normal', available: true }),
    false,
    'the web never shows the native setting'
  );
  assert.equal(
    shouldShowBiometricSetting({ isNative: true, authMode: 'mock', available: true }),
    false,
    'mock mode never shows the native setting'
  );
  assert.equal(
    shouldShowBiometricSetting({ isNative: true, authMode: 'normal', available: false }),
    false,
    'no enrolled credential means no dead switch'
  );
  console.log('✓ Test 1: the setting is native + normal + available only');

  // 2. Cold start locks only a native user who enabled the preference.
  assert.equal(
    shouldLockOnColdStart({ isNative: true, hasUser: true, enabled: true, available: true }),
    true
  );
  for (const overrides of [
    { isNative: false },
    { hasUser: false },
    { enabled: false },
    { available: false },
  ]) {
    assert.equal(
      shouldLockOnColdStart({
        isNative: true,
        hasUser: true,
        enabled: true,
        available: true,
        ...overrides,
      }),
      false,
      `cold start does not lock when ${JSON.stringify(overrides)}`
    );
  }
  console.log('✓ Test 2: cold start lock respects native, user, preference and availability');

  // 3. Resume locks only after a real background trip longer than the grace period.
  const resumeBase = {
    isNative: true,
    hasUser: true,
    enabled: true,
    available: true,
    nowMs: 100_000,
  };
  assert.equal(shouldLockOnResume({ ...resumeBase, backgroundedAtMs: null }), false);
  assert.equal(
    shouldLockOnResume({
      ...resumeBase,
      backgroundedAtMs: resumeBase.nowMs - (DEFAULT_BIOMETRIC_GRACE_MS - 1),
    }),
    false,
    'a short trip stays unlocked'
  );
  assert.equal(
    shouldLockOnResume({
      ...resumeBase,
      backgroundedAtMs: resumeBase.nowMs - DEFAULT_BIOMETRIC_GRACE_MS,
    }),
    true,
    'exactly the grace period locks'
  );
  assert.equal(
    shouldLockOnResume({ ...resumeBase, backgroundedAtMs: resumeBase.nowMs - 60_000 }),
    true
  );
  assert.equal(
    shouldLockOnResume({
      ...resumeBase,
      backgroundedAtMs: resumeBase.nowMs - 1,
      graceMs: 0,
    }),
    true,
    'a zero grace period locks immediately'
  );
  assert.equal(
    shouldLockOnResume({
      ...resumeBase,
      enabled: false,
      backgroundedAtMs: resumeBase.nowMs - 60_000,
    }),
    false
  );
  assert.equal(
    shouldLockOnResume({
      ...resumeBase,
      isNative: false,
      backgroundedAtMs: resumeBase.nowMs - 60_000,
    }),
    false
  );
  console.log('✓ Test 3: resume lock honours the grace period and native/user/preference gates');

  // 4. Enrollment loss is recognised in both availability and prompt outcomes.
  for (const reason of ['none_enrolled', 'no_hardware', 'not_enrolled'] as const) {
    assert.equal(isBiometricEnrollmentLost(reason), true, `${reason} means the enrollment is gone`);
  }
  for (const reason of ['ok', 'hw_unavailable', 'security_update_required', 'unsupported'] as const) {
    assert.equal(isBiometricEnrollmentLost(reason), false, `${reason} is not an enrollment loss`);
  }
  assert.equal(isBiometricEnrollmentLost(undefined), false);
  assert.equal(
    shouldPromptPasswordOnLostEnrollment({
      isNative: true,
      hasUser: true,
      enabled: true,
      available: false,
      reason: 'none_enrolled',
    }),
    true
  );
  assert.equal(
    shouldPromptPasswordOnLostEnrollment({
      isNative: true,
      hasUser: true,
      enabled: true,
      available: true,
      reason: 'ok',
    }),
    false
  );
  console.log('✓ Test 4: enrollment loss is detected and routed to the password fallback');

  // 5. The preference is per user, and signing out can clear one or all of them.
  assert.equal(biometricStorageKey('user-1'), `${BIOMETRIC_STORAGE_PREFIX}user-1`);
  assert.equal(isBiometricEnabledForUser('user-1'), false);
  assert.equal(isBiometricEnabledForUser(null), false);
  assert.equal(isBiometricEnabledForUser(''), false);

  setBiometricEnabledForUser('user-1', true);
  setBiometricEnabledForUser('user-2', true);
  assert.equal(isBiometricEnabledForUser('user-1'), true);
  assert.equal(isBiometricEnabledForUser('user-2'), true);

  setBiometricEnabledForUser('user-1', false);
  assert.equal(isBiometricEnabledForUser('user-1'), false, 'disabling one user keeps the others');
  assert.equal(isBiometricEnabledForUser('user-2'), true);

  setBiometricEnabledForUser('user-1', true);
  clearBiometricPreferences('user-1');
  assert.equal(isBiometricEnabledForUser('user-1'), false, 'a single user is cleared');
  assert.equal(isBiometricEnabledForUser('user-2'), true, 'other users survive a single clear');

  setBiometricEnabledForUser('user-3', true);
  clearBiometricPreferences();
  assert.equal(isBiometricEnabledForUser('user-2'), false, 'a full clear removes every user');
  assert.equal(isBiometricEnabledForUser('user-3'), false);
  assert.equal(mockWindow.localStorage.length, 0, 'no biometric keys are left behind');
  console.log('✓ Test 5: storage is per-user and clears one or all preferences');

  // 6. The mock bridge reports availability and walks a sequence of prompt outcomes.
  mockWindow.__AURA_NATIVE_MOCK__ = {
    biometric: { available: true },
  };
  assert.deepEqual(await checkBiometricAvailability(), {
    available: true,
    biometryType: 'biometric',
    reason: 'ok',
  });

  mockWindow.__AURA_NATIVE_MOCK__ = {
    biometric: { available: false, reason: 'none_enrolled' },
  };
  assert.deepEqual(await checkBiometricAvailability(), {
    available: false,
    biometryType: 'none',
    reason: 'none_enrolled',
  });

  mockWindow.__AURA_NATIVE_MOCK__ = {
    biometric: { available: false },
  };
  assert.deepEqual(await checkBiometricAvailability(), {
    available: false,
    biometryType: 'none',
    reason: 'unsupported',
  });

  const promptOptions = {
    title: 'Enable biometric unlock',
    subtitle: 'Confirm your identity',
    negativeButtonText: 'Cancel',
  };

  mockWindow.__AURA_NATIVE_MOCK__ = {
    biometric: { available: true },
  };
  assert.deepEqual(await authenticateWithBiometrics(promptOptions), { authenticated: true });

  mockWindow.__AURA_NATIVE_MOCK__ = {
    biometric: { available: true, nextOutcome: 'lockout' },
  };
  assert.deepEqual(await authenticateWithBiometrics(promptOptions), {
    authenticated: false,
    reason: 'lockout',
  });

  mockWindow.__AURA_NATIVE_MOCK__ = {
    biometric: { available: true, nextOutcome: ['cancelled', 'authenticated'] },
  };
  assert.deepEqual(
    await authenticateWithBiometrics(promptOptions),
    { authenticated: false, reason: 'cancelled' },
    'the first call consumes the first outcome'
  );
  assert.deepEqual(
    await authenticateWithBiometrics(promptOptions),
    { authenticated: true },
    'the last outcome is reused for later calls'
  );
  assert.deepEqual(await authenticateWithBiometrics(promptOptions), { authenticated: true });

  // 7. Without a mock or a Capacitor runtime every call degrades safely.
  delete mockWindow.__AURA_NATIVE_MOCK__;
  assert.deepEqual(await checkBiometricAvailability(), {
    available: false,
    biometryType: 'none',
    reason: 'unsupported',
  });
  assert.deepEqual(await authenticateWithBiometrics(promptOptions), {
    authenticated: false,
    reason: 'error',
  });
  console.log('✓ Test 6: the bridge reports availability, walks outcomes and degrades safely');

  console.log('\n✅ Biometric lock guards passed.');
}

run().catch((error) => {
  console.error('❌ Biometric lock guards failed:', error);
  process.exit(1);
});
