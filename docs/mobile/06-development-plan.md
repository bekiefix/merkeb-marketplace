# 06 — Development plan

Assumes the recommendation in `05-mobile-architecture-options.md` (React Native with Expo) is approved. Phase 1 matches your Prompt 02. The table below maps every prompt you have shared (02–15) to a phase.

## Ground rules for every phase

1. The website (`app/`, `workers/`, `public/`, root configs) is not changed unless a phase explicitly says so and you approve it.
2. Database changes are **new** migration files only, tested with `npm run test:db`, and run on production by you, never by the app or by Claude.
3. No production records are created or edited from development builds. Development uses a separate Supabase test project (recommended) or test accounts only.
4. The app contains only the Supabase URL and publishable key.
5. Each phase ends with a short report, the commands to run it, and waits for your approval.

## Before Phase 1: decisions needed from you

| # | Decision | Recommendation |
|---|---|---|
| D1 | Framework | React Native with Expo (SDK 58) |
| D2 | Android package name: replace the PWABuilder app `com.marzeneb.app` or new name | Reuse `com.marzeneb.app` **only if** you still have its upload key; otherwise new name, e.g. `com.marzeneb.marketplace` |
| D3 | iOS bundle id | `com.marzeneb.app` (or matching D2) |
| D4 | Test backend | A second free Supabase project for development and staging, filled from the same migrations |
| D5 | Where the app code lives | A **separate private GitHub repository** for the mobile app (your Prompt 15). The website repository only keeps these audit documents. You choose its name; suggestion: `marzeneb-mobile` |
| D6 | Accounts | Google Play developer account (one-time fee) and Apple Developer Program (yearly fee); Expo account (free) |

## Your prompts and the phases

| Prompt | Phase |
|---|---|
| 01 Project audit | Phase 0 (this audit) |
| 02 Mobile project foundation | Phase 1 |
| 03 Shared authentication | Phase 2 |
| 04 Marketplace | Phase 3 (browse, search) + Phase 6 (product creation) |
| 05 Shopping and payments | Phase 4 |
| 06 Social home feed | Phase 8 (needs new tables: the website has store videos but no posts) |
| 07 Short videos | Phase 8 (includes the video hosting cost comparison) |
| 08 Messaging (realtime) | Phase 5 |
| 09 Push notifications | Phase 5 |
| 10 Seller tools | Phase 6 |
| 11 Five languages | From Phase 1 on (translations reused), report in Phase 10 |
| 12 Moderation and admin | Phase 9 (mobile reporting; staff keep the web admin) |
| 13 Quality assurance | Phase 10 |
| 14 Production readiness | Phase 10 |
| 15 GitHub rules | Every phase |

After every phase you get the same review: what is done, what is not, changed files, new dependencies, database changes, tests actually run with results, security and performance concerns, whether the website still works, external services still needed, the commit id, and updated documents. Nothing moves to the next phase without your approval.

## Phase 1 — Foundation (Prompt 02)

Expo app in the separate mobile repository, TypeScript strict, Expo Router, environments (development / staging / production via `app.config.ts` + `EXPO_PUBLIC_*` variables + EAS profiles), Supabase client with secure session storage, design tokens from `app/app.css` and `docs/BRAND.md`, base components (button, input, card, screen, loading / empty / error states), error boundary and logging, i18n loader using copies of the 5 message files with RTL, ESLint + Prettier, Jest + React Native Testing Library, Android build via EAS and local emulator, iOS config ready. No marketplace features.

Docs: `07-mobile-setup.md`, `08-design-system.md`, `09-environment-setup.md`.
Done when: app opens on an Android emulator or phone, shows the Marzeneb splash and a home placeholder, reads the categories list from Supabase as a connection check, tests and lint pass.

## Phase 2 — Accounts

Sign up (with 18+ confirmation and language), email confirmation through a deep link, sign in, sign out, session refresh, profile view and edit, Google sign-in (native + `signInWithIdToken`), Facebook sign-in (browser + deep link), suspended-user screen. Add captcha or limits to replace the Worker rate limit (see security finding S3).

Website gaps to close at the same time (needs your approval, they touch the website and database): **password reset** and **account deletion** (store requirement), **terms and privacy pages**.

## Phase 3 — Browse and search

Home (slides, rows, departments), categories with filters, search with sort, listing page (photos, price, stock, reviews, store box), store page, public profiles, wishlist. Read-only, uses existing RPCs (`search_listings`, `popular_listing_ids`, `sponsored_listings`).

## Phase 4 — Cart, checkout, orders

Cart across sellers, checkout via `place_order` (address, delivery method, coupon preview, vouchers), both payment modes: "pay each other" (show seller accounts, enter reference) and "pay through Marzeneb" (open the Worker's `/pay/order/<id>` in an in-app browser, return by deep link). Order list and detail, cancel unpaid, confirm receipt, reviews, digital downloads.

## Phase 5 — Messaging and notifications

Conversations, photo attachments, block and report, unread counts; in-app notifications. **Push notifications**: new migration for device tokens, a sender (Edge Function or Worker endpoint) called when a notification row is created. Optional Supabase Realtime for messages.

## Phase 6 — Seller tools

Open a store, edit store, listings (create, edit, photos with on-device resize, pause), orders to fulfil and status updates, direct-payment confirmation, payment accounts, pickup point, coupons, reviews and replies, simple analytics. Promotions, banners, Facebook tools and SEO stay on the web at first.

## Phase 7 — Courier app area

Apply, open jobs nearest first, accept, navigate, pickup and arrival steps, foreground location updates during a job (background location only if you want it, with the extra store disclosures), fee confirmation, ratings.

## Phase 8 — Videos and growth

Watch feed with embeds, likes, comments, follow, share; invite programme; affiliate area.

## Phase 9 — Support and assistant

Help Center, support tickets, disputes, AI assistant through `/api/assistant`.

## Phase 10 — Quality and release

Accessibility, slow network and offline states, crash reporting (without personal data), performance, store listings (screenshots in 5 languages, privacy labels / data safety form), internal testing tracks (Google Play internal testing, TestFlight), then production release.

## Master directive check

How the audit and this plan cover your master directive:

| Directive item | Where it stands today | Plan |
|---|---|---|
| Protect the existing website | Audit changed only documents | App in a separate repository; website changes only for agreed gaps, each with your approval |
| Reuse the Supabase architecture | 186 RPCs and RLS reused as they are | No second database, no duplicate users |
| **Android first** | Existing PWABuilder app on Android | Phases 1–10 build and test on Android; iOS is checked for compatibility along the way and published only after the Google Play release (your Prompts 16 then 17) |
| Marketplace MVP before social features | Website has the full marketplace | Phases 1–6 = MVP; feed and videos in Phase 8 |
| Revenue from featured listings and promotions, **no mandatory commission** | Paid promotions and banner ads work; commission and service fee exist in "pay through Marzeneb" mode but default to **0** and are set by the admin | Keep both at 0; the app shows no commission anywhere. Changing it stays an admin decision on the website |
| Seller-direct payment | Working ("pay each other") | Phase 4 |
| Approved Marzeneb checkout, Ethiopian providers | Chapa (which covers telebirr) built, needs merchant keys; direct telebirr and CBE Birr missing | Phase 4: provider-independent design, sandbox clearly labelled, real payments off until merchant accounts are approved |
| Social feed, product-linked posts | **Missing**: the website has store videos, likes, comments and follows, but no general posts | Phase 8: new tables and RLS as a new migration, your approval first |
| TikTok-style vertical videos | Watch feed on the website plays YouTube/TikTok/Facebook/Snapchat embeds; no native video uploads | Phase 8: native player; hosting comparison (Supabase Storage vs a video service) before any upload feature |
| Real-time messaging | Partially: polling | Phase 5 with Supabase Realtime |
| Push notifications | Missing | Phase 5 |
| Moderation and admin | Full web admin with audit log | Reporting in the app; staff actions keep using the web admin and its server checks |
| Five languages | Working on the website | Reused from Phase 1 |
| International markets later | Money is stored with a currency code; prices are ETB today; PayPal and Stripe exist for foreign cards | Keep currency in every money field in the app; no hard-coded ETB in app logic |
| Original Marzeneb branding | Teal and gold brand guide | Design system in Phase 1 (`08-design-system.md`) |
| Never invent results | – | Every report lists only tests actually run |

## Not planned for the app (stays on the web)

Admin panel (27 pages), designer tools, SEO admin, analytics export. Staff can keep using the website's phone layout.

## Website and database work the app depends on

| Item | Why | When |
|---|---|---|
| Password reset | Users must recover accounts | Phase 2 |
| Account deletion (function + page + app screen) | Google Play and App Store rule | Phase 2 |
| Terms and privacy content | Store rule; current links are broken | Phase 2 |
| Mobile redirect URLs in Supabase Auth | Email and OAuth deep links | Phase 2 |
| Android/iOS client IDs in the Supabase Google provider | Native Google sign-in | Phase 2 |
| Deep link files (`assetlinks.json` for the new app, `apple-app-site-association`) | Open links in the app | Phase 2–4 |
| Payment return to the app (deep link from `/pay/return/*`) | Finish online payment | Phase 4 |
| Push token table + sender | Push notifications | Phase 5 |
| Revoke default grants on 14 tables, fix test harness | Security S2 | Any time, separate change |
| Staff MFA | Security S4 | Before any staff feature in the app |

## Risks

| Risk | Mitigation |
|---|---|
| Production database differs from the migrations | Owner runs the checks in `04-security-audit.md` section 8 before Phase 2 |
| Losing the PWABuilder app's signing key | Decide D2 early |
| Store rejection for missing account deletion or privacy policy | Close those gaps in Phase 2 |
| Translations drift between web and app | Copy with a sync check test; later a shared package |
| Free-plan limits (Supabase pause, EAS build minutes) | Watch usage; upgrade before launch |
