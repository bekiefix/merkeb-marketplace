# 01 — Project audit: Marzeneb Marketplace

Audit date: 10 December 2026
Repository: `bekiefix/merkeb-marketplace`, branch `main`, commit `e67a1cf` (50 commits)
Scope: read-only inspection of the repository. Nothing in the website, the database or the production configuration was changed.

## How this audit was done

| Check | Result |
|---|---|
| Read the full folder structure, `package.json`, configs, docs, routes, modules and all 44 migrations | Done |
| `npm ci` (install exactly what `package-lock.json` says) | OK |
| `npm run typecheck` (Wrangler types, React Router types, TypeScript) | OK, 0 errors |
| `npm test` (unit tests) | **231 of 231 passed** |
| `npm run test:db` (database security tests: every migration applied to an in-memory PostgreSQL, then RLS checked as anon, buyer, seller, staff) | **174 of 174 passed** (23 files) |
| `npm run build` (production build) | OK |
| Catalogue dump of the migrated database (tables, columns, foreign keys, policies, functions, grants, buckets) | Done, see `02-existing-database.md` |
| Opening the live website `https://marzeneb.merkeb.workers.dev/` | **Not possible**: this audit environment's network policy blocks that host |
| Reading the production Supabase project | **Not done on purpose** (no credentials, and the brief says do not touch production) |

So "verified" in these documents means: the code path is complete and passes automated tests against a local copy of the database built from the migrations. It does **not** mean somebody clicked through it on the live site. Whether every migration has really been run on the production Supabase project is unknown and must be confirmed by the owner (see the open questions at the end).

## 1. Folder structure

```
merkeb-marketplace/
├── app/                     React Router app (34,000 lines of TypeScript/TSX)
│   ├── root.tsx             HTML shell, language, design, security nonce
│   ├── routes.ts            Route table (121 route files)
│   ├── routes/              One file per page or endpoint (loader + action + UI)
│   ├── components/          58 shared React components (cards, shells, map, video, editors)
│   ├── modules/             Business logic by domain (27 folders)
│   │   ├── auth/  catalog/  shop/  payments/  delivery/  messaging/
│   │   ├── notifications/  support/  disputes/  verification/  admin/
│   │   ├── referrals/  affiliates/  videos/  stores/  profiles/  design/
│   │   ├── analytics/  seo/  assistant/  facebook/  dashboard/  i18n/
│   ├── lib/                 Supabase server client, money, format, auth helpers, rate limit, security headers
│   ├── i18n/                5 languages (en, am, om, ar RTL, fr), about 1,140 keys each
│   └── app.css              Tailwind v4 theme: brand teal and gold scales
├── workers/app.ts           Cloudflare Worker entry; adds security headers
├── public/                  Icons, manifest, service worker, offline page, assetlinks.json
├── supabase/
│   ├── migrations/          44 SQL files, 0001 → 0045 (0030 is missing, see below)
│   └── seed/                dev_test_users.sql (synthetic test users)
├── tests/                   44 test files (unit + tests/db for database rules)
├── docs/                    Owner documentation (architecture, brand, running guide, checklists)
├── scripts/social-icons.mjs Copies logo shapes from simple-icons
├── .github/workflows/check.yml  CI: typecheck, tests, DB tests, build on every push/PR
├── wrangler.jsonc           Cloudflare Worker config (name "marzeneb", AUTH_LIMITER rate limit)
├── vite.config.ts, react-router.config.ts, tsconfig*.json, vitest*.config.ts
└── .env.example             Template for .dev.vars
```

There is no `supabase/functions` folder, so **there are no Supabase Edge Functions**. There is also no existing native mobile project (no `android/`, `ios/`, Expo or Flutter folders).

## 2. Framework, versions, packages and build system

| Item | Value (from `package.json` and lock file) |
|---|---|
| UI | React **19.3** |
| Framework | React Router **8.5** in framework mode, server-side rendering on (`ssr: true`) |
| Build tool | Vite **8**, `@react-router/dev` 8.5, `@cloudflare/vite-plugin` 1.70 |
| Styling | Tailwind CSS **4.2** (theme in `app/app.css`) |
| Language | TypeScript **5.9**, strict |
| Hosting | Cloudflare Workers (`wrangler` 4.169), observability logs on |
| Backend client | `@supabase/supabase-js` 2.119, `@supabase/ssr` 0.12 (cookie sessions) |
| Maps | Leaflet 1.9 with OpenStreetMap tiles |
| Tests | Vitest 5, PGlite 0.6 (PostgreSQL in memory) for database tests |
| Node in CI | 22 |
| Runtime dependencies | only 7: supabase-js, @supabase/ssr, isbot, leaflet, react, react-dom, react-router |

Scripts: `dev`, `build`, `deploy` (build then `wrangler deploy`), `typecheck`, `test`, `test:db`, `check` (all three).

Deployment: according to `docs/RUNNING-MARZENEB.md`, Cloudflare Workers Builds runs the checks on every push to `main` and only deploys when green.

### How the website talks to the backend

1. The browser talks only to the Cloudflare Worker (React Router loaders and actions).
2. The Worker creates a Supabase client **per request with the signed-in user's cookie session** and the **publishable** key. It never uses the service-role or secret key (`app/lib/supabase.server.ts` even refuses to start with a `sb_secret_` key).
3. Almost all business rules live **inside PostgreSQL**: 186 callable `public` functions (RPCs), triggers, and Row Level Security. The Worker mostly reads tables and calls RPCs on behalf of the user.

This is the single most important finding for the mobile app: **a mobile app signed in with Supabase Auth can use the same tables and the same RPCs directly, with the same security rules**, because the rules are in the database and not in the website code.

The parts that only exist in the Worker, and that a mobile app cannot do alone, are listed in section 6.

## 3. Supabase configuration

| Item | Where | Notes |
|---|---|---|
| Project URL and publishable key | `.env.example` (committed), `.dev.vars` (local, ignored), Cloudflare secrets (live) | The template holds the real project URL and the real publishable key. Publishable keys are designed to be public, so this is low risk, but a template should hold placeholders. Values are not repeated in these docs. |
| Server client | `app/lib/supabase.server.ts` | `createServerClient` from `@supabase/ssr`, cookies, cache headers |
| Session read | `app/modules/auth/session.server.ts` | `auth.getClaims()` (verifies the JWT), `requireUser`, `getHeaderUser` |
| Role checks | `app/modules/auth/roles.server.ts` | Reads `user_roles`; hides admin pages with 404 |
| Server-to-database secret | `PAYMENT_SERVER_SECRET` Cloudflare secret + `private.payment_server_secret` (hash only) | Lets the Worker settle gateway payments and record AI-assistant usage without a service-role key |
| Exposed schemas | Expected `public` only (`docs/SECURITY-CHECKLIST.md`) | `private` holds helper functions and must stay unexposed. Cannot be confirmed without dashboard access. |
| Supabase CLI config | **None** (`supabase/config.toml` absent) | Migrations are run by hand in the SQL Editor according to the running guide |

## 4. Migrations and schema (summary)

44 migration files, 12,900 lines of SQL. They create **73 tables in `public` and 2 in `private`**, 12 enums, 141 foreign keys, 122 RLS policies, 51 triggers, 266 security-definer functions and 8 storage buckets. Full details are in `02-existing-database.md`.

- `0030` is missing from the sequence. `0031_seo.sql` says it "does not depend on 0030 (social feed)", and git history never contained a 0030 file. So the "social feed" migration was planned but never committed. The owner should confirm that nothing called 0030 was run by hand on production.
- The migrations were written to run in order in the Supabase SQL Editor; there is no record in the repository of which ones production has.

## 5. Authentication and authorization

- **Email and password** with email confirmation (`signup.tsx`, `login.tsx`, `auth.confirm.tsx`). Password rules (10+ characters, upper, lower, digit) checked in `app/modules/auth/validation.ts`.
- **Google**: custom OAuth code flow in the Worker (needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`), then `supabase.auth.signInWithIdToken` with a nonce.
- **Facebook**: Supabase's own provider; button shows only when the provider is on in Supabase **and** the designer switch (migration 0043) is on.
- **Rate limit**: Cloudflare `AUTH_LIMITER`, 10 attempts per minute per address and email on login, signup, Google and Facebook routes.
- **Roles**: `user_roles` table with enum `admin | support | moderator | designer`. Only admins can grant roles (`admin_set_staff_role`), and admin itself only from the SQL Editor. Seller, courier and affiliate are not roles but "areas", decided by owning a store, an approved `couriers` row or an `affiliates` row.
- **Suspension**: `profiles.suspended_at` plus a `block_if_suspended` trigger on 11 tables.
- **Not present**: password reset ("forgot password"), phone OTP, multi-factor authentication for staff, account deletion.

## 6. API endpoints and server-only logic

There are **no Edge Functions**. Server endpoints are React Router routes on the Worker:

| Route | Purpose | Needed by mobile? |
|---|---|---|
| `POST /api/hit` | Page-view counter (calls `record_page_view`) | Optional; mobile can call the RPC directly |
| `GET /api/menu/:slug` | Mega-menu data for a category | No, query directly |
| `GET /api/videos`, `/api/comments`, `POST /api/follow`, `GET /api/quick/:id`, `GET /api/dash-search` | Watch feed, comments, follow, quick view, dashboard search | No, they wrap RPCs the app can call directly |
| `POST /api/assistant` | AI assistant (uses `ANTHROPIC_API_KEY` + server secret) | **Yes**, needs a server endpoint |
| `/pay/:kind/:id`, `/pay/return/:gateway` | Starts and finishes Chapa, Stripe, PayPal checkouts with secret keys | **Yes**, must stay on a server |
| `/webhooks/chapa`, `/webhooks/stripe` | Gateway callbacks; verified by asking the gateway before settling | Stays on the Worker; no change |
| `/pay/mock/:paymentId` | Test payment page (only when `test_payments_enabled`) | Test builds only |
| `/download/:fileId` | Digital download via `request_download` RPC then a signed URL | Mobile can do the same with the SDK |
| `/auth/google`, `/auth/callback`, `/auth/facebook`, `/auth/confirm` | Sign-in flows | Mobile uses native flows + deep links instead |
| `/feeds/meta/:file`, `/sitemap*`, `/robots.txt`, `/indexnow.txt` | Meta catalogue CSV, SEO | No |
| `/analytics/export`, `/analytics/live`, `/delivery-location/:id` | CSV export, live visitors, courier location polling | Location can be read directly; export is staff-only web |

Server-only behaviours the mobile app would otherwise lose:
1. Online payments (gateway secret keys).
2. AI assistant (Anthropic key, budget).
3. Google code exchange (mobile should use native Google sign-in + `signInWithIdToken` instead; needs Android and iOS client IDs added to the Supabase Google provider).
4. The Cloudflare sign-in rate limit (direct Supabase Auth calls from the app only get Supabase's own limits).
5. IndexNow pings when a seller publishes or changes a listing (`seller.store.tsx`, `seo.server.ts`).

## 7. Mock data, simulations and unfinished parts (summary)

- `app/modules/catalog/sample-data.ts`: fake stores and listings from Phase 2. **Not imported anywhere; dead code.**
- `mockPaymentProvider`, `/pay/mock`, `mock_payment_event`, `mock_promotion_payment`: simulated payments, blocked on the live site by `test_payments_enabled = false` (migration 0025) and enforced in the database.
- Seller verification, courier ID checks: real upload flows, but the running guide says to approve "sample IDs only" while in prototype.
- `README.md` still says "PROTOTYPE ONLY — all payments are simulated", and `docs/FEATURE-CHECKLIST.md` has almost nothing ticked; both are out of date compared with the code.
- `docs/SECURITY-CHECKLIST.md` says "21 migrations" and "50 tests"; there are now 44 migrations and 174 DB tests.
- `wrangler.jsonc` still has the template variable `VALUE_FROM_CLOUDFLARE`.
- Migration 0030 (social feed) is missing.

Full per-feature classification: `03-existing-features.md`.

## 8. Existing Android presence

`public/.well-known/assetlinks.json` declares an Android app `com.marzeneb.app` with a real signing fingerprint, and `tests/android.test.ts` explains it was made with **PWABuilder** (a Trusted Web Activity that opens the website full screen). So an Android package name is **already in use**. The new native app must either:
- reuse `com.marzeneb.app` and be signed with the **same upload key** to replace the PWA listing in Google Play, or
- use a new package name and live alongside it.

This is a decision for the owner (question 1 below).

## 9. Headline findings

1. The backend is mobile-ready: business rules, prices, stock, money and permissions are enforced in PostgreSQL with RLS on every table. The app can call the same RPCs.
2. There is no API layer to share beyond Supabase itself, and no Edge Functions. Payments and the AI assistant need a server endpoint the app can call (the existing Worker can provide it).
3. About 30 TypeScript modules (`app/modules/*/*.ts`, `app/lib/money.ts`, `format.ts`, validation, delivery fee maths, i18n messages for 5 languages) have no browser or Cloudflare dependencies and can be reused as is by a TypeScript mobile app.
4. Store-compliance gaps: no in-app account deletion, no password reset, legal pages are links to anchors (`/help#terms`, `/help#privacy`) that do not exist on the Help page.
5. No push notifications, no realtime: notifications are rows in a table and messages refresh by polling.
6. No secrets were found in the code or in git history (details in `04-security-audit.md`).

## Open questions for the owner

1. Should the native app replace the existing PWABuilder app `com.marzeneb.app` in Google Play (same package and signing key), or be a new app?
2. Have **all** migrations up to 0045 been run on the production Supabase project? Was a "0030" ever run by hand?
3. Which payment gateways are switched on in production today (Chapa, Stripe, PayPal, or none = buyers pay sellers directly)?
4. Is Google sign-in live, and is Facebook sign-in switched on?
5. Do you have an Apple Developer account and a Google Play developer account?
6. Is the Supabase project on the free plan or Pro?

## Phase review (10 December 2026)

**Done:** the six audit documents in `docs/mobile/`. **Not done (by design):** no mobile code yet; the live site and production Supabase were not inspected.

**Files:** six new Markdown files only. No website file, migration or setting was changed. **Database changes:** none. **New dependencies:** none.

**Tests:** typecheck, 231 unit tests, 174 database tests and the production build all passed on `main` at `e67a1cf`. The pull request adds only documents, so those results still apply. GitHub's own check on the pull request also passed.

**Does the website still work?** Nothing in the website changed. One thing to know: Cloudflare's build check fails on pull requests. Your live Worker is called `marzeneb` (renamed from `merkeb`), but Cloudflare's Git builds are still connected to the old `merkeb` Worker. Production deploys from `main` still pass because they follow the name in the code; branch preview builds fail because they must match the connected Worker. Fix in Cloudflare: connect the repository to the `marzeneb` Worker and disconnect it from `merkeb`.

**External services still needed for later phases:** Google Play developer account, Apple Developer Program, Expo account, a separate private GitHub repository for the app, a test Supabase project, Google OAuth client IDs for Android and iOS, Firebase (Android push) and Apple push key, payment merchant accounts (Chapa, telebirr, CBE Birr…), and a decision on video hosting.
