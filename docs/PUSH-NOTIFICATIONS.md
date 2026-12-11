# Phone notifications (Web Push) — setup

Free: no paid push service. Works in the Marzeneb Android app, Chrome, Edge and
Firefox, and on iPhone once Marzeneb is added to the Home Screen (iOS 16.4+).

People turn it on themselves on the **🔔 Notifications** page
("Turn on phone notifications"). They get a phone notification for every new
in-app notification (orders, payments, deliveries, reviews, support, disputes…)
and for new chat messages (one per conversation until they read it).

Until the steps below are done, the button is hidden and nothing is sent.

## One-time setup (about 10 minutes)

1. **Run the database migration.** Supabase → SQL Editor → paste
   `supabase/migrations/0046_push_notifications.sql` → Run.
   It only adds new tables/functions; nothing existing changes.
2. **Make sure the server secret is set** (`PAYMENT_SERVER_SECRET`, owner's
   guide section 9). Push uses the same secret. If you already set it up for
   payments or the AI assistant, skip this.
3. **Make the VAPID keys** on your PC: `node scripts/vapid-keys.mjs`
   It prints two lines. Keep the private one secret.
4. **Save them as Cloudflare secrets:**
   - `npx wrangler secret put VAPID_PUBLIC_KEY` → paste the public value
   - `npx wrangler secret put VAPID_PRIVATE_KEY` → paste the private value
   - optional: `npx wrangler secret put VAPID_SUBJECT` → `mailto:your@email`
     (default: the contact email)
   Or: Cloudflare dashboard → Workers & Pages → marzeneb → Settings →
   Variables and Secrets → Add (type **Secret**).
   Locally, add the same lines to `.dev.vars` (never commit it).
5. **Deploy** (`npm run deploy`, or merge to main). The Worker checks the queue
   once a minute (cron trigger in `wrangler.jsonc`).
6. **Test:** open Marzeneb on your phone → 🔔 Notifications → Turn on →
   from another account send yourself a chat message. Within about a minute
   the phone shows it.

Never change the VAPID keys after launch: every phone would have to turn
notifications on again.

## How it works (for developers)

- `public.push_subscriptions`: one row per phone; people see/remove only theirs
  (`save_push_subscription`, `delete_push_subscription`).
- Triggers on `public.notifications` and `public.messages` put items in
  `private.push_outbox` (only for people who have a phone saved).
- The Worker's `scheduled` handler (`workers/app.ts` →
  `app/modules/push/push.server.ts`) takes up to 50 items with
  `server_take_push_batch(secret)`, encrypts each message for the phone
  (RFC 8291) and signs it (VAPID, RFC 8292) in `app/modules/push/webpush.ts`,
  and posts it to the push service. Dead addresses (HTTP 404/410) are removed
  with `server_drop_push_subscriptions(secret)`.
- The Worker only ever sends to the real push services (Google FCM, Mozilla,
  Microsoft, Apple), never to other addresses.
- The service worker (`public/sw.js`) shows the notification and opens only
  Marzeneb pages when it is tapped.

## Cost

Cloudflare cron triggers and Web Push are free. The minute check is one small
database call when push is set up (about 1,440 a day), well inside the
Supabase free plan. It also keeps the free Supabase project from pausing.
