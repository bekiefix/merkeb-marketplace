# 04 — Security audit

Scope: repository code, all 44 migrations, git history (50 commits), CI config. Production Supabase, Cloudflare and the live website were **not** inspected (no access, and the brief forbids changes). No secret values are printed in this document, only where things are.

## Summary

The website is built carefully. RLS is on for every table, every `SECURITY DEFINER` function fixes its `search_path`, money is computed only in the database, admin actions need a reason and go to an audit log, webhooks are verified by asking the gateway, and no secret key is used by the app. **No exposed secrets were found.**

The main risks are (1) things that cannot be checked from the repository (whether production matches the migrations and the checklist), (2) gaps that appear once a mobile app talks to Supabase directly, and (3) missing account-safety features.

| # | Finding | Severity | Type |
|---|---|---|---|
| S1 | Production configuration cannot be confirmed from the repository | High until checked | Verification gap |
| S2 | Database tests do not model Supabase's default table grants | Medium | Testing gap |
| S3 | Mobile app bypasses the Cloudflare sign-in rate limit | Medium | Mobile-specific |
| S4 | No two-factor login for staff accounts | Medium | Missing control |
| S5 | No password reset, so users cannot recover from a leaked password | Medium | Missing feature |
| S6 | Anonymous counters can be spammed (page views, searches, video and promotion clicks) | Low–Medium | Abuse |
| S7 | Leaked-password protection is off on the free plan | Low–Medium | Configuration |
| S8 | Real project URL and publishable key in `.env.example` | Low | Hygiene |
| S9 | No account deletion; ID documents and location data need a clear retention story | Medium (compliance) | Privacy |
| S10 | Mobile-specific requirements (deep links, token storage, server secret) | – | Requirements for Phase 1+ |

## 1. Secrets scan

Searched the working tree **and every commit in history** for Supabase secret keys (`sb_secret_`), service-role JWTs, Stripe live/test keys, Chapa keys, Anthropic keys, Google client secrets, AWS keys, private keys (`BEGIN … PRIVATE KEY`), and files named `.env`, `.dev.vars`, `*.keystore`, `*.jks` or similar.

| Result | Location |
|---|---|
| No real secrets in code or history | – |
| Fake keys used in tests (`sk-ant-test-…`, `CHASECK_TEST-abc`, `sk_test_abc`, `sk_live_x`) | `tests/assistant.test.ts`, `tests/gateways.test.ts` (harmless) |
| Supabase project URL and **publishable** key (designed to be public, but identify the production project) | `.env.example` |
| Android signing **fingerprint** (public by design) | `public/.well-known/assetlinks.json` |
| `.env`, `.env.*`, `.dev.vars*`, `*.keystore`, `*.jks`, `signing-key-info.txt` are ignored | `.gitignore` (the Android block appears twice; harmless) |

Where the real secrets live, per `docs/RUNNING-MARZENEB.md`: Cloudflare secrets `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PAYMENT_SERVER_SECRET`, `CHAPA_SECRET_KEY`, `STRIPE_SECRET_KEY`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `ANTHROPIC_API_KEY`, `ANALYTICS_SALT`, `INDEXNOW_KEY`, `SITE_URL`, verification codes; the Facebook app secret lives in the Supabase dashboard. **None of these may ever go into the mobile app.** Only the Supabase URL and publishable key belong there.

## 2. Row Level Security

Checked on the migrated database:

- **RLS is enabled on all 75 tables** (73 public, 2 private). No table is missing it.
- 122 policies. Every policy is `SELECT`-only, except the owner-scoped write policies on `cart_items`, `wishlist_items`, `stores`, `listings`, `listing_images`, `listing_files`, `coupons`, `profiles` and storage objects.
- Tables with RLS on and **no policy at all** (so clients cannot touch them; only definer functions can): `affiliate_commissions`, `affiliate_settings`, `coupon_redemptions`, `page_views`, `payment_events`, `platform_settings`, `private.assistant_daily`, `private.payment_server_secret`. This is intentional.
- 266 of 282 functions are `SECURITY DEFINER`; **all** set `search_path`.
- The `private` schema: anon has no usage; signed-in users have usage for read-only helper checks used inside policies. It must stay **out of** the Data API "Exposed schemas" list.
- Policies reviewed by hand for over-exposure. Intentionally public data: active stores, active listings, approved images, published reviews, public profiles (name, photo, bio), active videos and comments, categories, settings tables (`payment_gateways` columns name/enabled/mode/rate only, `referral_program`, `banner_settings`, `site_design`). `marzeneb_payment_accounts` is readable by every signed-in user, which is needed because sellers pay promotions into it. Private data (`profiles.phone`, orders, conversations, deliveries, courier records, payment accounts) is restricted to owners, counterparties and staff.

No missing RLS policy was found.

### S2. The database tests do not model Supabase's default grants (Medium)

On a real Supabase project, every new table in `public` is granted `ALL` to `anon` and `authenticated` by default. The test harness (`tests/db/harness.ts`) does not reproduce that, so the tests "anonymous visitors can't change any table directly" and "nobody signed in can write money tables directly" only prove that the migrations add no grants, not that production has none.

14 tables are never covered by a `revoke all` in the migrations: `admin_audit_log`, `affiliate_offers`, `affiliates`, `coupon_redemptions`, `dispute_messages`, `promotion_plans`, `promotions`, `referrals`, `refunds`, `review_reports`, `support_messages`, `support_tickets`, `verification_requests`, `vouchers`. On production they very likely have full table grants. **They are still protected by RLS** (no insert/update/delete policies exist for them), so no data can be written through the API today. The risk is that defence rests on a single layer, and that a future policy with `for all` would open writes silently.

Recommendation (later, as a new migration, not in this phase): explicitly revoke and re-grant on those tables, and add `alter default privileges … revoke` plus the Supabase default grants to the test harness so the tests match production. A read-only query the owner can run in the SQL Editor to see the real grants:

```sql
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type)
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated')
  and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
group by 1, 2 order by 1, 2;
```

## 3. Authentication

| Check | Status |
|---|---|
| Password rules (10+, upper, lower, digit) | In app code; must also be set in Supabase Auth settings (checklist item) |
| Email confirmation | Required by the code; dashboard setting unconfirmed |
| Redirect URL allow-list | Code only redirects to its own pages (`google-auth.ts` tests); dashboard setting unconfirmed |
| Rate limit | Cloudflare `AUTH_LIMITER` on sign-in/sign-up routes |
| Staff MFA | **Missing (S4)** |
| Password reset | **Missing (S5)** |
| Account deletion | **Missing (S9)** |
| Leaked password protection | Off on free plan (S7) |
| Role escalation | Not possible: `user_roles` has no write grant; roles only via `admin_set_staff_role` (admin) or SQL Editor |
| Suspended users | Blocked by triggers on 11 tables |

### S3. Mobile apps skip the Cloudflare rate limit (Medium)

The website limits sign-in and sign-up to 10 attempts per minute in the Worker. A mobile app calling `supabase.auth.signInWithPassword` directly only meets Supabase's own Auth rate limits. Options: turn on Supabase's CAPTCHA protection (hCaptcha or Cloudflare Turnstile, supported by Supabase Auth) for sign-up and sign-in, keep Supabase rate limits low, or route sign-up through a Worker endpoint. Decide in Phase 1.

### S4. No two-factor login for staff (Medium)

Admins can suspend users, decide refunds, approve payments and change fees. A stolen admin password is a serious incident. Supabase Auth supports TOTP MFA; policies can require `aal2` for staff functions. Recommended before staff features are ever offered in the app.

## 4. Payments

- Prices, totals, discounts and fees come from the database (`place_order` and friends; `tests/db/orders.test.ts`).
- Simulated payments are blocked in the database when `test_payments_enabled` is false (`mock_payment_event`, `mock_promotion_payment` raise `TEST_PAYMENTS_DISABLED`).
- Gateway confirmation never trusts the browser or the webhook body: the Worker asks Chapa, Stripe or PayPal with the secret key, then `settle_gateway_checkout` checks the exact amount and currency and needs the server secret (stored only as a hash in `private.payment_server_secret`).
- Late payments after expiry are marked for refund, not silently accepted.

No vulnerability found. For mobile: payments must keep going through the Worker. The app opens `/pay/order/<id>` in an in-app browser and returns through a deep link; it must not embed any gateway key.

## 5. Storage

- Private buckets: `digital-files`, `message-attachments`, `verification-docs`, `courier-id-cards`, `courier-photos`. Public: `listing-images`, `profile-images`, `site-images` (matches the checklist).
- Upload paths are tied to the owner (`<store_id>/…`, `<user_id>/…`, `<conversation_id>/…`) and checked by policies.
- Size and MIME limits are set on every bucket.
- `site-images` allows SVG uploads by designers. SVG can carry script. Public bucket files are served from the Supabase domain, not Marzeneb's, so the website is not affected, but the app must render these through an image component, never inside a WebView. Low.

Whether the production buckets really are private must be checked in the dashboard (S1).

## 6. Abuse and privacy

### S6. Anonymous counters can be spammed (Low–Medium)

`record_page_view`, `log_search`, `record_video_event`, `record_promotion_click`, `record_promotion_impressions`, `record_affiliate_visit` can be called by anyone without signing in, with no per-caller limit in the database. Someone could inflate statistics, fake popularity (popularity uses page views), or grow `page_views` towards the free-plan database limit. Promotions are paid per day, so click spam costs no one money. Mitigations: rate limits at the Worker, a cap per visitor per minute in the functions, or only accepting these calls from signed-in users in the app.

### S9. Privacy and data retention (Medium, compliance)

- Courier ID numbers are reduced to the last 4 digits after the decision and ID photos are deleted (migration 0025). Good.
- Courier live location is visible to buyer, store, courier and moderators during a delivery and deleted when delivered. A mobile app that uses **background** location needs extra store disclosures and must keep the same rule.
- There is no way for a user to delete their account and data. Both stores require it for apps with sign-up, and Ethiopia's personal data protection law is cited in the owner's own running guide.
- Terms and privacy links point to sections that do not exist (`/help#terms`, `/help#privacy`).

## 7. Website hardening already in place

Content-Security-Policy with a fresh nonce per page, `X-Frame-Options: DENY`, HSTS, `nosniff`, a strict permissions policy (`app/lib/security-headers.ts`, `public/_headers`), noindex on private pages, the service worker never caches private pages, and the dev-only `/dev/supabase-check` page returns 404 in production. CI runs typecheck, unit tests, DB tests and the build on every push and pull request, with read-only permissions.

## 8. S1 — What must be checked in production (owner, read-only)

1. All migrations 0001–0045 applied; nothing named 0030 applied by hand.
2. Data API exposed schemas: `public` (and `graphql_public`) only.
3. Storage: the five private buckets show no "Public" label.
4. Auth: confirm email on, password rules match, redirect URLs only Marzeneb's own.
5. Security Advisor: no errors.
6. `platform_settings.test_payments_enabled` is `false`.
7. The grants query in section 2.
8. 2FA on the owner's Supabase, Cloudflare, GitHub, Google and Apple developer accounts.

## 9. S10 — Security requirements for the mobile app

1. Ship only the Supabase URL and the **publishable** key. Never the secret/service key, `PAYMENT_SERVER_SECRET`, gateway keys or the Anthropic key.
2. Store the session in the device's secure storage (Keychain / Keystore, e.g. `expo-secure-store`), not plain storage.
3. Use PKCE for OAuth and email links, with verified Android App Links and iOS Universal Links for `marzeneb…/auth/*` so another app cannot catch the code.
4. Ask for column lists, never `select *`; tables use column-level grants.
5. Never compute prices or totals in the app; always call the RPCs.
6. Separate Supabase projects (or at least separate test data) for development builds; production must keep `test_payments_enabled = false`.
7. Resize images on the device before upload; buckets reject large files.
8. Do not log tokens, phone numbers or addresses to crash reporting.
