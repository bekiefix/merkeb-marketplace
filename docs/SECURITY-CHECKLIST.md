# Marzeneb — Security checklist before going online

Tick each box (change `[ ]` to `[x]`) when it's done. Dashboard menu names
can move a little over time — if you can't find a setting, use the search box
in the Supabase dashboard.

> Never paste keys, passwords or screenshots of key pages into chats, issues or
> commits. Only the **publishable** key (`sb_publishable_…`) belongs in the app.

---

## 1. Supabase → Authentication

- [ ] **Confirm email is ON**
  *Authentication → Sign In / Providers → Email → "Confirm email"*
  People must click the link in their email before they can sign in.

- [ ] **Password rules match the app**
  Same page, password settings: minimum length **10**, require **lowercase,
  uppercase and digits**. (The app already checks this; Supabase checks it again.)

- [ ] **Allowed web addresses (URL Configuration)**
  *Authentication → URL Configuration*
  - **Site URL**: your live address, e.g. `https://marzeneb.<your-account>.workers.dev`
    (set this in Phase 12, after deploying).
  - **Redirect URLs**: only your own addresses
    - `http://localhost:5173/**`
    - `https://<your-live-address>/**`
  - ❌ Remove anything that allows other websites (like `https://*` or `*`).
    `/**` after YOUR address is fine: it only allows pages on your own site.

- [ ] **Rate limits look sensible**
  *Authentication → Rate Limits* — keep the defaults or lower them.
  Marzeneb also limits sign-in and sign-up to 10 tries per minute itself.

- [ ] **Real email sender before launch** (Custom SMTP)
  *Authentication → Emails → SMTP Settings*
  Supabase's built-in sender is only for testing and sends very few emails per
  hour. Before real users sign up, connect an email service (e.g. Resend, Brevo, Amazon SES).

- [ ] **Leaked password protection** — *Pro plan and above only*
  When you upgrade, turn on "Prevent use of leaked passwords" (blocks passwords
  that appeared in known data breaches). On the free plan the Security Advisor
  will keep showing a warning about this; that's expected.

## 2. Supabase → Database and API

- [ ] **Security Advisor shows no errors**
  *Advisors → Security Advisor* (or *Database → Advisors*). Fix every **error**.
  Expected warning on the free plan: leaked password protection (see above).

- [ ] **Only the `public` schema is exposed to the API**
  *Settings → Data API → Exposed schemas*: `public` (and `graphql_public`) only.
  ❌ Never add `private` — it holds the internal safety checks.

- [ ] **All 21 migrations are applied** and `npm run test:db` is green.

- [ ] **Storage buckets**
  *Storage*: `verification-docs`, `digital-files` and `message-attachments`
  must be **private** (no "Public" label). Only `listing-images` is public.

- [ ] **Secret key never used in the app**
  *Settings → API Keys*: the app only uses the **publishable** key. If a secret
  key was ever shared or committed by mistake: create a new one and delete the old one.

- [ ] **Backups** — the free plan has no downloadable daily backups. Before
  real money or real users, consider the Pro plan (daily backups).

## 3. Your accounts

- [ ] **Two-factor login (2FA)** on your **Supabase**, **GitHub** and
  **Cloudflare** accounts (each has it under account / security settings).
- [ ] **GitHub**: repository → *Settings → Code security* → turn on
  **Secret Protection / push protection** if it's offered for your repository
  (it stops commits that contain keys).
- [ ] `.dev.vars` and `.env` are **not** on GitHub (check the repository files list).

## 4. Cloudflare (Phase 12)

- [ ] Supabase settings added as **secrets/variables** in Cloudflare, not in code.
- [ ] `AUTH_LIMITER` (in `wrangler.jsonc`) is deployed — sign-in speed limit.
- [ ] After deploying, check the headers: open the site, **F12 → Network** →
  click the page → *Response Headers* shows `content-security-policy`,
  `strict-transport-security` and `x-frame-options: DENY`.

## 5. Already built into Marzeneb (no action needed)

- Row-level security on every table; tested by `npm run test:db` (50 tests).
- Prices, stock, discounts and refunds are calculated by the database only.
- Payments are **mock** (test) only — no real payment provider is connected.
- Every admin action needs a reason and is saved in an audit log nobody can edit.
- Security headers: script rule with a new nonce per page, no framing,
  no camera/microphone/location access, https only.
- Sign-in / sign-up limited to 10 tries per minute per address and per email.
- Sign-in links can only point to pages on Marzeneb.
- The app (service worker) never stores pages with private data.
- Translations are drafts — have native speakers review Amharic and Afaan Oromoo.
