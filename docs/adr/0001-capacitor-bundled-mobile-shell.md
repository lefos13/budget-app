# Capacitor bundled static shell with Bearer token auth for mobile apps

We will package Aura Budget for Android (package `gr.lnf.budget`, producing both APK and AAB artifacts) and future iOS using Capacitor with locally bundled static client assets calling `https://budget.lnf.gr/api/*` via a centralized API client and `Authorization: Bearer` tokens stored in Android Keystore / iOS Keychain (90-day sliding session with optional native biometric unlock), instead of pointing Capacitor's `server.url` at the live web origin. Since all authenticated application screens are already client-rendered, bundling the client UI locally avoids App Store / Play Store thin-wrapper rejections and enables instant offline boot with a read-only cached snapshot.

## Considered Options

- **Capacitor pointing to remote `https://budget.lnf.gr`**: Rejected because Apple App Store Guideline 4.2 routinely rejects remote-URL WebView shells as repackaged websites, and Google Play scrutinizes remote wrappers in airplane mode.
- **Separate native Android (Kotlin/Compose) or React Native / Expo app**: Rejected to avoid duplicating and maintaining two full frontends for a small team.

## Consequences

- API routes must accept `Authorization: Bearer` alongside `aura_session` cookies and allow CORS strictly from trusted Capacitor origins (`https://localhost`, `capacitor://localhost`, plus dev origins outside production).
- Browser WebAuthn Passkeys cannot execute from `https://localhost` against `rpId = budget.lnf.gr`; v1 mobile uses Email + Password with native Biometric Unlock over the stored Keystore/Keychain token, while web Passkeys remain unchanged on the web and native Credential Manager / iOS Passkeys remain a future enhancement.
- External voluntary support links (Buy Me a Coffee, GitHub Sponsors) are hidden inside the native shell to comply with Google Play Payments Policy, while remaining visible on the web app and landing page.
- Dynamic invite URLs (`/invite/[code]`) also support query-parameter routing (`/invite?code=...`) for static export compatibility, paired with Android App Links (`/.well-known/assetlinks.json`).
