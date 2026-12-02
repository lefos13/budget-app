# Android release guide (`gr.lnf.budget`)

Aura Budget ships as a **locally bundled** Capacitor 8 shell: the exported Next.js client lives
inside the APK/AAB and calls `https://budget.lnf.gr/api/*` with a Bearer token. Nothing is loaded
from a remote URL, so Play Store and future App Store thin-wrapper rules are satisfied.

## Prerequisites

- Node 24 + pnpm 11 (`pnpm install`)
- **JDK 21** (`brew install openjdk@21`). The default JDK 17 is not enough for AGP.
- Android SDK with `android-36`, build-tools `36.0.0` and `platform-tools`.

All Gradle commands go through `scripts/run-gradle.mjs`, which resolves JDK 21 and
`ANDROID_HOME` (`~/Library/Android/sdk` by default). Do not call `./gradlew` directly unless
you exported `JAVA_HOME` and `ANDROID_HOME` yourself.

## Local builds

```bash
pnpm install
pnpm cap:sync                 # static export → out/ → cap sync android
node scripts/run-gradle.mjs testFullDebugUnitTest testPlayDebugUnitTest   # JVM unit tests
pnpm android:apk:play         # android/app/build/outputs/apk/play/debug/app-play-debug.apk
pnpm android:apk:full         # android/app/build/outputs/apk/full/debug/app-full-debug.apk
node scripts/run-gradle.mjs assemblePlayRelease   # apk/play/release/*.apk
node scripts/run-gradle.mjs assembleFullRelease   # apk/full/release/*.apk
pnpm android:aab:play         # android/app/build/outputs/bundle/playRelease/app-play-release.aab
node scripts/run-gradle.mjs bundleFullRelease     # android/app/build/outputs/bundle/fullRelease/*.aab
pnpm android:verify-manifest  # play: 0 listener declarations + App Links; full: listener present
```

`pnpm cap:sync` re-exports the web UI into `out/`. Never edit
`android/app/src/main/assets/public/` by hand: it is generated and git-ignored.

Outputs live under `android/app/build/outputs/`:

| Path | Artifact |
| --- | --- |
| `apk/play/{debug,release}/` | `play` APKs |
| `apk/full/{debug,release}/` | `full` APKs |
| `bundle/playRelease/*.aab` | `play` bundle for Google Play |
| `bundle/fullRelease/*.aab` | `full` bundle (Phase 2 only) |

Release artifacts are signed only when the signing values below are present; otherwise they are
unsigned. `pnpm android:verify-manifest` checks both merged manifests: `play` must declare **no**
notification listener (no `BIND_NOTIFICATION_LISTENER_SERVICE`, no `NotificationListenerService`)
and must carry the App Links intent filters; `full` must include the listener.

### Flavors

| Flavor | Purpose | Notification listener |
| --- | --- | --- |
| `play` | Google Play release, zero restricted permissions | **Never**: verified by `android:verify-manifest` |
| `full` | Local APK / Phase 2 on-device capture (#27) | Includes `BIND_NOTIFICATION_LISTENER_SERVICE`, the `NotificationListenerService`, the Room on-device queue, the Greek/English parser, and the Prominent Disclosure and allowlist UI. All of it is always excluded from `play`. |

Both flavors keep `applicationId "gr.lnf.budget"` so an in-place Play update is possible.

## Signing keystore (never commit it)

Create an upload keystore once and store it outside the repository:

```bash
keytool -genkeypair -v \
  -keystore ~/keys/aura-budget-upload.jks \
  -alias aura-budget \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Aura Budget, O=Aura Budget, C=GR"
```

Then either export the environment variables:

```bash
export ANDROID_KEYSTORE_PATH=$HOME/keys/aura-budget-upload.jks
export ANDROID_KEYSTORE_PASSWORD='…'
export ANDROID_KEY_ALIAS='aura-budget'
export ANDROID_KEY_PASSWORD='…'
```

or create **`android/keystore.properties`** (git-ignored via `keystore.properties` / `*.jks`):

```properties
storeFile=/Users/you/keys/aura-budget-upload.jks
storePassword=…
keyAlias=aura-budget
keyPassword=…
```

`android/app/build.gradle` attaches the release signing config **only** when all four values and
the keystore file are present. Without them, debug builds and unsigned release APK/AAB checks
still succeed.

## GitHub Actions secrets

`.github/workflows/android-build.yml` runs on pull requests touching mobile files and on
`workflow_dispatch`. Configure these repository secrets:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `base64 < ~/keys/aura-budget-upload.jks` (single line) |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias (`aura-budget`) |
| `ANDROID_KEY_PASSWORD` | Key password |

The workflow decodes the keystore to `$RUNNER_TEMP/release.jks`, builds all artifacts, uploads
them, and deletes the keystore in an `if: always()` step. Fork PRs without secrets build unsigned.

## App Links (`/.well-known/assetlinks.json`)

Android verifies `https://budget.lnf.gr/.well-known/assetlinks.json` against the certificate that
signed the installed app. The web app serves it from
`src/app/api/well-known/assetlinks/route.ts`, rewired at `/.well-known/assetlinks.json` in
`next.config.ts`.

Set the SHA-256 fingerprint(s) on the production server:

```bash
# One or more, comma or space separated; plain hex or colon-separated both work.
ANDROID_APP_LINK_SHA256_FINGERPRINTS="AA:BB:…,CC:DD:…"
```

Get the upload/debug fingerprint with:

```bash
keytool -list -v -keystore ~/keys/aura-budget-upload.jks -alias aura-budget | grep SHA256
```

Only `/invite/*` and `/reset-password/*` are claimed. `MainActivity` opens full links through
`@capacitor/app`; `mapDeepLinkToAppPath` turns `/invite/<code>` into the static `/invite?code=…`
route and refuses untrusted hosts or traversal.

## Session token storage

The web UI keeps the Bearer token in memory and persists it through the `AuraSecureStorage`
plugin, which encrypts it with AES-256-GCM under an Android Keystore key
(`gr.lnf.budget.session_key`). Any stale plaintext value in WebView `localStorage` is removed on
first native read, and Keystore invalidation clears the entry instead of crashing startup.

## Mobile version policy (`GET /api/mobile/version`)

The server publishes a per-platform window and the shell compares its installed `versionCode`
(`src/lib/mobile-version.ts`):

| Status | Condition | Behaviour |
| --- | --- | --- |
| `OK` | `versionCode >= latest` | Nothing shown |
| `SOFT` | `min <= versionCode < latest` | Dismissible banner |
| `FORCE` | `versionCode < min` | App is blocked until updated |

Configure it with `MOBILE_ANDROID_MIN_VERSION_CODE`, `MOBILE_ANDROID_LATEST_VERSION_CODE`,
`MOBILE_ANDROID_STORE_URL` (and the `MOBILE_IOS_*` equivalents), plus the messages
`MOBILE_UPDATE_MESSAGE_EN|EL` (soft) and `MOBILE_FORCE_UPDATE_MESSAGE_EN|EL` (force). Unset or
malformed values degrade to `OK`; an update check never locks a working client out.

- **`play` flavor**: uses Google Play In-App Updates: `FLEXIBLE` for `SOFT`, `IMMEDIATE` for `FORCE`.
- **`full` / sideloaded APKs**: no In-App Updates; the prompt opens the Play Store URL
  (`MOBILE_ANDROID_STORE_URL`) as a fallback.

## Google Play Console submission runbook (Personal account)

1. **Initial release flavor**: upload `app-play-release.aab` (`play` flavor) first, so Closed
   Testing and Production review succeed with zero restricted permissions. Never upload the
   `full` bundle at this stage.
2. **Closed testing (Personal developer account)**: recruit 12+ opted-in testers and keep them
   opted in for 14 consecutive days before applying for Production access.
3. **Required URLs**:
   - Privacy Policy: `https://budget.lnf.gr/privacy`
   - Account Deletion: `https://budget.lnf.gr/delete-account`
   - App Links: `https://budget.lnf.gr/.well-known/assetlinks.json`
4. **Data Safety declaration**: data is encrypted in transit (HTTPS); no ads or analytics SDKs;
   on-device camera (ML Kit RF scan) and notification capture never upload raw text off-device;
   in-app and web account deletion permanently delete the user account and solo budgets while
   anonymizing shared-budget contributions.
5. **Financial Features declaration**: household expense/bill tracking and reminders only. The
   app provides no banking, credit, loans, money movement or crypto, and no Open Banking/AISP
   aggregation.
6. **App Access instructions**: provide demo reviewer credentials (or the standard
   email/password registration steps). Note that Biometric Unlock is optional and offered after
   login, and that the RF Scanner degrades gracefully to manual entry if the camera permission is
   declined.
7. **Phase 2 (`full` flavor) rollout**: only after `play` reaches Production, declare
   `NotificationListenerService` and submit a Prominent Disclosure video showing the
   monitored-app allowlist and on-device processing.

## Physical Android device smoke checklist

Run before every release, on a real device with a Greek banking app installed.

- [ ] Install `app-play-debug.apk` (`adb install -r …`): `PaymentCaptureSettingsCard` is hidden.
- [ ] Install `app-full-debug.apk` (`adb install -r …`).
- [ ] Sign in; force-stop and relaunch: the 90-day Android Keystore session persists.
- [ ] Enable Biometric Unlock; background and resume the app: it re-locks and unlocks.
- [ ] Airplane Mode: the read-only offline snapshot shows, RF code copy works, writes are
      blocked, and going back online recovers.
- [ ] Live ML Kit camera QR and OCR scan on a real Greek bill fills the RF code.
- [ ] **Open bank to pay** launches the installed Greek banking app; on return the **Εξόφληση**
      confirmation dialog appears.
- [ ] Set `/api/mobile/version` to `SOFT`, then `FORCE`: `play` shows the In-App Update, `full`
      opens the store link.
- [ ] `full` APK only: Prominent Disclosure → grant Notification Access → a real banking/wallet
      debit notification enters **Προς έγκριση**; OTP, credit and marketing notifications are
      ignored; approve and mark-paid both work.
