<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Aura Budget — Developer & AI Agent Guidelines

## 1. Project Overview & Architecture
- **Framework**: Next.js 16 (App Router), React 19, TypeScript.
- **Styling**: Tailwind CSS v4, Lucide React icons, Canvas Confetti.
- **Database & ORM**: SQLite (`prisma/dev.db`) managed via Prisma Client.
- **Package Manager**: `pnpm` (Workspace).

---

## 2. Critical Safety & Database Rules
1. **CRITICAL — NEVER WIPE OR RESET DATABASE**:
   - `npx prisma migrate reset` or any command that drops tables or deletes user records is **STRICTLY PROHIBITED** without prior explicit permission.
   - Always evolve schema using non-destructive migrations (`prisma migrate dev --create-only` or `prisma db push` / `prisma migrate diff`).
   - Keep `prisma/dev.db` safe and intact at all times.

---

## 3. Dual Authentication & Dev Flows
The application supports two execution flows, toggleable in the sidebar / settings:
1. **Mock Dev Flow (`authMode === 'mock'`)**:
   - Simulated user switching without credentials (e.g. Alex Johnson, Jordan Smith).
   - Allows instant multi-user role and permission testing.
   - Identified by `x-user-id` header or `localStorage.getItem('aura_active_user_id')`.
2. **Normal Production Flow (`authMode === 'normal'`)**:
   - Real authentication via `/register` and `/login`.
   - Salted password hashing with Node.js `crypto.scryptSync`.
   - Secure HTTP-only session cookies (`aura_session`) validated in `src/lib/auth.ts` and `src/lib/session.ts`.
   - Authenticated users access only wallets they own or have joined.
   - **Public landing page**: a logged-out visitor on `/` sees the marketing landing page (`src/components/landing/`) instead of being redirected; every other private route still redirects to `/login`. Logout goes to `/`. Mock mode always has a user, so to view the landing page in dev, switch to Normal mode and log out. Landing mockups are pure presentational components with fake data (`landing/mockups/fixture.ts`, labels in the `landingMock` dictionary block) and **MUST NOT** use `useApp()` or real data.
   - **SEO & landing routing**: the indexable landing is prerendered per language by `src/app/(marketing)/[lang]/` (its own root layout, so `<html lang>` matches the URL; no `AppProvider`). Greek is canonical at `/` (`next.config.ts` rewrites `/` → `/el` when the `aura_session` cookie is missing, production builds only (`shouldRewriteRootToLanding`; dev can flip to mock mode in localStorage, which the server cannot see); `/el` 308s to `/`), English at `/en`. The client-side landing inside `src/app/(app)/page.tsx` stays as the fallback for stale cookies and dev Normal mode. The prerendered landing regenerates daily and passes its date to the mockups (`landing-today.tsx`), so **never** call `new Date()` directly in landing components. Everything in `src/app/(app)/` is `noindex`. Metadata, hreflang, JSON-LD, `robots.txt` and the sitemap all come from `src/lib/seo.ts` (copy in the `landing.seo` dictionary block); the canonical origin is the `SITE_URL` constant, never `PUBLIC_BASE_URL`. Share images and icons are generated with `next/og` (`src/lib/og/brand-mark.tsx`, Inter Latin + Greek fonts in `src/assets/fonts/`). Landing language switches are links between `/` and `/en`; links into the app remember the page language. Verify with `scripts/test-seo.ts` (in `pnpm test`) and `pnpm test:seo` against a production build.
   - **Public chrome**: Logged-out visitors on public non-auth routes (e.g. `/invite/*`) get `PublicHeader` from `AppShell` (`isPublicChromeView`: logo, language switcher, "Sign in" link with `next`; no sidebar, month bar, or wallet UI). While auth resolves on public routes, `isSplashView` renders a neutral splash to prevent sidebar flash. Auth pages are `/login`, `/register`, `/forgot-password`, `/reset-password` (`isAuthPath`); signed-in users on auth pages are redirected away (`shouldRedirectAuthedAwayFrom`), but signed-in users **are not redirected away from `/reset-password`** (they may follow a valid reset link).
   - **Invite acceptance flow**: Logged-out visitor on `/invite/<code>` gets "Create account & join" (`authHref('register', ...)`) or "Sign in & join" (`authHref('login', ...)`), appending `next=/invite/<code>?join=1` (with `?email=` prefill on targeted invites). After authentication, returning to `/invite/<code>?join=1` auto-accepts once (`useRef` guard), switches to the joined wallet, and replaces the route to `/`. Wrong account on targeted invites offers "Use a different account" via `logout({ next: '/invite/<code>?join=1' })`. All post-auth redirects **MUST** go through `safeNextPath` (`src/lib/navigation.ts`); **NEVER** redirect to an unvalidated raw `next` value. Accepting an invite **REQUIRES a session** (anonymous name/email joins are forbidden).
   - **Password reset**: `/forgot-password` always answers the same (`200 { ok: true }`, no account enumeration). Tokens are 32 random bytes stored strictly as SHA-256 hashes (`PasswordResetToken`, 30-min TTL, single-use, older unused tokens invalidated on request). Rate limits: 3 requests/email/hour (database count) and 10 requests/IP/hour (in-memory sliding window, extracting `X-Real-IP`). Reset links are built **ONLY** from `PUBLIC_BASE_URL` (never from request headers). Setting a new password sets `User.passwordChangedAt`, which invalidates older sessions (`getCurrentUser`/`getSessionUser` reject sessions with `iat < passwordChangedAt`). Email templates and copy live in the `email.passwordReset` dictionary block.
   - **Email service**: `src/lib/email.ts` sends emails via `nodemailer` (Gmail app password or SMTP). `EMAIL_DELIVERY_ENABLED` defaults to `true` in production and `false` elsewhere; in dev and tests when delivery is disabled, emails and reset links are printed to the server console. Use `scripts/send-test-email.ts <to>` for manual delivery diagnosis.
   - **Support links** (GitHub Sponsors / Buy Me a Coffee): URLs live only in `src/lib/support-links.ts`; every surface renders them through `SupportLinkButtons` (`src/components/support/support-link-buttons.tsx`, no `useApp()`). Surfaces: landing `#support` section (+ footer anchor), dashboard `SupportStrip` (last item, subtle, not dismissible), profile `ProfileSupportCard`. Copy lives in `landing.support` (informal Greek, like the rest of the landing) and `support` (formal Greek, like the app); support is voluntary and unlocks nothing.
   - **Passkeys** (WebAuthn via `@simplewebauthn`): Routes `/api/auth/passkey/register/{options,verify}`, `/api/auth/passkey/login/{options,verify}`, `/api/auth/passkeys` (GET list), and `/api/auth/passkeys/[id]` (PATCH rename 1–50 chars, DELETE). Passkey management and registration endpoints accept **ONLY** the session cookie (`getSessionUser` — never `x-user-id` or mock headers). Sign-in uses discoverable credentials (`residentKey: 'required'`, `userVerification: 'preferred'`), enabling usernameless 1-tap sign-in and browser conditional UI (`autocomplete="username webauthn"`); successful verification issues the normal `aura_session` cookie so `next` redirects and invite auto-join work seamlessly. Challenges use a signed, purpose-bound, 5-minute HTTP-only cookie (`aura_webauthn`, scoped to `/api/auth/passkey`) and are single-use server-side (`consumeChallenge` in memory: **MUST** move to shared storage if the app ever runs more than one instance). Counter rollback is rejected (`newCounter <= stored` when non-zero). Passkeys are user-level (`Passkey` model) and **not** part of wallet export/import. Mock mode hides all passkey UI. Passkeys are bound to the RP ID (`budget.lnf.gr`, derived from `PUBLIC_BASE_URL` or `WEBAUTHN_RP_ID`/`WEBAUTHN_ORIGIN`, requiring HTTPS in production) — changing the domain orphans existing passkeys (passwords and password reset stay the fallback). UI copy lives in the `passkeys` dictionary block. Surfaces: Profile `#passkeys` card (`ProfilePasskeysCard`) and the dismissible dashboard `PasskeySetupPrompt` (`localStorage` key `aura_passkey_prompt_dismissed:<userId>`).

---

## 4. Business Logic & Domain Rules
- **Dates (one rule)**: bill due dates, planned-expense dates, expense dates and paid dates are **calendar dates** — a day without a time. They are stored at **UTC midnight** and are read, grouped, formatted and compared **only** through `src/lib/calendar-date.ts`. Never slice an ISO string (`toISOString().slice(0, 10)`) or read `getUTC*` on a domain date, in a screen, a route or a helper. "Today" is `userTodayCalendarDateKey()` (the browser's calendar date; the wallet API takes and echoes it as `today`), never the server clock.
- **Overdue (one rule)**: `displayInvoiceStatus` / `isCalendarDateOverdue` — due calendar date **before today** and not settled. The stored `status` is only trusted for `PAID`; `OVERDUE` and `PENDING` are never read for display. A bill due today is never overdue, on any screen.
- **Date normalisation (deploy step)**: `deploy/deploy-release.sh` runs `deploy/normalize-domain-dates.mjs` with plain Node right after `prisma migrate deploy` and before the `current` swap. It rewrites any legacy local-midnight due/paid/expected/expense date to UTC midnight of its Europe/Athens calendar date, logs counts per table, is idempotent (a second run reports 0) and fails the deploy (old release stays live) on error. The whole step runs in one transaction (`runNormalizeDomainDates`), so a mid-run failure leaves every row as it was. The local twin is `pnpm db:normalize-dates`, importing the same function; recurrence roll-forward and import normalise on their own.
- **Settled payments become expenses (deploy step)**: settling a bill or a subscription creates exactly one linked `Expense` (`invoiceId`), dated on the day it was paid (the due month's first day when paid before that month), attributed to the payer. `deploy/deploy-release.sh` runs `deploy/backfill-subscription-expenses.mjs` with plain Node after `prisma migrate deploy` (and the date normaliser) and before the `current` swap: it creates the missing linked expense for settled subscription occurrences from before this rule, logs per-wallet before/after month figures, is idempotent and aborts the deploy if a month's used budget would change. The whole run is one interactive transaction (`runBackfillSubscriptionExpenses`, with a generous SQLite timeout), so a failure creates no partial rows; the only remaining window is the few seconds between its commit and the symlink swap, where the old release still counts paid subscriptions separately (documented in `deploy/deploy-release.sh`). The local twin is `pnpm db:backfill-subscriptions`; the import route runs the same function inside its transaction.
- **Wallets & Memberships**:
  - Wallets have members with roles: `OWNER`, `MEMBER`, `VIEWER`.
  - Only `OWNER` can edit wallet budget targets or delete the wallet.
- **Bills vs. Subscriptions vs. Expenses**:
  - `Expense`: Variable daily spending logged against envelopes, plus the one linked expense every settled bill/subscription creates. Counts against the monthly budget gauge — **only the part not paid from savings** (`amount − savingsFundedAmount`).
  - `InvoiceBill (type = 'BILL')`: One-off utility invoices and bills with due dates. When marked as paid, creates exactly one linked expense record (a retry never duplicates it).
  - `InvoiceBill (type = 'SUBSCRIPTION')`: Recurring services (Netflix, Gym, etc.). Subscriptions and recurring bills are listed, with every other upcoming payment, on the **Payments** screen (`/payments`, list or calendar); `/recurring`, `/calendar` and `/alerts` redirect there. Settling one behaves exactly like a bill: **exactly one linked `Expense`**, so the Expenses list explains every euro that left the budget. The month summary counts settled subscriptions inside "spent" and has no separate paid-subscriptions term.
  - **Recurring series**: paying a recurring bill/subscription rolls it forward into a new row that copies the paid row's `seriesId`. `seriesId` (never the title) identifies a series; anything listing or totalling recurring items per period **MUST** collapse a series to one occurrence (`pickSeriesOccurrences` / `monthlyEquivalent` in `src/lib/recurrence.ts`; the Payments read model collapses the earliest unsettled occurrence per series). The row paying creates carries `rolledFromId`; a hand-entered look-alike it adopts into the series carries `adoptedFromId`, so Αναίρεση removes only what the settlement created and releases an adopted row instead of deleting it.
- **Savings buckets** (`SavingsBucket`, append-only ledger `SavingsTransaction`; math in `src/lib/savings.ts`, server rules in `src/lib/savings-server.ts`):
  - Each wallet has one **General** bucket plus sub-buckets (`GOAL`). A goal created directly (`POST /api/wallets/[id]/savings`) is **free-standing**: it stays `ACTIVE` until the user closes it and both target fields are optional (`SavingsBucket.createdFromPayment = false`). A bucket a planned payment created (`createdFromPayment = true`) exists while it has ≥1 `PENDING` linked planned expense; every route that can remove the last one (unlink, re-link, delete, realize, date moved into the current/past month) closes it and **MUST** receive a disposition (other active bucket or General) for any leftover (`409 Disposition required` otherwise). Giving a payment-linked bucket a target amount also keeps it open (`shouldAutoCloseBucket`). Import keeps a free-standing goal open and marks a bucket that any planned expense links `createdFromPayment`. Only future-month planned expenses can be linked; bucket names come from the user, targets never do.
  - Bucket balance = Σ ledger amounts; never store a balance column, never let it go negative. `DEPOSIT` counts against that month's budget; transfers, `EXPENSE_DRAW` and manual adjustments (`ADJUSTMENT_IN` into General or an active goal; `ADJUSTMENT_OUT` from General only) are budget-neutral; `BUDGET_BOOST` (General only, explicit user action) raises a month's budget. Sub-bucket money **MUST NEVER** go straight to the monthly budget.
  - Deposits are **not** `Expense` records. Realizing a linked planned expense draws from its bucket first and stores the drawn part in `Expense.savingsFundedAmount`.
- **User-Targeted Invitations**:
  - Wallet invites can target an email (`targetEmail`).
  - Only an authenticated user matching `targetEmail` can claim the invite.
  - Pending invitations targeting the user's email appear directly in the user's dashboard with 1-click acceptance.
- **Month bonuses** (`MonthBonus`; math in `src/lib/month-bonus.ts`):
  - Outside money (bonus, gift...) added to ONE month's budget: `available = monthlyBudget + BUDGET_BOOST + bonus`. `Wallet.monthlyBudget` is the steady baseline and is **never** changed to cover a one-off extra.
  - A bonus is **not** an `Expense`, **not** a savings movement, and does not carry over; `OWNER` and `MEMBER` may add one (`/api/wallets/[id]/bonuses`), the owner may remove any addition while a member removes only their own, and a `VIEWER` neither adds nor removes. Any place computing a month's budget MUST use `effectiveBudget()`.
- **Month summary** (`src/lib/month-summary.ts`, pure; extends `computeMonthProjection`):
  - The one source for the money figures of a month: free to spend (`projection.projectedRemaining`, **never** clamped at 0), still to pay (`committedTotal`), spent, saved, daily free to spend, per-category spent and still due, and the pace verdict. The wallet API returns it as `metrics.summary`; Overview figures, the category cards, the breakdown and the sidebar wallet switcher read it and never recompute a figure.
  - **Pace**: compares *everyday* spending (expenses with no `invoiceId` and no realized `PlannedExpense` source) with the everyday allowance (free to spend + everyday spending) pro-rated over the days passed. No verdict before day 5; a future month is a forecast and has none. Settling rent or a subscription therefore cannot turn the month red.
  - `billMonthPosition` (in `month-projection.ts`) is the one place deciding whether a bill occurrence is still due, carried over from an earlier month, or settled, so the projection and the per-category "still due" cannot drift.
- **Export / Import**:
  - Full wallet backup via JSON (`/api/wallets/[id]/export` and `/api/wallets/[id]/import`), format `2.4` (additive): includes savings buckets with their goal target/month and `createdFromPayment` origin, ledger and links, month bonuses, and invoice `seriesRef` (older files fall back to grouping recurring invoices by type + title); a settled subscription's linked expense round-trips through `invoiceRef`, and importing an older file runs the same subscription-expense backfill, so settled occurrences still appear in Expenses. Import is atomic and re-enforces the savings invariants.

---

## 5. Internationalization (i18n)
- The app is bilingual: English (`en`) and Greek (`el`).
- UI text should not be hardcoded in English or Greek. Use `useTranslation()` from `src/context/LanguageContext.tsx` with dictionary keys in `src/lib/i18n/dictionaries/`.
- Active language is saved in `localStorage.getItem('aura_language')`; without a saved choice it is Greek (`DEFAULT_LANGUAGE`). The landing pages pin the language to their URL (`LanguageProvider pageLanguage`).

---

## 6. Layout & Navigation
- Desktop layout uses an expandable/collapsible left sidebar (`src/components/sidebar.tsx`), width transitioning between `w-64` (expanded) and `w-20` (collapsed).
- Mobile layout uses a responsive top header (height `--app-header-h` in `globals.css`), a drawer, and a bottom bar.
- **Navigation registry**: `src/lib/navigation.ts` (`NAV_ITEMS` / `MOBILE_BAR_SLOTS`, `isMonthScopedPath`) is the single source of the five destinations (Month, Expenses, Payments, Goals, Settings), phone bottom-bar membership (`mobileBar`) and which routes depend on the selected month (`monthScoped`). Add new pages there; never hard-code nav lists or month-scoped route checks elsewhere. The same file owns public-route rules (`isAuthPath`, `isPublicPath`, `isLandingView`, `isSplashView`, `isPublicChromeView`); `AppShell` (`src/components/app-shell.tsx`, rendered by `src/app/(app)/layout.tsx`) is the only place that decides whether the app chrome (sidebar, month bar, padded `<main>`) is shown.
- **Month selection**: the global `MonthContextBar` (`src/components/month-context-bar.tsx`, rendered once by `AppShell`) is the only month picker; it shows on month-scoped routes only. Pages read `selectedMonth` from `useApp()` and **MUST NOT** render their own `MonthSwitcher`.

---

## 7. Verification & Testing
Before committing changes or concluding tasks:
1. Verify database schema: `npx prisma validate`.
2. Run automated test suite: `pnpm test` (or `npx tsx scripts/test-e2e.ts`).
3. Run API integration tests: `pnpm run test:api` (requires the dev server running on `:3000`; dev server must be restarted after migrations, as a stale Prisma client causes 500s).
4. Check build and TypeScript types: `pnpm run build` or `pnpm run lint`.

