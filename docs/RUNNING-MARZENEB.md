# Running Marzeneb — the owner's guide

Marzeneb is live at your `https://marzeneb.<your-name>.workers.dev` address.
This guide covers everyday running, fixing problems, and what must happen
**before real users and real money**.

> ⚠️ Marzeneb is still a **prototype**: payments are **mock (test) only**. Do not
> tell people to pay or sell for real until section 7 is done.

---

## 1. Launch check (do this once now, and after big updates)

Open the live site on a phone and on a computer and tick each line:

- [ ] Home page loads, padlock 🔒 in the address bar
- [ ] Sign up → confirmation email → link returns to the **live** site, signed in
- [ ] Sign in / sign out; wrong password 11× → "Too many attempts…"
- [ ] Search, a category, a listing, add to cart, wishlist
- [ ] Checkout with a discount code → **test payment** → order shows "Paid"
- [ ] Seller: sees the new order → marks it shipped; buyer: "I received it" → review
- [ ] A digital product downloads
- [ ] Messages: send text + photo; 🔔 notifications appear
- [ ] Help Center search; open a support ticket; staff replies in `/admin/support`
- [ ] Report a problem (dispute) on an order; admin decides it in `/admin/disputes`
- [ ] Languages: አማርኛ, Afaan Oromoo, العربية (right-to-left), Français
- [ ] Install the app on a phone; airplane mode → "You're offline" page
- [ ] F12 → Network → page → Response Headers: `content-security-policy`,
      `strict-transport-security`, `x-frame-options: DENY`
- [ ] Supabase **Security Advisor**: no errors
- [ ] `docs/SECURITY-CHECKLIST.md` sections 1–4 ticked

## 2. Updating Marzeneb

1. Change the code and test locally: `npm run dev`, then `npm run check`.
2. `git add .` → `git commit -m "…"` → `git push`.
3. Cloudflare runs all tests and goes live **only if everything is green**.
   Watch it in *Cloudflare → Workers & Pages → marzeneb → Deployments / Builds*.

**Changing the database (a new migration):**
1. Add a **new** file, e.g. `supabase/migrations/0021_something.sql`.
   Never edit old migration files — they are already applied.
2. Run `npm run test:db` locally — it tests the new file too.
3. Run the file in the Supabase **SQL Editor** *before* pushing code that needs it.
4. Then push the code.

## 3. When something breaks

**Step 1 — undo the last update (rollback, about 1 minute):**
*Cloudflare → Workers & Pages → marzeneb → **Deployments*** → find the last
version that worked → **⋯** → **Rollback**.
Or in PowerShell: `npx wrangler rollback` and pick the version from the list.

- A rollback only changes the **code**. It does **not** undo database changes
  (migrations, orders, messages) — the older code must still fit the database.
- You can roll back to the 100 most recent versions; versions older than 30 days may be deleted.
- Then fix the mistake on your computer and push again.

**Step 2 — see the error messages:**
- *Cloudflare → Workers & Pages → marzeneb → **Logs*** (logs are switched on
  in `wrangler.jsonc` → `"observability"`), or
- live in PowerShell: `npx wrangler tail` (Ctrl + C to stop), then reload the broken page.
- Supabase: *Logs* (database / auth / storage).

**Common problems**

| What you see | Likely cause | Fix |
|---|---|---|
| "Supabase is not configured" | Secret missing | `npx wrangler secret put SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` |
| Confirmation link goes to localhost or shows an error | Supabase URL settings | *Authentication → URL Configuration*: Site URL + `https://<live>/**` |
| No confirmation emails | Free email sender limit | Wait an hour; set up custom SMTP (section 7) |
| Cloudflare build ❌ | A test failed | Open the build log, find the first red line, fix, push |
| Google: "Error 400: redirect_uri_mismatch" | Address missing at Google | Google Auth Platform → Clients → add `https://<live>/auth/callback` |
| "Google sign-in didn't finish…" every time | Google secrets missing or wrong | `npx wrangler secret put GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`; check `npx wrangler tail` |
| Images or fonts missing, "Content Security Policy" in Console | New outside service | Add its address in `app/lib/security-headers.ts` |
| Old version still showing in the installed app | App cache | Close and reopen the app; it updates by itself |

## 4. Staff (admin, moderator, support)

People sign up normally first. Then, in the Supabase **SQL Editor**:

```sql
-- give a role (admin | moderator | support)
insert into public.user_roles (user_id, role)
select id, 'support' from auth.users where email = 'person@example.com';

-- remove a role
delete from public.user_roles
where role = 'support'
  and user_id = (select id from auth.users where email = 'person@example.com');

-- who has which role
select u.email, r.role, r.created_at
from public.user_roles r join auth.users u on u.id = r.user_id
order by u.email;
```

- **admin**: everything, including suspensions, refund decisions, verifications.
- **moderator**: listings, reviews, reports — no money decisions, no suspensions.
- **support**: help tickets only.
- Give each person only the role they need. Remove roles when someone leaves.
- Every staff action is saved in the audit log (`/admin/audit`) and can't be edited.

### Payments and fees (`/admin/payments`, admin only)

- **🤝 Pay each other (free)**: buyers see the seller's telebirr / bank accounts on
  their order, send the money themselves and type the transaction number. The
  seller checks their own account and clicks **I received the money** (or
  **Money didn't arrive**). Marzeneb takes no fee and never touches the money.
  Sellers must add an account under *Seller dashboard → 💳 Payment accounts*,
  otherwise buyers can't check out with their items. Marzeneb rewards can't be
  used in this mode. Unpaid parts are released after 24 hours.
- **🏦 Pay through Marzeneb**: buyers pay at checkout (still simulated). Set the
  **commission** (0–30 %, taken from the seller's part) and the buyer's
  **service fee** (0–20 % plus 0–1,000 birr per order). Use 0 for none.
- A change only affects **new** orders. Each change needs a reason and is saved
  in the audit log.
- In "pay each other" mode Marzeneb can't see whether money really moved. If a
  buyer and seller disagree, ask both for the telebirr SMS / bank receipt.

### Couriers and delivery (`/admin/couriers`, `/admin/deliveries`)

- **Turn it on** in `/admin/deliveries` (admin): base fee + birr per km (straight
  line, every started km) and the longest trip. Buyers then see
  **🛵 Marzeneb courier** at checkout for physical items and drop a pin.
- Sellers set a private **📍 Pickup point** (Seller dashboard). Without it, buyers
  can't choose a courier for that seller.
- People apply at `/courier` (ID number, ID card photo, face photo, tip account).
  Admin or moderator **approve / reject / suspend** in `/admin/couriers`. While
  Marzeneb is a prototype, approve **sample IDs only**.
- Flow: order paid → job open → first courier accepts → seller taps *handed over*
  **and** courier taps *received* → on the way (live map) → *arrived* → buyer taps
  *I received the order* → courier taps *delivery fee received* → completed.
- The buyer pays the delivery fee **to the courier**; tips go straight to the
  courier's account. Marzeneb takes no share and can't see if the money moved.
- If a courier disappears before pickup, use **Take job back** in
  `/admin/deliveries`; the job opens again for other couriers.
- Location is only shared while a delivery is active and is deleted when it is
  delivered. The map tiles come from OpenStreetMap (free, fair-use limits —
  plan a paid map provider before heavy traffic).

### Live site rules (migration 0025)

- **No simulated payments on the live site.** `test_payments_enabled` is off, so
  the test payment pages are gone and nobody can mark anything "paid" with them.
  Only switch it on in a *separate test* Supabase project:
  `update public.platform_settings set test_payments_enabled = true where id;`
- **"Pay through Marzeneb"** stays unavailable until a real gateway (Chapa,
  Stripe…) is built in. The developer then sets `gateway_name` — never before.
- **Promotions**: add Marzeneb's telebirr / bank account in `/admin/promotions`.
  Sellers pay there and type the transaction number; check your app or
  statement, then click **Money received** (or **Not found**).
- **ID documents** (couriers and seller verification) are deleted after the
  decision; couriers keep only the last 4 ID digits.

### Digital products (`/admin/digital`, admin and moderator)

- New digital products, and changes to the title, description, photos or files
  of live ones, wait in **💾 Digital review**. Open the file, check it matches the
  description and isn't pirated or harmful, then **Approve** or **Send back**
  with a reason. For changes, the approved version stays on sale meanwhile.
- After payment the seller taps **Approve download** on the order (or marks it
  delivered). If they don't within 48 hours, the buyer is told to report a problem.

### Invite programme (`/admin/referrals`, admin only)

- **Settings**: points per counted invite, what 1 point is worth in birr, welcome
  points for the friend, the friend's minimum completed order (default 200 birr)
  and the minimum withdrawal. Every change needs a reason (audit log).
- An invite **counts** when the friend's order reaches the minimum and is
  **completed**. The inviter is paid only after their own first completed purchase.
- **Withdrawals**: send the money from Marzeneb's telebirr/bank, then click
  **Paid** with the transfer reference — or **Reject** (points return).
- **Milestones** (100 / 1,000 / 10,000 / 100,000 by default): points (money) are
  added automatically; gifts appear in "Milestone gifts to hand over".
- **Competitions**: create dates and prizes; the board shows "First L." and counts.
  You pay prizes yourself (or add points with "Correct points").
- Watch for fake accounts (⚠️ = 20+ invites). Ask your accountant how to record
  payouts and prizes (tax), and a lawyer about promotion rules.

## 5. Keys and secrets

- The live site's settings are Cloudflare **secrets**: `SUPABASE_URL`,
  `SUPABASE_PUBLISHABLE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
  `npx wrangler secret list` shows the names only.
- To change one: `npx wrangler secret put SUPABASE_PUBLISHABLE_KEY` → paste → Enter.
- **If a key leaks** (posted online, committed, in a screenshot):
  1. Supabase → *Settings → API Keys* → create a new key, then delete the old one.
     (Google secret: *Google Auth Platform → Clients → Marzeneb website → Add secret*, then disable the old one.)
  2. Put the new one in Cloudflare (`wrangler secret put …`) and in `.dev.vars`.
- Never put the **secret** key (`sb_secret_…`) anywhere in Marzeneb.

## 6. Free plan limits to watch

- **Cloudflare Workers (free)**: a daily request limit — check
  *Workers & Pages → Overview* for usage. Workers Builds: 3,000 build minutes/month, one build at a time.
- **Supabase (free)**: database and storage size limits, the project pauses
  after a period without activity, no downloadable daily backups.
  Check *Settings → Usage* (or *Billing → Usage*) weekly.

## 7. Before real users and real money

These are **not** done yet and each one needs its own building step:

1. **Payment gateway** — connect a real provider (e.g. Chapa) with *server-side*
   payment confirmation (signed webhooks). Until then buyers pay sellers directly.
2. **Seller payouts** — how and when sellers receive their money when buyers pay
   through Marzeneb (commission and service fee can already be set in `/admin/payments`).
   Before charging real fees, check licensing and VAT with your accountant.
3. **Legal** — business registration and licences, Terms of Service, Privacy
   Policy (Ethiopia has a personal data protection law), refund policy, and
   rules for prohibited items. Ask a local lawyer.
4. **Custom email sender** (SMTP) with your own domain.
5. **Supabase Pro** — daily backups and leaked-password protection.
6. **Own domain** (e.g. `marzeneb.et`) — *Cloudflare → marzeneb → Settings →
   Domains & Routes → Add custom domain*; then update Supabase *Site URL* and *Redirect URLs*.
7. **Native-speaker review** of Amharic, Afaan Oromoo and Arabic texts.
8. **Real ID checks** for seller verification — only with a proper process for
   storing and deleting documents. Until then, test documents only.
9. **Staff training** — how to handle disputes, reports and suspensions fairly.

## 8. Weekly routine (10 minutes)

- [ ] Cloudflare: any failed builds? any errors in Logs?
- [ ] Supabase: Security Advisor still clean; usage OK
- [ ] `/admin`: escalated disputes, open reports, waiting verifications, support tickets
- [ ] `/admin/audit`: unexpected staff actions?
- [ ] `npm outdated` once a month; update packages on a separate day and run `npm run check`

## 9. Payment gateways (Chapa, Stripe, PayPal)

Admin → **🔌 Payment gateways** switches each provider on/off and picks TEST or LIVE.
The **secret keys never go in the admin panel, the database, git or chat** — only in Cloudflare secrets (and `.dev.vars` on your own computer).

**One-time: the payment server secret** (lets only your server confirm payments)
1. Make a random secret in PowerShell:
   `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | % {[char]$_})`
2. Supabase → SQL Editor: `select private.set_payment_server_secret('PASTE-IT-HERE');` → Run. (Only a fingerprint is stored.)
3. `npx wrangler secret put PAYMENT_SERVER_SECRET` → paste the same value. Locally add `PAYMENT_SERVER_SECRET=...` to `.dev.vars`.

**Each gateway's keys** (`npx wrangler secret put NAME`, then paste the key when asked):
| Gateway | Secrets | Where to get them | Webhook to add |
|---|---|---|---|
| Chapa | `CHAPA_SECRET_KEY` | dashboard.chapa.co → Settings → API (test key starts `CHASECK_TEST`) | `https://YOUR-DOMAIN/webhooks/chapa` |
| Stripe | `STRIPE_SECRET_KEY` | dashboard.stripe.com → Developers → API keys (`sk_test_…`) | `https://YOUR-DOMAIN/webhooks/stripe`, event `checkout.session.completed` |
| Chapa (recommended) | `CHAPA_WEBHOOK_SECRET` | the "secret hash" you type in dashboard.chapa.co → Settings → Webhooks | — |
| Stripe (recommended) | `STRIPE_WEBHOOK_SECRET` | the signing secret (`whsec_…`) shown for the webhook endpoint | — |
| PayPal | `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` | developer.paypal.com → Apps & Credentials (Sandbox for test) | none needed |

**Safe order:** test keys → switch gateway ON in TEST mode → pay a small order with the provider's test card/number → check the order turns *Paid* → only then replace with live keys and choose LIVE.

How it stays safe: the browser's "I paid" is never trusted. The server asks the gateway with your secret key, the database checks the exact amount and currency, and a payment that arrives after the order expired is marked **late** for you to refund (listed on the gateways page).

PayPal charges in US dollars at the rate you set (birr per 1 USD) — update it when the rate moves. Telebirr is available through Chapa; a direct Telebirr connection needs Ethio Telecom's merchant API documents and agreement first.

## 10. Search engines (SEO)

What happens automatically:
- `/sitemap.xml` lists every active store, listing (with photos) and category; `/robots.txt` points search engines to it and keeps private pages (cart, checkout, account, staff) out.
- Every product, service, store and category page has a clear title, description, a canonical address, share previews (Telegram, Facebook, WhatsApp) and Google structured data (price in ETB, in stock / out of stock, star ratings, store, breadcrumbs).
- When a seller publishes, changes or pauses a listing, Bing, Yandex, Naver, Seznam and Yep are told within seconds (IndexNow). Google reads the sitemap instead.
- Sellers see a live **SEO score**, a **Google preview** and **keyword ideas** (from what buyers search on Marzeneb) while writing a listing.
- Admin → **🔎 SEO**: setup checklist, top searches, searches that found nothing, and listings that need better titles/descriptions/photos.

One-time setup (none of these are passwords; still, set them with wrangler, not in git):
1. Connect your domain to the Worker (Cloudflare → Workers → marzeneb → Settings → Domains & Routes), then `npx wrangler secret put SITE_URL` → `https://your-domain`.
2. Google Search Console → URL-prefix property → HTML tag → `npx wrangler secret put GOOGLE_SITE_VERIFICATION` (just the code) → deploy → Verify → Sitemaps → `sitemap.xml`.
3. Bing Webmaster Tools → Import from Google Search Console (or `BING_SITE_VERIFICATION`) → submit the sitemap.
4. IndexNow: `[guid]::NewGuid().ToString("N")` in PowerShell → `npx wrangler secret put INDEXNOW_KEY` → check `https://your-domain/indexnow.txt` → Admin → SEO → "Test IndexNow now".

New sites usually take days to weeks to appear in Google. Good titles, real descriptions and photos matter more than anything technical.

## 11. Analytics

- **Admin → 📈 Analytics** (admins see everything; moderators see counts without money) and **Seller → 📈 Analytics** (each seller sees only their own store). Read-only: nothing on these pages changes data.
- Periods: today, 7/30/90 days, 12 months, this year or any dates (up to 800 days), each compared with the period just before (▲▼ % and a dashed line).
- **Download CSV** for any table (opens in Excel / Google Sheets) and **Print / PDF** (choose "Save as PDF" in the print window).
- **Live now**: people on the site (or the seller's pages) in the last 5 minutes.
- Visits are counted by Marzeneb itself: no cookies and no IP addresses stored (a code that changes daily), robots and people with "Do Not Track" are skipped, visits older than 400 days are deleted. Optional: `npx wrangler secret put ANALYTICS_SALT` with any long random text.
- Storage: about 150 bytes per page view — 100,000 views a month is roughly 15 MB.

## 12. Courier delivery, step by step

1. Buyer pays (or the seller confirms a direct payment) → the job waits.
2. Seller clicks **Start preparing** → the job opens; approved couriers in the store's city get a 🛵 notification. Couriers see open jobs **nearest first** (the list refreshes every 30 s).
3. Courier **accepts** → taps **🧭 Navigate** (opens Google Maps) → at the store taps **I received the items**; the seller taps **🚚 Shipped with <courier>**.
4. Courier taps **🧭 Navigate** to the buyer, then **I have arrived**. Buyer, seller and staff see the courier move on the map (every ~10 s; staff: Admin → Deliveries).
5. Buyer taps **I received the order**, chooses **cash**, **transfer to the courier's account** or **online** (only when a payment gateway is on), and can add a tip (10/20/50 birr or any amount).
   - Cash / transfer: the courier taps **Fee received** → completed.
   - Online: the buyer pays on the gateway page → completed automatically; the money is **owed to the courier**. Pay it from **Admin → Deliveries → 💸 Pay couriers** and enter the transfer reference.

## 13. Profile photos, covers and store logos

- Users: **Account → 🖼️ Profile & store photos** — profile photo (round), wide cover, short "about" text. Shown in the header, on the account page and on the public profile page `/u/…` (kept out of Google). Email and phone are never shown.
- Sellers (same page): **store logo** (square) and **store cover** (wide) — shown on the store page, the "Sold by" box on product pages, product/service cards and store cards.
- Pictures are cropped and shrunk in the browser (drag to move, slider to zoom) and stored in the `profile-images` bucket. Replaced pictures are deleted automatically.
- They go live at once. Anyone signed in can tap **🚩 Report picture**; moderators decide in **Admin → 🖼️ Photos** (remove with a reason → the owner is told, or keep).

## 14. AI assistant (💬 button)

- Answers questions about Marzeneb (ordering, paying, delivery, selling, couriers, invite points, safety) in English, Amharic, Afaan Oromo, Arabic and French, and finds products and stores. It never sees orders, payments or passwords, and conversations are not stored.
- Uses Claude by Anthropic. Setup: console.anthropic.com → add credit and a spend limit → create an API key → `npx wrangler secret put ANTHROPIC_API_KEY` (and `.dev.vars` locally). The server secret from section 9 must also be set.
- **Admin → ✨ AI assistant**: on/off, model (Haiku = cheapest), daily questions per visitor / signed-in user, monthly budget (it stops by itself when reached), prices for the cost estimate, the **guide** it answers from (edit when rules change), a "Try it" box, and monthly usage.

## 15. New look, Designer role and home page banner ads

- **New layout:** dark header with search, account and cart; a second bar with **☰ All** (slide-in menu) and the Designer's links; a category bar whose items open a **mega menu** (subcategories + 4 popular items) on computers. Home page = slideshow + swipe rows. Category pages = "Popular in …" slideshow + filters on the left (a **Filters** button on phones).
- **Give someone the Designer role:** Admin → **🪪 Staff roles** → find the person → *Make 🎨 Designer* → write a reason. (Admin itself is still only given in the SQL Editor.)
- **Designer page:** `/admin/design` — colours (with a readability check and live preview), corners, font, logo, announcement bar, header menu, footer columns, home page rows, slideshow pictures. Press **Publish design**. Changes show within a minute. **History → Restore** undoes a change.
- **Banner ads:** sellers open **Seller dashboard → 🖼️ Home page banner ads**, upload a wide picture, choose days and pay to Marzeneb's account. Then: an **admin** confirms the payment and a **designer or moderator** approves the picture at `/admin/banners`. It goes live when both are done and stops by itself after the days paid. Price per day / max days / max live banners: admin, same page.
- "Popular" = sales in the last 30 days (×10) + page views + reviews (×3).

## 16. Store videos (YouTube and TikTok)

- **Sellers:** Seller dashboard → **🎬 My videos** → paste a YouTube link (watch, youtu.be or Shorts) or a TikTok video link → tag 1–5 of your own active products or services → **Add video**. It shows at once. Sellers see views, likes and buy clicks per video.
- **Buyers watch inside Marzeneb:** store page → **Videos** tab, the **▶ Watch** feed (swipe up/down, ↑ ↓ keys on computers), the home page "Watch and shop" row, and "Videos of this item" on listing pages. In Watch, the video on screen plays by itself and starts again when it ends (like TikTok). Browsers start it without sound; after the buyer taps the page once, the next videos start with sound. Only the video on screen loads, so phones don't download the others.
- **Buy from the video:** tapping a tagged item opens a quick view with **Add to cart** and **Buy now** / **Order now** — no need to leave the video.
- Marzeneb stores only the link; the video plays in YouTube's / TikTok's own player. The video must be public and allow embedding. If the seller deletes it on YouTube/TikTok, it stops playing here too.
- **Reports:** buyers press 🚩; moderators handle them at **Admin → 🎬 Reported videos** (remove = the seller gets a notification with the reason).
- Feed order: newer videos and ones with more views, likes and buy clicks come first.

## 17. Store social media links, short link and QR code

- **Sellers:** Seller dashboard → **🔗 Social media links and QR code** (or **Edit social media links** on their store page). Type a username or paste the profile link for TikTok, Instagram, Facebook, Telegram, YouTube, WhatsApp (Ethiopian numbers like 0911 22 33 44 are fine), X, LinkedIn or a website (https only). Empty = hidden.
- **Buyers see them:** one line of small round logo icons in the store info box, under the seller box on every listing, on the owner's profile and next to the store name in Watch. Pointing at an icon shows the @username; a click/tap opens the profile in a new tab (Marzeneb stays open).
- **Marzeneb icon** (gold, last in the line): opens a small menu with the short link `yoursite/@store-slug`, **Copy**, **Share** and **QR code** (download a print-ready PNG).
- **Real logos:** run `npm install -D simple-icons` then `node scripts/social-icons.mjs` once (and again after updating simple-icons). It copies the logo shapes into `app/components/social-icon-paths.ts` — commit that file. Logos the package doesn't include (e.g. LinkedIn in newer versions) show a coloured badge.
- Marzeneb saves only the username and builds the link itself, so a link can only go to the real network.
- **Staff:** Admin → Stores → **Remove social links** (the seller is told why).

## 18. Watch page layout (Designer)

- Admin → **🎨 Site design** → **▶ Watch page**. Move the parts under each video up or down (Buy now items, social icons, store, title, caption), hide parts, choose where Like/Share/Views go (right side, bottom row or hidden), Buy item size (small or big cards), Buy button colour and text (in 5 languages), and how dark the shade over the video is. The phone preview changes as you edit.
- Default: **Buy now items first, social icons second**, then store, title and caption.
- **Publish Watch layout** (with a short reason). Visitors see it within a minute; **History → Restore** undoes it.

## 19. Video comments, sharing and store followers

- **Watch side buttons (like TikTok):** store picture with **+** (follow without leaving the video; ✓ when following) → ♥ like → 💬 comments → ↗ share → 👁 views.
- **Comments:** signed-in people comment and reply (one level of replies); comments show at once; ♥ likes on comments. The store owner sees a **Store** tag on their own comments, can **Pin** one comment to the top and **Delete** comments on their videos. Authors delete their own; moderators delete any. 100 comments per person per day.
- **Share pop-up:** Telegram, WhatsApp, Facebook, X (with the video title, product name and link), Copy link, More (the phone's own share menu — TikTok, Instagram and every other app), and a QR code. Share count shows under the button. **Report video** moved into this pop-up.
- **Followers:** **+ Follow** button and follower count on the store page. Followers get a notification when the store posts a video or publishes a new listing (once per listing).
- Notifications: store owners hear about new comments; people hear about replies to their comments.

## 20. Dashboards (My account, Seller, Courier, Staff)

- All dashboards share one frame: **menu on the left** (folds into ☰ on phones), **top bar** (search, 🌙 dark mode, 🔔, your picture menu) and a **bottom tab bar on phones**. Red bubbles show counts (orders to ship, payments to check, disputes, tickets…).
- **Profile card** at the top of the menu: your photo and role; sellers see their store and **View my store**.
- **Switch areas** from your picture (top right, also in the marketplace header): My account · My orders · Seller dashboard (or Open a free store) · Courier (or Deliver with Marzeneb) · Staff area (staff only) · Sign out.
- **First pages:** number cards, a small chart (sales / orders / deliveries), a **To do** list and recent activity — `/account`, `/seller`, `/courier`, `/admin`.
- **Search** in the top bar finds: sellers — orders and listings; staff — users, stores, listings; buyers — their orders; couriers — their deliveries.
- **Dark mode** is remembered on that device.
- Staff menus follow roles automatically (edit `app/modules/dashboard/nav.ts` to add a page to a menu).

## 21. Facebook & Instagram for stores

Facebook doesn't let websites put listings into **Facebook Marketplace** automatically (only Meta's approved partners such as eBay), and **Facebook/Instagram Shops** are not open to businesses in Ethiopia. So Marzeneb gives sellers these tools instead — every link brings buyers to the Marzeneb product page:

- **Seller dashboard → 📘 Facebook & Instagram**
  1. **Product feed** link (`/feeds/meta/<store>.csv`) to paste once into Meta Commerce Manager → the store's products can run as Facebook/Instagram **catalog ads** (paid to Meta) that open Marzeneb.
  2. **Share to Facebook** for each product (Page, profile or group) — Facebook shows the photo, name and price.
  3. **Marketplace text**: title, price, description with the Marzeneb link, and the photo to download, for sellers who list by hand on Facebook Marketplace.
  - Cards and a table show visits, orders and sales that came from Facebook/Instagram (and other sources).
- **Orders by source:** when a buyer arrives from Facebook (or Telegram, Google, a campaign…) and orders in the same visit, the order is marked with that source. Only the word ("facebook") is saved; nothing about the person.
- **Continue with Facebook** (sign-in): appears on the sign-in and sign-up pages as soon as Facebook is switched on in Supabase:
  1. developers.facebook.com → **Create app** (type: Consumer / "Authenticate and request data from users with Facebook Login").
  2. Facebook Login → Settings → **Valid OAuth Redirect URIs**: `https://<your-project>.supabase.co/auth/v1/callback`.
  3. Copy the **App ID** and **App secret** into Supabase → Authentication → Sign In / Providers → **Facebook** → Enable → Save.
  4. In Supabase → Authentication → URL Configuration, add your site address (and `http://localhost:5173`) to **Redirect URLs**.
  5. Put the Facebook app **Live** (it needs a privacy policy address: `https://<your site>/help#privacy`).
  Never paste the App secret into chat or into the code — only into Supabase.
- **On/off switch:** Admin → 🎨 Site design → **🔐 Sign-in buttons**. Designers and admins can hide or show “Continue with Facebook” at any time (it shows only when the switch is on **and** Facebook is enabled in Supabase). Needs migration 0043.

## 22. Video sound and Facebook / Snapchat videos

- **Sound:** browsers (Chrome, Safari, phones) only let a video start by itself **with sound** after the visitor has tapped or clicked the page once. So the first video in Watch starts silent with a **🔇 Tap for sound** button; after one tap anywhere, the sound turns on (YouTube and TikTok without restarting, Facebook restarts with sound) and every next video plays with sound.
- **More platforms:** sellers can add public videos from **Facebook** (…/videos/…, /watch?v=…, /reel/…, fb.watch/…, /share/v/…) and **Snapchat Spotlight** (snapchat.com/spotlight/…, t.snapchat.com/…). Facebook and Snapchat don't share a title or picture, so the seller types the title. Run migration 0044.
- Limits of the other players: Facebook and Snapchat videos don't repeat by themselves, and Snapchat's player has its own sound button (Marzeneb can't switch it on).

## 23. Affiliate marketers

Creators make videos about sellers' products, post them on their social media, and earn a commission from each sale. Run migration **0045**.

- **Switch:** Admin → Money → 🎥 **Affiliates** → *Program switch*. It works only when buyers pay through Marzeneb (Payments & fees → "platform" mode with test payments or a gateway) **and** the switch is on. Turn it off any time: affiliate videos are hidden and new sales stop earning; money already earned is still paid. You also set how many days a visit counts (default 7) and the highest percent sellers may offer.
- **Creators:** anyone signed in opens **My account → Affiliate** (`/affiliate`), applies with their social media links and a telebirr / CBE Birr / M-PESA / bank account. An admin approves them in Admin → Affiliates (check the accounts are real). Their public page is `/a/<username>`.
- **Sellers:** Seller dashboard → Grow → 🎥 **Affiliate marketers**: open a product with a percent (e.g. 10%) or a fixed amount per item (e.g. 50 birr). Videos from creators wait there; the seller watches and approves or rejects (with a note). Approved videos show on the creator's page, in ▶ Watch, on the store's Videos tab and on the product page, marked "Video by @username".
- **How a sale counts:** the buyer watches the creator's video in Marzeneb, opens their page, or opens any link with `?aff=<username>` — then buys a product that is tagged in an approved video of that creator within the set days, on the same device. The visit is kept in the buyer's browser (no cookie, nothing personal).
- **Payment:** the commission waits until that seller order is **completed** with no refund and no open dispute. Then it appears in Admin → Affiliates → *Commission to pay*. Send the money yourself (telebirr or bank), type the transaction number and press **Mark paid** — the creator is notified. The commission is the seller's cost: keep the same amount from the seller's payout (sellers see it on their Affiliates page). A refund or cancelled order cancels the commission.
- Sellers can't be affiliates of their own store; each video tags products from one store only.

## 24. Password reset, business sellers and deleting an account

Run migration **0046**. It is needed by the Marzeneb mobile app too.

- **Forgot password:** the sign-in page now has *Forgot your password?* (`/forgot-password`). The person gets an email link and chooses a new password at `/reset-password`. The page gives the same answer whether or not the email has an account, and it is speed-limited like sign-in.
  - Supabase → Authentication → URL Configuration → **Redirect URLs** must include `https://<your site>/auth/confirm**` (it already does if sign-up emails work).
  - The email itself is Supabase → Authentication → Email Templates → **Reset password**. The default template works.
- **Business sellers:** every store is now *individual* (the default) or *business*. A business seller can save a legal name, TIN (10 digits), trade licence number and address. These are private: only the store owner and staff (moderators and admins) can read them. The public only sees "business".
- **Delete account** (`/account/delete`, linked at the bottom of My account): Google Play and the App Store require this page.
  1. The person asks. They get a notification and can cancel for **14 days**.
  2. If they still have unfinished orders, deliveries, disputes or a points withdrawal, the page lists them. Staff roles must be removed by an admin first.
  3. After 14 days, an admin completes it with the database function `admin_complete_account_deletion` (an admin page for this comes with the moderation phase). It replaces the name, phone and address with "Deleted user", removes the store's listings, cart, wishlist, follows, notifications and comments, and keeps order, payment and dispute records, which the other people in them and the law need.
  4. Then remove the sign-in itself in Supabase → Authentication → Users → the person → **Delete user** (or ban). If Supabase refuses because old orders point to the user, choose **Ban** instead: the person can no longer sign in, and all their personal data is already gone.

## 25. Product specifications, product location and reported products

Run migration **0047** (after 0046). The Marzeneb mobile app uses it too. It changes no existing product.

- **Specifications:** physical products and services can list up to 20 details like "Storage: 128 GB" (one per line in the listing form). They show in a table on the product page. Digital products don't take them, because their text is checked by staff.
- **Location:** a product can name its own city ("Location (optional)" in the form). When empty, the store's city is used, as before. The city filter in search uses the product's city first.
- **Reporting a product:** signed-in people can report a product (prohibited item, scam, counterfeit, wrong category, offensive, other) from the mobile app. One open report per person per product, at most 10 reports a day, and you can't report your own. Staff review them at **Staff → Reported products** (`/admin/product-reports`): *Remove product* hides it and tells the seller why; *Keep it* dismisses the reports. Both need a reason and are written to the audit log.

## 26. Paying from the Marzeneb mobile app

No migration. The app uses the same cart, checkout (`place_order`), orders and payment rules as the website.

- **How the app pays online:** the app asks `/api/mobile/pay` (with the user's sign-in token, never a price). The website's server starts the Chapa/Stripe/PayPal checkout with its own secret keys and gives the app the payment page. After paying, `/pay/return/...` asks the gateway with your secret key, settles in the database, then sends the browser back into the app (`marzeneb://pay-done`). The app then reads the order from the database. Nothing the phone says counts as "paid".
- **Webhook signatures (new, recommended):** set `CHAPA_WEBHOOK_SECRET` and/or `STRIPE_WEBHOOK_SECRET` (section 9). When set, a webhook without a valid signature is refused (401) before anything is looked up. Without them it still works as before, because every webhook is checked with the gateway's verify API anyway.
- **Test payments in the app:** with test payments on (test databases only, never the live site), the app shows a yellow "Test payment · no real money" box with Succeed / Fail / Cancel, exactly like `/pay/mock`.
- **Pay each other:** the app shows each seller's accounts and sends the transaction number. Only the seller's confirmation marks it paid; a screenshot is never accepted as proof.
- **Adding telebirr or CBE Birr directly** (without Chapa): needs the provider's merchant agreement and API documents. A developer then adds one "adapter" in `app/modules/payments/gateways.ts` (create + verify), the name in the `payment_gateways` table, and tests. Nothing else changes.


## 27. Social feed (Marzeneb mobile app)

Run migration **0048** (after 0047). It adds new tables only and changes no existing row.

- **What people can do (in the app):** post text, up to 10 photos, a YouTube/TikTok/Facebook/Snapchat link and up to 5 tagged products; a seller can post as their store. Like, save (private), share, comment and reply (one level), follow people and stores, report posts and comments, and block people.
- **Who may do what:** only the author edits or deletes their post or comment; the post's author may also delete comments on their post. Staff can't edit anyone's words; they *remove* with a reason. Every write goes through a database function, nobody can write the tables directly (row-level security on all nine tables).
- **Blocking:** both people stop seeing each other's posts and comments, can't like, comment on or follow each other, and their follows (people and stores) are removed. Unblock in the app under Account → Blocked people.
- **Feed order ("For you"), no AI:** newest first, with a head start of 24 hours for people and stores you follow, up to 12 hours for likes, comments and shares, and 2 hours for posts that show a product. "Following" is newest first. The app explains this under ⓘ.
- **Sponsored:** the feed shows at most one paid promotion (the existing `promotions`, section on promoted listings) after every six posts, labelled "Sponsored". No new payment.
- **Photos:** stored in the new public bucket `post-images`, in each person's own folder (`{user id}/posts/…`), at most 5 MB, JPEG/PNG/WebP. The app shrinks photos to 1600 px before upload.
- **Staff:** the database functions `staff_post_reports()`, `staff_decide_post_report(...)` and `staff_set_post_removed(...)` are ready and logged in the audit log; the staff screens for them come with the moderation phase. Until those screens exist, an emergency removal is possible by calling `staff_set_post_removed` as a staff account (it checks the role itself).
- **Shared links:** `/post/<id>` on the website shows the post read-only (photos, products, counts) with "Like, comment and follow in the Marzeneb app". Removed or deleted posts show "no longer available".


## 28. Uploaded short videos (Marzeneb mobile app, Cloudflare Stream)

Run migration **0049** (after 0048). It adds columns and functions, and changes no existing row. It also fixes a bug from 0037: saving a video **thumbnail** (TikTok links) failed with "invalid regular expression", because PostgreSQL allows at most 255 repeats in a pattern and the rule said 500.

**What it does:** sellers record or pick a vertical video (3 seconds to 3 minutes, at most 300 MB, MP4/MOV/WebM/3GP) in the app, tag 1 to 5 of their products, and upload it. Cloudflare Stream stores it, converts it to adaptive streaming (several qualities, so slow connections still play), makes the thumbnail and delivers it. It then shows in the app's **Videos** tab, on the website's Watch page and on the store page, with likes, comments, shares, follows, reports and the "Buy" button, exactly like link videos.

**Why Cloudflare Stream and not Supabase Storage:** Supabase Storage keeps the file as it is (one big MP4). It doesn't make lower qualities, so a phone on a slow connection downloads the full-quality file or stalls, and every view is paid as egress ($0.09/GB after the Pro plan's 250 GB). Stream converts for free, charges $5 per 1,000 minutes stored and $1 per 1,000 minutes watched, bandwidth included. Full comparison: the mobile repo's `docs/14-short-videos.md`.

**Set up (once):**
1. Cloudflare dashboard → **Stream** → subscribe (starts at $5/month for 1,000 minutes of storage).
2. Cloudflare dashboard → My Profile → **API Tokens** → Create token → Custom → permission **Account · Stream · Edit**, for your account only. Copy it.
3. Add the Worker secrets (Workers & Pages → **marzeneb** → Settings → Variables and Secrets, type Secret), or `npx wrangler secret put …`:
   - `CF_STREAM_ACCOUNT_ID`: your account id (32 characters, on the dashboard's right side).
   - `CF_STREAM_API_TOKEN`: the token from step 2.
   - `PAYMENT_SERVER_SECRET` must already be set and saved in the database (section 9). Uploads use it too.
4. Tell Cloudflare where to send "video ready" messages, then save the secret it answers with:
   ```
   curl -X PUT "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/stream/webhook" \
     -H "Authorization: Bearer <API_TOKEN>" -H "Content-Type: application/json" \
     --data '{"notificationUrl":"https://<your-domain>/webhooks/stream"}'
   ```
   Copy `result.secret` into the Worker secret `CF_STREAM_WEBHOOK_SECRET`.
   Without the webhook, uploads still work (the app asks every few seconds and the server asks Cloudflare), the webhook just makes them appear faster.

**Safety:**
- The phone never gets the API token. `/api/mobile/videos` (with the user's sign-in token) first lets the database check the seller, store, limits and products, then asks Cloudflare for a **one-time, resumable upload address** that expires after 6 hours and refuses videos longer than 3 minutes. The phone sends the file there in 5 MB pieces and continues where it stopped after a broken connection.
- Only the server (server secret) can link a database row to a Cloudflare video or mark it ready, and it asks Cloudflare itself rather than trusting the webhook body. Webhooks need a valid signature (`Webhook-Signature`, at most 5 minutes old).
- Nobody but the owner sees a video while it is processing or after it failed (with the reason: not a video, too long, too short…).
- Limits: 10 uploads a day per seller, 3 unfinished at a time.
- Deleting a video (app or website) also deletes the file at Cloudflare. Failed uploads are cleaned up after a day. Videos staff remove stay stored as evidence until the seller deletes them.


## 29. Live messages (Marzeneb mobile app, Supabase Realtime)

Run migration **0050** (after 0049). It changes no existing row and keeps the website's messages working as before.

**What it does:** when someone sends a message, or reads or blocks a chat, the database sends a tiny signal to each of the two people on their own private Realtime channel `inbox:<their user id>`. The signal holds only ids, never the text. The app then loads the new message through the normal row-level security, so it appears in a second instead of on the next refresh. Each signed-in phone keeps **one** channel open, however many chats it has.

**Who can listen:** only the owner of the id can join `inbox:<id>` (a policy on `realtime.messages`). Nobody can send on these channels except the database itself.

**Blocking:** if one person blocked the other in the app (Account → Blocked people), they can no longer start a chat or send each other messages. Older messages stay readable for both. Blocking one chat (the chat's own menu) works as before.

**Shared products:** a message can now be just a product card (the product's title is saved as its text), for products of the store the chat is with.

**Set up (once):** nothing to install. Realtime is part of Supabase.
- Optional, recommended: Supabase → Project Settings → **Realtime** → turn off **Allow public access**, so only private channels (with the policy above) can be used. The website doesn't use Realtime, so nothing else is affected.
- If Realtime is ever down or switched off, messages are still saved and the app shows them when you open the chat or pull to refresh.
