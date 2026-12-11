# Account deletion — how staff handle a request

Google Play requires that people can delete their account **inside the app** and
**from a web page**. Both lead to `/account-deletion`:

- In the app/website: **My account → Delete your account**, or the footer link.
- On the web: `https://<your domain>/account-deletion` — put this address in
  Google Play Console → App content → Data safety → Account deletion.

## What happens when someone presses "Request account deletion"

1. They must type `DELETE` to confirm.
2. A support ticket is created with category **account** and the title
   **"Account deletion request"**. It appears in **Admin → Support** like any
   other ticket, and the person sees it under **Help → My tickets**.
3. Nothing is deleted automatically. A staff member finishes the request
   **within 30 days** (the promise on the page — change `DELETION_DAYS` in
   `app/modules/legal/legal.ts` if you change it).

People who can't sign in use **Contact support** (or the privacy email, once
filled in) from their account's email address. Check the account is theirs first.

## Steps for staff

1. **Check for unfinished business** in the admin area: open orders (as buyer or
   seller), disputes, unpaid seller payouts, courier jobs. Reply on the ticket
   and ask them to finish these first, or wait until they are done.
2. **Hide their public content:** suspend their store and listings
   (Admin → Stores / Listings) and remove their videos (Admin → Videos).
3. **Delete the login** in Supabase → Authentication → Users → find the email →
   **Delete user**. Most of their data is removed automatically with it
   (profile, cart, wishlist, store, listings, messages they own, etc.).
4. **If Supabase refuses** because the person has past orders (orders must be
   kept for tax records): instead,
   - in Admin → Users, suspend the account;
   - in Supabase → Table editor → `profiles`, set `display_name` to
     `Deleted user` and clear `phone`; remove their profile photo;
   - in Supabase → Authentication → Users, change the email to
     `deleted-<first 8 characters of the user id>@deleted.invalid` so they
     can no longer sign in and the address is no longer stored.
5. **Reply on the ticket** that the account is deleted, then close it.

## Later improvement (needs approval)

An **Admin → Users → "Complete deletion"** button that does steps 2–4 in one
safe database function. That needs a new migration, so it was left out of the
first version on purpose.
