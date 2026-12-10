# 03 — Existing features

Every feature found in the repository, with one classification:

| Label | Meaning |
|---|---|
| **Working and verified** | Code path is complete (UI, server, database) **and** covered by tests that passed in this audit (231 unit tests, 174 database tests). Not clicked through on the live site (the audit could not reach it). |
| **Partially implemented** | Works in part, or important pieces are missing. |
| **Mock or simulated** | Exists for testing only; no real effect. |
| **Missing** | Not in the code. |
| **Requires external credentials** | Code is complete, but it only works after keys or accounts outside the repository are set up (Cloudflare secrets, Supabase provider settings, gateway accounts). Whether production has them is unknown. |

"Mobile notes" says how the app can use it: **Direct** = Supabase SDK straight from the app, **Server** = needs an endpoint on the Worker (or an Edge Function).

## 1. Accounts and sign-in

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Email + password sign-up with email confirmation | Working and verified | `signup.tsx`, `auth.confirm.tsx`, `validation.ts`; `tests/security.test.ts` | Direct (`auth.signUp`); confirmation link needs an app deep link added to Supabase Redirect URLs |
| Sign in / sign out | Working and verified | `login.tsx`, `logout.tsx`, rate limit tests | Direct; sessions stored in SecureStore instead of cookies |
| Sign-in rate limit (10/min) | Working and verified | `rate-limit.server.ts`, `AUTH_LIMITER` | Lost when the app calls Supabase Auth directly; only Supabase's own limits apply |
| Adult (18+) confirmation | Working and verified | `confirm_adult` RPC, `profiles.adult_confirmed_at` | Direct |
| Google sign-in | Requires external credentials | `google-auth*.ts`, `auth.google.tsx`, `auth.callback.tsx`; `tests/google-auth.test.ts`, `tests/db/google.test.ts`. Needs `GOOGLE_CLIENT_ID/SECRET` | Native Google sign-in + `signInWithIdToken`; needs Android and iOS OAuth client IDs |
| Facebook sign-in | Requires external credentials | `auth.facebook.tsx`, switch in migration 0043; Facebook app + Supabase provider | Supabase OAuth in a browser session with a deep-link return |
| Password reset ("forgot password") | **Missing** | No `resetPasswordForEmail` or password update anywhere | Must be built (website and app) |
| Phone number / SMS OTP sign-in | Missing | Mentioned only in the old checklist | Would need an SMS provider |
| Two-factor login for staff | Missing | No MFA / `aal2` checks | Recommended before mobile admin |
| Delete my account | **Missing** | No deletion function or page | **Required by Google Play and the App Store** for apps with sign-up |
| Profile (name, phone, language, buyer/seller mode) | Working and verified | `account.tsx`, column grants on `profiles` | Direct |
| Public profile, photo, cover, bio | Working and verified | `account.profile.tsx`, `user-profile.tsx`, migration 0034; `tests/db/profile-photos.test.ts` | Direct + `profile-images` bucket |
| Suspension of users | Working and verified | `admin_set_user_suspended`, `block_if_suspended` trigger | App must show the suspended state |
| Staff roles (admin, moderator, support, designer) | Working and verified | `user_roles`, `admin_set_staff_role`; `tests/db/people.test.ts`, `design.test.ts` | Direct (read own roles) |

## 2. Catalogue, products and search

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Three departments (physical, digital, service) | Working and verified | `department` enum, `department.tsx` | Direct |
| Categories and subcategories, translated names | Working and verified | `categories` (`parent_id`, `names` jsonb) | Direct |
| Category filters | Working and verified | `category-filters.ts`, `CategoryFilters.tsx` | Reusable TS |
| Listing pages with photos, reviews, store box, videos | Working and verified | `listing.tsx`, `ListingGallery.tsx` | Direct |
| Create / edit / pause listings | Working and verified | `seller.listings.*`, column grants, `listing-form.ts`; `tests/forms.test.ts` | Direct |
| Listing photos (upload, crop, order) | Working and verified | `PhotoUploader.tsx`, `PhotoCropper.tsx`, `listing-images` bucket | Direct; resize on device first |
| Stock quantity | Working and verified | `listings.stock_quantity`, checked in `place_order`; `tests/db/orders.test.ts` | Direct |
| Product variations (size, colour) | **Missing** | No variants table; one price and one stock per listing | Not needed for app v1 unless requested |
| Product comparison | Missing | Old checklist item, no code | – |
| Full-text search with filters and sort | Working and verified | `search_listings` RPC (0004), `search.tsx`, `search.server.ts` | Direct (RPC) |
| Search logging and keyword ideas | Working and verified | `log_search`, `seo_keyword_ideas`; `tests/db/seo.test.ts` | Direct |
| Popular items, sponsored listings | Working and verified | `popular_listing_ids`, `sponsored_listings` | Direct |
| Digital products: file upload, staff review, approved download | Working and verified | migrations 0009, 0026, 0027; `tests/db/digital-review.test.ts` | Direct (`request_download` + signed URL) |
| Wishlist | Working and verified | `wishlist_items`, `wishlist.tsx` | Direct |
| Reviews and ratings (only after purchase), seller reply | Working and verified | `submit_review`, `reply_to_review` (0010); `tests/db/orders.test.ts` | Direct |
| Store videos (YouTube, TikTok, Facebook, Snapchat), Watch feed, likes, comments, follow | Working and verified | 0037, 0041, 0044; `tests/db/videos.test.ts`, `video-social.test.ts`, `tests/videos.test.ts` | Direct; players need WebView embeds |
| `sample-data.ts` (fake catalogue) | Mock or simulated | Not imported anywhere (dead code) | Ignore |

## 3. Sellers and storefronts

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Open a store (free), edit store details | Working and verified | `seller.store.tsx`, `store-form.ts`, column grants | Direct |
| Store page, short link `/@slug`, QR code | Working and verified | `store.tsx`, `at-handle.tsx`, `qr.ts` | Direct; deep links for `/@slug` |
| Store logo and cover | Working and verified | `update_store_images` | Direct |
| Store social links | Working and verified | `seller_set_social_links`; `tests/db/social.test.ts` | Direct |
| Seller dashboard, analytics, CSV | Working and verified | `seller.tsx`, `seller_analytics`; `tests/db/analytics.test.ts` | Direct (RPC); CSV is web only |
| Seller verification (upload documents, staff decides) | Partially implemented | Flow works (`submit_verification`, `admin_decide_verification`, 0018), but the running guide says approve sample documents only; no real ID check process | Direct, but keep on web for v1 |
| Seller payment accounts (telebirr, banks) | Working and verified | `seller_add_payment_account`; `tests/db/payment-modes.test.ts` | Direct |
| Pickup point (for couriers) | Working and verified | `seller_set_pickup_location` | Direct |
| Coupons | Working and verified | 0014; `tests/db/money.test.ts` | Direct |
| Paid promotions (sponsored listing) | Working and verified | 0015, 0025; paid by manual transfer, admin confirms; `tests/db/go-live.test.ts` | Direct |
| Home page banner ads | Working and verified | 0036; `tests/db/design.test.ts` | Direct |
| Facebook / Instagram tools (catalogue feed, share text) | Working and verified | `seller.facebook.tsx`, `feeds.meta.tsx`; `tests/facebook.test.ts` | Web only is fine |
| SEO helper for listings | Working and verified | `SeoHelper.tsx`, `tests/seo.test.ts` | Web only is fine |

## 4. Cart, checkout, orders and payments

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Multi-seller cart | Working and verified | `cart_items`, `cart.tsx` | Direct |
| Checkout: one order, one sub-order per seller, server-side prices | Working and verified | `place_order` (0006 → 0033); `tests/db/orders.test.ts` | Direct (RPC) |
| Payment mode "pay each other" (buyer pays seller by telebirr/bank, seller confirms) | Working and verified | 0023; `buyer_report_direct_payment`, `seller_confirm_direct_payment`; `tests/db/payment-modes.test.ts` | Direct |
| Payment mode "pay through Marzeneb" with commission and service fee | Working and verified (database) | 0023, 0029; needs a gateway to be usable live | Direct for settings; payment itself Server |
| Chapa, Stripe, PayPal online payment | Requires external credentials | `gateways.ts`, `gateways.server.ts`, `pay.tsx`, webhooks; `tests/gateways.test.ts`, `tests/db/gateways.test.ts`. Needs gateway keys and `PAYMENT_SERVER_SECRET` | **Server**: app opens the Worker's `/pay/...` page in an in-app browser |
| Direct telebirr integration | Missing | Only through Chapa | – |
| Mock (test) payments | Mock or simulated | `/pay/mock`, `mock_payment_event`; blocked live by `test_payments_enabled = false` (0025) | Test builds against a test project only |
| Order history and order page, status timeline | Working and verified | `orders.tsx`, `order.tsx`, `OrderTimeline.tsx` | Direct |
| Seller fulfilment (processing, shipped, delivered), buyer confirms receipt | Working and verified | `seller_update_order_status`, `buyer_confirm_received` (0008) | Direct |
| Cancel unpaid order, retry payment, expiry | Working and verified | `cancel_unpaid_order`, `retry_payment`, lazy `expire_stale_orders` | Direct |
| Disputes and refunds (buyer opens, seller answers, admin decides) | Working and verified (records) | 0020; `tests/db/money.test.ts`. Refund money is moved by hand; database records it | Direct |
| Seller payouts when buyers pay through Marzeneb | Partially implemented | Commission is computed and stored; no payout process (running guide, section 7) | Admin web |
| Invoices / receipts | Missing | – | – |

## 5. Delivery

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Courier application, approval, ID handling | Working and verified | 0024, 0025 (ID deleted after decision); `tests/db/courier.test.ts` | Direct + private buckets |
| Courier jobs, accept, pickup, arrive, fee, tips, ratings | Working and verified | 0024, 0033; `tests/db/courier.test.ts`, `delivery-flow.test.ts`, `tests/courier-panel.test.tsx` | Direct; native GPS is a big win |
| Live courier location map | Partially implemented | Works by browser GPS + polling every ~10 s (`DeliveryMap.tsx`); no background location; OpenStreetMap fair-use tiles | Native background location needs care and store permissions |
| Delivery fee estimate (base + per km) | Working and verified | `estimate_courier_fees`, `delivery.ts`; `tests/delivery.test.ts` | Direct |
| Courier payouts for online fees | Working and verified (records) | `admin_courier_payouts`, `admin_mark_courier_paid` | Admin web |

## 6. Messaging, notifications and support

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Buyer ↔ store conversations, photo attachments | Working and verified | 0011, 0012; `tests/db/people.test.ts` | Direct + `message-attachments` |
| Block and report a conversation | Working and verified | `set_conversation_blocked`, `report_conversation` | Direct |
| Real-time message delivery | Partially implemented | No Supabase Realtime; the thread page polls with `setInterval` | App can poll first, Realtime later |
| In-app notifications (bell, unread count) | Working and verified | `notifications` table, created by triggers | Direct |
| **Push notifications** | **Missing** | No push tokens table, no sender | Must be built (token table + Edge Function or Worker sender) |
| Email notifications (besides sign-up emails) | Missing | Only Supabase Auth emails | – |
| Help Center FAQ (5 languages) | Working and verified | `help.tsx`, `help-content.ts` | Reuse content |
| Support tickets, staff replies, internal notes | Working and verified | 0013; `tests/db/people.test.ts` | Direct |
| AI assistant | Requires external credentials | `api.assistant.tsx`, `claude.ts`, 0035; `tests/assistant.test.ts`, `tests/db/assistant.test.ts`. Needs `ANTHROPIC_API_KEY` + server secret | **Server** (call `/api/assistant`) |
| Terms of service and privacy policy pages | **Missing** | Footer links to `/help#terms` and `/help#privacy`, but the Help page has no such sections | **Required** for both app stores |

## 7. Growth programmes

| Feature | Status | Evidence | Mobile notes |
|---|---|---|---|
| Invite programme (codes, points, birr, withdrawals, milestones, competitions) | Working and verified | 0016, 0028; `tests/db/referral-points.test.ts` | Direct; withdrawals paid by hand |
| Affiliate marketers (creators, videos, commissions, payouts) | Working and verified | 0045; `tests/db/affiliates.test.ts`, `tests/affiliates.test.ts` | Direct; payouts by hand |
| Order source tracking (Facebook, Telegram, …) | Working and verified | `set_order_source`; `tests/db/sources.test.ts` | Direct (source = "app") |
| Social feed (planned migration 0030) | Missing | File never committed | – |

## 8. Admin panel (web, `/admin/*`)

All of the following are **Working and verified** (role checks in `roles.server.ts`, RPCs with reasons written to `admin_audit_log`, `tests/db/people.test.ts`, `go-live.test.ts`, `design.test.ts`, `analytics.test.ts`):

Overview stats · users (search, suspend) · stores (suspend, remove social links) · listings (remove) · digital review queue · reviews (hide) · reports (messages, reviews, photos, videos) · seller verifications · disputes · support tickets · payments and fees · payment gateways · promotions and Marzeneb's own accounts · couriers and deliveries · invite programme · affiliates · SEO · analytics (CSV, print) · AI assistant settings · site design, Watch layout, slides, sign-in buttons · banner ads · staff roles · audit log.

Mobile note: keep the admin panel on the web for the first app versions. It is large (27 pages), rarely used on phones, and the dashboards already have a phone layout.

## 9. Website-only platform features

| Feature | Status | Notes |
|---|---|---|
| Five languages including Arabic right-to-left | Working and verified (`tests/i18n.test.ts`) | Message files are plain TS and can be reused by the app. Amharic, Afaan Oromoo and Arabic still need native-speaker review (running guide). |
| PWA (manifest, service worker, offline page) | Working and verified (`tests/service-worker.test.ts`) | Replaced by the native app on phones |
| PWABuilder Android app `com.marzeneb.app` | Exists outside the repo | `assetlinks.json` only; see decision in 01 |
| Security headers, CSP with nonce | Working and verified (`tests/security-headers.test.ts`) | Not applicable to native app |
| SEO (sitemap, structured data, IndexNow) | Working and verified / IndexNow requires credentials (`INDEXNOW_KEY`) | Listings published from the app will not ping IndexNow unless the app calls a server endpoint |
| Analytics (cookieless visits) | Working and verified | App can call `record_page_view` with device "app" |
| Dark mode, dashboards with phone tab bar | Working and verified | Design reference for the app |

## 10. Count

Rows in the tables above (the admin panel in section 8 counted as one group of 27 pages, all working):

| Status | Rows |
|---|---|
| Working and verified | 60 (one of them, SEO, needs an IndexNow key for one part) + the admin panel |
| Partially implemented | 4 |
| Mock or simulated | 2 |
| Missing | 12 |
| Requires external credentials | 4 |
| Outside the repository | 1 (the PWABuilder Android app) |

The missing items that matter most for the mobile app: **account deletion, password reset, terms and privacy pages, push notifications.** The first three are store requirements.
