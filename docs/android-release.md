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
pnpm android:apk:play         # android/app/build/outputs/apk/play/debug/app-play-debug.apk
pnpm android:apk:full         # android/app/build/outputs/apk/full/debug/app-full-debug.apk
node scripts/run-gradle.mjs assemblePlayRelease   # unsigned release APK
pnpm android:aab:play         # android/app/build/outputs/bundle/playRelease/app-play-release.aab
pnpm android:verify-manifest  # play flavor must have no notification-listener permission
```

`pnpm cap:sync` re-exports the web UI into `out/`. Never edit
`android/app/src/main/assets/public/` by hand: it is generated and git-ignored.

### Flavors

| Flavor | Purpose | Notification listener |
| --- | --- | --- |
| `play` | Google Play release | **Never** — verified by `android:verify-manifest` |
| `full` | Local APK / Phase 2 on-device capture (#27) | Allowed in later phases |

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
