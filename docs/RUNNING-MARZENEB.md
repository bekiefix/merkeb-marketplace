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
