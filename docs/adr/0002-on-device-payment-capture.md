# On-device platform-native payment capture behind Android build flavors

We will capture automatic payment alerts locally on the user's device into a unified **Pending payments queue** (el: **Προς έγκριση**) of **Detected payments** using Android's `NotificationListenerService`—gated behind a `full` Gradle build flavor while keeping the initial `play` store flavor free of the permission—behind a platform-agnostic ingestion interface so future iOS releases can plug in Apple Pay Wallet Shortcuts / App Intents without changing the review UI or backend.

## Considered Options

- **PSD2 / Open Banking aggregators (GoCardless/Nordigen, Enable Banking, Salt Edge, Tink)**: Rejected because GoCardless discontinued its free tier in 2025, and serving public end-users across Greek systemic banks (NBG, Eurobank, Piraeus, Alpha) legally requires either an EU/Bank of Greece AISP license with eIDAS certificates or a commercial KYB contract with per-user fees—unavailable to a free indie app on a Personal Google Play developer account. PSD2 polling is also throttled rather than live and requires 90–180 day re-consent.
- **SMS parsing (`READ_SMS`)**: Rejected because Google Play restricts `READ_SMS` almost universally for personal finance apps.
- **Server-side pending inbox synced from notifications**: Rejected for v1 to keep raw financial notification content strictly on-device, minimizing privacy risk and simplifying Google Play Data Safety declarations.

## Consequences

- Notification filtering (user-selected banking/payment allowlist), Greek/English debit parsing, OTP/credit/marketing exclusion, 2-minute cross-app deduplication (e.g., Google Wallet + bank app), and merchant-to-category memory stay 100% on-device; nothing leaves the phone until the user explicitly approves a **Detected payment** as an expense or uses it to **Mark paid** an **Upcoming payment**.
- Shipping two Android flavors (`play` without `BIND_NOTIFICATION_LISTENER_SERVICE`, `full` with it) lets the initial Play Store release and Personal-account 12-tester closed test pass cleanly while enabling full local APK testing and a phased Play Store rollout with Prominent Disclosure later.
