# Aura Budget

Collaborative monthly budget app (Next.js 16, Prisma + SQLite, English/Greek).

## Key behaviours

- **Five destinations** (`src/lib/navigation.ts`): **Μήνας** (`/`, month-scoped), **Έξοδα** (`/expenses`, month-scoped), **Πληρωμές** (`/payments`, month-scoped), **Στόχοι** (`/savings`) and **Ρυθμίσεις** (`/wallet`). The phone gets a four-link bottom bar with the add button in the middle. `/alerts`, `/recurring` and `/calendar` permanently redirect to `/payments` (with the matching `?view=` / `?display=`); a page never renders its own month picker — the one global bar does.
- **One month summary** (`src/lib/month-summary.ts`, `metrics.summary` in `GET /api/wallets/[id]?month=YYYY-MM&today=YYYY-MM-DD`) is every money figure the screens show: free to spend (never clamped at 0), still to pay, spent, saved, daily allowance, per-category spent/still due and the everyday-spending pace. A settled bill or subscription cannot turn the pace red.
- **Payments** (`/payments`, model in `src/lib/upcoming-payments.ts`) merges unsettled bills, subscriptions and planned expenses; `?view=overdue|repeating` filters and `?display=calendar` shows the month grid. Settling one (the shared `use-settle-payment`) creates exactly one linked `Expense` — through the add form it can be undone (unpay/unrealize) for a few seconds. A recurring bill/subscription is one **series** (`seriesId`); paying it rolls the next occurrence forward.
- **Expenses** (`/expenses`) is a list first: search, payer/category filters (a sheet on a phone), and a detail sheet with notes, origin, edit and delete. Every euro that left the budget is here, including the ones created by settling a payment.
- **Goals** (`/savings`): a free-standing goal with its own target amount and month, or a goal linked to a future planned expense ("save for this" in the add form). Money lives in the append-only `SavingsTransaction` ledger; a deposit counts against that month's budget, moving money between buckets does not. A linked goal draws from its bucket when the payment is realized (`Expense.savingsFundedAmount`); a bucket never sends money straight to the budget.
- **One add form and one "Πρόσθεσε χρήματα"** — the phone `+` and the sidebar button open the same form (`src/components/add/add-form.tsx`) for an expense, bill, subscription or planned expense; money goes into a month, a goal or General through `src/lib/add-money.ts`.
- **Calendar dates, one rule** (`src/lib/calendar-date.ts`): bill due dates, paid dates, planned and expense dates are days without a time. They are stored at UTC midnight and read/formatted/grouped only through that module. "Today" is the browser's calendar date. Overdue = due before today and not settled; a bill due today is never overdue, on any screen.
- **Carry-over and recurrence** (`src/lib/month-projection.ts`, `src/lib/recurrence.ts`): an unpaid bill/subscription from an earlier month is carried into every later month until settled; a series is collapsed to one occurrence per period with month-end clamping.
- **Month bonuses** (`MonthBonus`): outside money (gift, bonus) added to one month's budget without changing the steady `Wallet.monthlyBudget`; a bonus is not an expense and does not carry over.
- **Roles** (`src/lib/roles.ts`): only the `OWNER` edits the budget, categories, members and goal targets; a `MEMBER` adds expenses, payments, savings and bonuses; a `VIEWER` is read-only.
- **Export / import** (`/api/wallets/[id]/{export,import}`, current format **2.5** (adds `rfCode` on upcoming bills/planned expenses; backward compatible through `1.0`), additive over 2.4 → 2.3 → 2.2 → 2.1 → 2.0 → 1.0) — expenses (with `savingsFundedAmount` and `invoiceRef`), bills/subscriptions with `seriesRef`, planned expenses, goals with their target amount/month, the savings ledger, month bonuses and activity history. Links are rebuilt from file-local `ref`s; import is additive, atomic and re-runs the savings invariants and the subscription-expense backfill for older files. A fresh 2.5 export restores goals, repeating payments and expenses exactly (tested per format in `scripts/test-wallet-roundtrip.ts` and `scripts/fixtures/wallet-formats/`).
- **RF code bill payments & bank launcher** (`src/lib/rf-code.ts`, `src/lib/greek-banks.ts`, `src/components/rf/`): a validated ISO 11649 **RF code** (`rfCode`) on upcoming payments and the add form, QR rendering, copy and DIAS payload extraction, a native ML Kit QR/OCR scanner, and **Open bank to pay** (`Πληρωμή σε τράπεζα`) with a return-from-bank **Mark paid** (`Εξόφληση`) confirmation.
- **Bundled Android mobile shell & flavors** (see [docs/android-release.md](docs/android-release.md)): a locally exported Capacitor 8 shell (`gr.lnf.budget`) with `play` (Play Store clean build) and `full` (local/Phase-2 build) Gradle flavors, 90-day sliding `Authorization: Bearer` sessions in Android Keystore, optional Biometric Unlock, a read-only offline snapshot, App Links (`/invite/*`, `/reset-password/*`), and Soft/Force updates via `GET /api/mobile/version`.
- **Privacy Policy & Account Deletion**: public localized `/privacy` (`src/app/privacy`) and `/delete-account`, plus in-app Profile account deletion (`409` sole-`OWNER` guard on multi-member shared budgets; `SetNull` attribution preserves shared totals under `Former member` / `Πρώην μέλος`).
- **On-device Pending payments queue** (**Προς έγκριση**, `src/lib/payment-inbox.ts`, `src/lib/payment-capture.ts`): 2-minute cross-app deduplication, smart matching (`±1%` + Greek/English aliases), per-user merchant memory, and Android `full`-flavor `NotificationListenerService` + Room capture behind a Prominent Disclosure and bank/wallet allowlist settings.
- **Public landing and invites** – logged-out visitors (Normal mode) get the prerendered landing page on `/` (English `/en`); auth pages and `/invite/*` stay public. Every post-auth redirect goes through `safeNextPath`.


## Internationalisation

All UI text lives in `src/lib/i18n/dictionaries/en.ts` and `el.ts`. `pnpm i18n:check` (also part of `pnpm test`) fails on hardcoded user-visible strings, missing Greek keys and mismatched `{placeholders}`. Server error messages shown to users are mapped in `src/lib/i18n/api-errors.ts`. Known limitation: activity-log *detail* sentences are stored in English when written (titles are translated).

## Tests

```bash
pnpm test        # data checks, unit tests, export/import formats, production-shape rehearsal, i18n gate
pnpm test:api    # HTTP API tests; needs `pnpm dev` running (creates and removes temporary rows)
pnpm test:seo    # crawler's-eye HTML checks; needs NEXT_PUBLIC_AUTH_MODE=normal pnpm build && pnpm start -p 3300
npx prisma validate
```

`pnpm test:api` owns its fixtures: a cross-wallet category, temporary members and rows are created and removed by the test, so it passes on a freshly seeded database. Mobile layout guards live in `scripts/test-mobile-layout.ts` (source conventions) and in the workspace root's `e2e/tests/budget/mobile-layout.spec.ts` (320px and 390px, worst-case Greek text and amounts, 200% text size).

Database changes are additive migrations only (`prisma migrate deploy`); never reset `prisma/dev.db`. Every schema change needs a committed migration. CI builds its test database from migrations alone, so a `db push`-only change fails the deploy.

Local dev needs a `.env` file (gitignored) containing `DATABASE_URL="file:./dev.db"`. `prisma/*.db` files are gitignored too: databases and their backups stay local. A fresh clone runs `pnpm exec prisma migrate deploy && pnpm exec tsx prisma/seed.ts`.

For local email and password reset testing, configure the same variables in `.env`:
- `PUBLIC_BASE_URL=http://localhost:3000`
- `EMAIL_DELIVERY_ENABLED=false` (default outside production: emails and reset links are printed to the server console instead of sending over the network)
- Optional `EMAIL_PROVIDER=gmail`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `EMAIL_FROM`, `EMAIL_REPLY_TO` (or `SMTP_*` alternatives). To test real delivery locally, set `EMAIL_DELIVERY_ENABLED=true` and run `npx tsx scripts/send-test-email.ts <to>`.

## Production (budget.lnf.gr)

Pushing to `main` runs `.github/workflows/deploy-production.yml`. All of it happens on the GitHub runner except the final step:

1. Lint, typecheck, then `pnpm test` against a fresh SQLite file built from migrations + `prisma/seed.ts`.
2. `next build` with `output: "standalone"` and `NEXT_PUBLIC_AUTH_MODE=normal`.
3. Assemble the release: standalone server, `.next/static`, `public`, `prisma/` and `deploy/`, plus a pinned Prisma CLI in `migrator/`.
4. Smoke test: boot the release in production mode and check that register/session work, and that `/api/users` and `x-user-id` access are rejected.
5. Ship it to the droplet. `deploy/deploy-release.sh` backs up the database, runs `prisma migrate deploy`, normalises legacy domain dates to UTC midnight (`deploy/normalize-domain-dates.mjs`, idempotent, logs per-table counts), then creates the missing expense for every settled subscription (`deploy/backfill-subscription-expenses.mjs`, idempotent, aborts if any month's used budget would change), swaps the `current` symlink, reloads PM2 (`budget-app`), and checks the health URL. Both data steps can be re-run safely; `scripts/test-production-shape.ts` rehearses them on a production-shaped database.

Production runs with mock auth disabled. When `NODE_ENV=production`, the server ignores `x-user-id`, never falls back to a default user, returns 404 for `/api/users`, and refuses to sign sessions without `AUTH_SECRET`.

Calendar feeds (`/api/wallets/[id]/calendar.ics`) need a per-member secret in `?token=`, because calendar apps can't send cookies. Members get their token from `GET /api/wallets/[id]/calendar-token` (session-authenticated, created on first use) and replace it with `POST`. The Sync .ICS modal has a "Reset link" button for this. A missing or wrong token returns 404. Removing a member deletes their token.

Droplet layout (`/root/budget-app`):

| Path | Purpose |
|---|---|
| `current` | Symlink to the live release, which PM2 runs |
| `releases/<time>-<sha>` | Last 3 releases. Roll back with `ln -sfn` to an older one, then `pm2 reload budget-app` |
| `shared/.env.production` | Runtime environment configuration (see table below) |
| `shared/data/budget.db` | Production SQLite database |
| `shared/backups/` | Pre-migration DB copies (last 10) |

Production environment variables come from two files. Both `deploy/deploy-release.sh` and the PM2 ecosystem load them in this order, so the later file wins:

1. `/root/shared/.env.production`: droplet-wide mail settings shared by all apps. These are Brevo SMTP relay settings for lnf.gr (`EMAIL_PROVIDER=smtp`, `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, `SMTP_USER`, `SMTP_PASS`, plus a default `EMAIL_FROM`). The path can be overridden with `SHARED_ENV_FILE`.
2. `/root/budget-app/shared/.env.production`: this app's values. It overrides `EMAIL_FROM` with `Aura Budget <no-reply@lnf.gr>`. There is no Reply-To, because the sender is no-reply.

| Variable | Required / Default | Example / Description |
|---|---|---|
| `NODE_ENV` | Required (`production`) | Production mode (disables mock auth) |
| `PORT` | Required (`3200`) | Port PM2 binds the Next server to |
| `HOSTNAME` | Required (`127.0.0.1`) | Localhost interface behind nginx |
| `DATABASE_URL` | Required | `file:/root/budget-app/shared/data/budget.db` (absolute file: URL) |
| `AUTH_SECRET` | Required | Session cookie signing secret (min 32 characters) |
| `PUBLIC_BASE_URL` | Required | `https://budget.lnf.gr` (root URL for emails/password resets; must start with `https://`) |
| `EMAIL_PROVIDER` | Optional (default: `smtp`) | `gmail` or `smtp` |
| `GMAIL_USER` | Required if provider is `gmail` | e.g. `example@gmail.com` |
| `GMAIL_APP_PASSWORD` | Required if provider is `gmail` | 16-character Google App Password (e.g. `abcd efgh ijkl mnop`), unless OAuth2 credentials are configured |
| `EMAIL_FROM` | Required | Sender header, e.g. `Aura Budget <example@gmail.com>` |
| `EMAIL_REPLY_TO` | Optional | Reply-To address, e.g. `support@example.com` |
| `EMAIL_DELIVERY_ENABLED` | Optional (default: `true` in prod) | Set `false` / `0` / `no` to suppress sending and log emails to console |
| `SMTP_HOST` | Required if provider is `smtp` | SMTP server host, e.g. `smtp.example.com` |
| `SMTP_PORT` | Required if provider is `smtp` | SMTP server port, e.g. `587` |
| `SMTP_SECURE` | Optional (default: `false`) | `true` for SSL/TLS (port 465), `false` for STARTTLS |
| `SMTP_USER` | Optional | SMTP username |
| `SMTP_PASS` | Optional | SMTP password |
| `WEBAUTHN_ORIGIN` | Optional (default: `PUBLIC_BASE_URL`) | Public origin (e.g. `https://budget.lnf.gr`); only set if it differs from `PUBLIC_BASE_URL` |
| `WEBAUTHN_RP_ID` | Optional (default: derived from origin) | Relying party ID (e.g. `budget.lnf.gr`); defaults to hostname of `WEBAUTHN_ORIGIN` / `PUBLIC_BASE_URL` |
| `ANDROID_APP_LINK_SHA256_FINGERPRINTS` | Optional | Comma/space-separated SHA-256 signing-cert fingerprints served in `/.well-known/assetlinks.json` |
| `MOBILE_ANDROID_MIN_VERSION_CODE` | Optional | Android `versionCode` below this gets a `FORCE` update from `GET /api/mobile/version` |
| `MOBILE_ANDROID_LATEST_VERSION_CODE` | Optional | Android `versionCode` below this gets a `SOFT` update |
| `MOBILE_ANDROID_STORE_URL` | Optional | Play Store URL used by the update prompt (sideloaded `full` builds) |
| `MOBILE_IOS_MIN_VERSION_CODE` | Optional | iOS build number below this gets a `FORCE` update |
| `MOBILE_IOS_LATEST_VERSION_CODE` | Optional | iOS build number below this gets a `SOFT` update |
| `MOBILE_IOS_STORE_URL` | Optional | App Store URL used by the update prompt |
| `MOBILE_UPDATE_MESSAGE_EN` | Optional | English message for a `SOFT` update |
| `MOBILE_UPDATE_MESSAGE_EL` | Optional | Greek message for a `SOFT` update |
| `MOBILE_FORCE_UPDATE_MESSAGE_EN` | Optional | English message for a `FORCE` update |
| `MOBILE_FORCE_UPDATE_MESSAGE_EL` | Optional | Greek message for a `FORCE` update |

> **Gmail app passwords**: A Google Account with 2-Step Verification (2FA) enabled is required to generate an App Password (Google Account → Security → 2-Step Verification → App passwords). A `535 BadCredentials` error means the app password was revoked, expired, or entered incorrectly.

> **Passkeys**: Passkeys work on HTTPS origins and on `http://localhost` in dev. For local browser testing, use Chrome DevTools → More tools → WebAuthn to set up a virtual authenticator.

nginx (`deploy/nginx/`, live copy in `/etc/nginx/conf.d/budget.lnf.gr.conf`) terminates TLS (Let's Encrypt, renewed by certbot via webroot) and rate-limits `/api/auth/login|register` to 10 requests/min per IP.

GitHub secrets: `DROPLET_HOST`, `DROPLET_USER`, `DROPLET_SSH_KEY`, `DROPLET_HOST_KEY`, `DEPLOY_PATH` (`/root/budget-app`), and optionally `DROPLET_PORT`.

---

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

