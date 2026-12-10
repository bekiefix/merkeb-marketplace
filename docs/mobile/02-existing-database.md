# 02 — Existing database

Source: the 44 files in `supabase/migrations/` (0001 → 0045, 0030 missing), applied in order to a throw-away PostgreSQL (PGlite, the same harness `npm run test:db` uses) and then read from the PostgreSQL catalogue. **Production was not read.** If production is missing a migration, it will differ from this document.

## 1. Size

| Object | Count |
|---|---|
| Tables in `public` | 73 |
| Tables in `private` (never exposed to the API) | 2 (`payment_server_secret`, `assistant_daily`) |
| Views | 0 |
| Enums | 12 |
| Foreign keys | 141 |
| RLS policies (tables + storage) | 122 |
| Triggers | 51 |
| Functions in `public` callable by clients (RPCs) | 186 (23 also by anonymous visitors) |
| Functions in total, of which `SECURITY DEFINER` | 282, 266 (every one has a fixed `search_path`) |
| Storage buckets | 8 |

## 2. Design rules the mobile app must follow

1. **RLS is on for every table** (tested by `tests/db/schema.test.ts`).
2. **Reads**: clients read tables directly. Many tables use column-level grants (`revoke all` then `grant select (col, …)`), so `select *` can fail. The app must ask for named columns, like the website does.
3. **Writes**: almost all writes go through `SECURITY DEFINER` RPCs that check who you are, validate the input, and log admin actions. Direct table writes are only allowed for: `cart_items`, `wishlist_items`, `stores` (insert/update own, limited columns), `listings` (own store, limited columns), `listing_images`, `listing_files`, `coupons` (own store), `profiles` (`display_name`, `phone`, `preferred_language`, `active_mode`).
4. **Money** is integer minor units (`*_minor`, `bigint`) plus a currency code (ETB). Prices, totals, discounts, commission and refunds are computed in the database (`place_order`, `preview_coupon`, `estimate_courier_fees`). The app must never compute a price it sends.
5. **Expiry is lazy**: there is no `pg_cron`. Unpaid orders are expired by `private.expire_stale_orders()` when the next order-related function runs.
6. **Staff checks** use `private.is_admin()`, `is_moderator()`, `is_designer()`, `is_support_staff()`, `has_role()`, `owns_store()`.

## 3. Enums

| Enum | Values |
|---|---|
| `department` | physical, digital, service |
| `item_condition` | new, used, refurbished |
| `listing_status` | draft, active, paused, removed |
| `order_status` | pending_payment, paid, cancelled |
| `seller_order_status` | awaiting_payment, paid, processing, shipped, delivered, completed, cancelled |
| `payment_status` | initiated, succeeded, failed, cancelled, refund_requested, refunded |
| `review_status` | published, hidden |
| `report_reason` | spam, scam, abuse, prohibited_item, other |
| `report_status` | open, reviewed, dismissed |
| `staff_role` | admin, support, moderator, designer |
| `store_status` | active, suspended |
| `verification_status` | unverified, pending, verified, rejected |

## 4. Tables by domain and how they relate

```
auth.users ─┬─ profiles (1:1, private: phone, language, suspension, referral code)
            ├─ public_profiles (1:1, public: display name, avatar, cover, bio)
            ├─ user_roles (staff roles)
            ├─ stores (owner_id) ── listings ─┬─ listing_images
            │        │                        ├─ listing_files ── download_events
            │        │                        ├─ reviews ── review_reports
            │        │                        └─ categories (category_id, tree via parent_id)
            │        ├─ store_social_links, store_pickup_locations, store_follows
            │        ├─ seller_payment_accounts (telebirr / bank for direct payment)
            │        ├─ coupons ── coupon_redemptions
            │        ├─ promotions (promotion_plans) · banner_ads
            │        ├─ verification_requests
            │        └─ store_videos ─┬─ store_video_items (tagged listings)
            │                         ├─ store_video_likes, video_reports
            │                         └─ video_comments ── video_comment_likes
            ├─ cart_items, wishlist_items (→ listings)
            ├─ orders (buyer) ─┬─ seller_orders (one per store) ─┬─ order_items (→ listings)
            │                  │                                 ├─ seller_order_events (status log)
            │                  │                                 ├─ deliveries (courier job) ── courier_ratings
            │                  │                                 └─ disputes ─┬─ dispute_messages
            │                  │                                              └─ refunds
            │                  ├─ payments ── payment_events (idempotent webhook log)
            │                  └─ gateway_checkouts (Chapa / Stripe / PayPal sessions)
            ├─ conversations (buyer ↔ store) ── messages, message_reports
            ├─ notifications
            ├─ support_tickets ── support_messages
            ├─ couriers (application + payout account)
            ├─ referrals, vouchers, referral_points, referral_withdrawals, referral_milestone_awards
            └─ affiliates ── affiliate_offers (per listing), affiliate_commissions (per seller order)

Singletons / settings: platform_settings (payment mode, fees, delivery prices, test payments switch, gateway),
payment_gateways, marzeneb_payment_accounts, referral_program, referral_milestones, referral_competitions,
affiliate_settings, assistant_settings, assistant_usage, banner_settings, site_design, site_design_versions,
home_slides, search_terms, page_views, admin_audit_log.
```

## 5. Storage buckets

| Bucket | Public | Max size | Types | Who can upload | Who can read |
|---|---|---|---|---|---|
| `listing-images` | yes | 2 MB | webp, jpeg, png | store owner, into `<store_id>/…` | everyone (public URL) |
| `profile-images` | yes | 2 MB | webp, jpeg, png | user, into `<user_id>/…` | everyone |
| `site-images` | yes | 3 MB | webp, jpeg, png, svg | designer | everyone |
| `digital-files` | no | 25 MB | pdf, zip, epub, mp3, m4a, mp4, png, jpeg, txt, docx, xlsx, pptx | store owner, `<store_id>/…` | owner, moderators, buyers through `private.can_access_digital_file` (signed URL after `request_download`) |
| `message-attachments` | no | 5 MB | webp, jpeg, png | conversation members, `<conversation_id>/…` | conversation members |
| `verification-docs` | no | 5 MB | pdf, jpeg, png, webp | store owner | owner, moderators |
| `courier-id-cards` | no | 5 MB | jpeg, png, webp | applicant, `<user_id>/…` | applicant, moderators |
| `courier-photos` | no | 5 MB | jpeg, png, webp | applicant | applicant, moderators, related deliveries |

Images are resized and cropped **in the browser** before upload (`app/lib/image-resize.ts`, `PhotoCropper.tsx`). The mobile app needs the same step (for example `expo-image-manipulator`) because the buckets reject files over 2 MB.

## 6. Triggers worth knowing

- `auth.users → on_auth_user_created`: creates `profiles` (name, language, adult confirmation from sign-up metadata). `on_auth_user_referral`: links an invite code.
- `block_suspended` on 11 tables: a suspended user cannot write.
- `seller_orders_*`: order numbers, status log, notifications, referral counting, auto-delivery of digital items, delivery sync.
- `listings_hold_digital`, `listing_images_hold`, `listing_files_hold`: digital products and their media changes wait for staff review.
- `orders_*`: settle coupons and vouchers, reward referrals, record affiliate sales.
- `reviews_sync_totals`: keeps `listings.rating_sum/review_count` up to date.

## 7. Callable functions (RPCs)

All `public` functions a client can call. "anon" means callable without signing in.

| Function | Arguments | Callable by |
|---|---|---|
| `add_support_note` | target_ticket uuid, note_text text | signed-in |
| `add_video_comment` | target_video uuid, comment_body text, reply_to uuid | signed-in |
| `admin_add_marzeneb_account` | method text, account_name text, account_number text, provider_name text | signed-in |
| `admin_adjust_points` | target_user uuid, points integer, reason text | signed-in |
| `admin_affiliate_payouts` | – | signed-in |
| `admin_analytics` | from_date date, to_date date | signed-in |
| `admin_cancel_voucher` | target_voucher uuid, reason text | signed-in |
| `admin_confirm_banner_payment` | target uuid, reason text | signed-in |
| `admin_confirm_promotion_payment` | target_promotion uuid | signed-in |
| `admin_courier_payouts` | – | signed-in |
| `admin_dashboard_stats` | – | signed-in |
| `admin_decide_verification` | target_request uuid, approve boolean, reason text | signed-in |
| `admin_decide_withdrawal` | target_withdrawal uuid, decision text, note text | signed-in |
| `admin_list_message_reports` | only_status text, max_rows integer | signed-in |
| `admin_list_referrals` | max_rows integer | signed-in |
| `admin_list_reviews` | only_filter text, max_rows integer | signed-in |
| `admin_mark_affiliate_paid` | target_affiliate uuid, reference text, reason text | signed-in |
| `admin_mark_checkout_refunded` | target_checkout uuid, note text | signed-in |
| `admin_mark_courier_paid` | target_courier uuid, reference text, reason text | signed-in |
| `admin_mark_gift_given` | target_award uuid, note text | signed-in |
| `admin_payment_summary` | – | signed-in |
| `admin_promotion_payments` | max_rows integer | signed-in |
| `admin_read_reported_conversation` | target_report uuid | signed-in |
| `admin_referral_overview` | – | signed-in |
| `admin_reject_promotion_payment` | target_promotion uuid, reason text | signed-in |
| `admin_remove_marzeneb_account` | target_account uuid | signed-in |
| `admin_resolve_dispute` | target_dispute uuid, refund_amount bigint, reason text | signed-in |
| `admin_resolve_message_report` | target_report uuid, decision text, reason text | signed-in |
| `admin_review_affiliate` | target_user uuid, new_status text, reason text | signed-in |
| `admin_revoke_verification` | target_store uuid, reason text | signed-in |
| `admin_save_competition` | target uuid, title text, starts_at timestamp with time zone, ends_at timestamp with time zone, prizes text[], new_status text | signed-in |
| `admin_save_milestone` | target uuid, invites integer, reward_kind text, reward_points integer, gift text, is_active boolean | signed-in |
| `admin_search_listings` | search text, only_status text, max_rows integer | signed-in |
| `admin_search_stores` | search text, only_status text, max_rows integer | signed-in |
| `admin_search_users` | search text, max_rows integer | signed-in |
| `admin_seo_overview` | – | signed-in |
| `admin_set_listing_removed` | target_listing uuid, remove boolean, reason text | signed-in |
| `admin_set_review_hidden` | target_review uuid, hide boolean, reason text | signed-in |
| `admin_set_staff_role` | target_user uuid, role_name text, give boolean, reason text | signed-in |
| `admin_set_store_status` | target_store uuid, new_status text, reason text | signed-in |
| `admin_set_user_suspended` | target_user uuid, suspend boolean, reason text | signed-in |
| `admin_update_affiliate_settings` | turn_on boolean, days integer, max_bps integer, reason text | signed-in |
| `admin_update_assistant` | is_enabled boolean, new_model text, visitor_limit integer, user_limit integer, budget_cents integer, input_price numeric, output_price numeric, new_knowledge text, reason text | signed-in |
| `admin_update_banner_settings` | is_enabled boolean, price_per_day bigint, max_days_allowed integer, max_live_banners integer, reason text | signed-in |
| `admin_update_delivery_settings` | enabled boolean, base_fee bigint, per_km bigint, max_km integer, reason text | signed-in |
| `admin_update_gateway` | gateway text, is_enabled boolean, new_mode text, new_etb_per_usd numeric, reason text | signed-in |
| `admin_update_payment_settings` | new_mode text, new_commission_bps integer, new_service_fee_bps integer, new_service_fee_fixed bigint, reason text | signed-in |
| `admin_update_referral_program` | is_enabled boolean, per_invite integer, welcome integer, point_value integer, friend_min bigint, min_withdraw integer, reason text | signed-in |
| `admin_void_affiliate_commission` | target uuid, reason text | signed-in |
| `affiliate_delete_video` | target uuid | signed-in |
| `affiliate_my_commissions` | how_many integer | signed-in |
| `affiliate_offer_list` | search text, how_many integer, skip integer | anon + signed-in |
| `affiliate_program` | – | anon + signed-in |
| `affiliate_public` | target_handle text | anon + signed-in |
| `affiliate_save_profile` | new_handle text, new_name text, new_bio text, new_socials text, new_method text, new_provider text, new_account_name text, new_account_number text | signed-in |
| `affiliate_submit_video` | new_platform text, new_ref text, is_vertical boolean, new_title text, new_caption text, new_thumbnail text, listing_ids uuid[] | signed-in |
| `affiliate_summary` | – | signed-in |
| `assign_support_ticket` | target_ticket uuid, take boolean | signed-in |
| `assistant_check` | server_secret text, who text, signed_in boolean | anon + signed-in |
| `assistant_enabled` | – | anon + signed-in |
| `assistant_record` | server_secret text, input_tokens integer, output_tokens integer | anon + signed-in |
| `buyer_change_fee_method` | target_delivery uuid, pay_method text | signed-in |
| `buyer_close_dispute` | target_dispute uuid | signed-in |
| `buyer_confirm_delivery` | target_delivery uuid, pay_method text, tip bigint | signed-in |
| `buyer_confirm_received` | target_order uuid | signed-in |
| `buyer_escalate_dispute` | target_dispute uuid, message_text text | signed-in |
| `buyer_report_direct_payment` | target_seller_order uuid, paid_with text, reference text | signed-in |
| `cancel_promotion` | target_promotion uuid | signed-in |
| `cancel_unpaid_order` | target_order uuid | signed-in |
| `claim_referral` | invite_code text | signed-in |
| `confirm_adult` | – | signed-in |
| `courier_accept_job` | target_delivery uuid | signed-in |
| `courier_apply` | full_name text, phone text, city text, vehicle text, id_number text, id_card_path text, photo_path text, payout_method text, payout_account_name text, payout_account_number text, payout_provider_name text | signed-in |
| `courier_confirm_fee` | target_delivery uuid | signed-in |
| `courier_confirm_pickup` | target_delivery uuid | signed-in |
| `courier_job_contacts` | target_delivery uuid | signed-in |
| `courier_mark_arrived` | target_delivery uuid | signed-in |
| `courier_open_jobs` | near_lat double precision, near_lng double precision | signed-in |
| `courier_release_job` | target_delivery uuid | signed-in |
| `courier_update_contact` | phone text, payout_method text, payout_account_name text, payout_account_number text, payout_provider_name text | signed-in |
| `courier_update_location` | target_delivery uuid, lat double precision, lng double precision | signed-in |
| `create_promotion` | target_listing uuid, plan text | signed-in |
| `create_support_ticket` | ticket_category text, ticket_subject text, ticket_body text, about_order uuid | signed-in |
| `delete_video_comment` | target uuid | signed-in |
| `delivery_courier_card` | target_delivery uuid | signed-in |
| `delivery_settings` | – | anon + signed-in |
| `designer_delete_slide` | target uuid | signed-in |
| `designer_restore_design` | version_id bigint, reason text | signed-in |
| `designer_save_design` | new_theme jsonb, new_logo_path text, new_announcement jsonb, new_menu jsonb, new_footer jsonb, new_home jsonb, reason text | signed-in |
| `designer_save_slide` | target uuid, new_image_path text, new_link text, new_alt jsonb, new_sort integer, is_active boolean, new_starts timestamp with time zone, new_ends timestamp with time zone | signed-in |
| `designer_save_watch` | new_watch jsonb, reason text | signed-in |
| `designer_set_facebook_login` | turn_on boolean, reason text | signed-in |
| `dispute_add_message` | target_dispute uuid, message_text text | signed-in |
| `dispute_refundable` | target_seller_order uuid | signed-in |
| `estimate_courier_fees` | drop_lat double precision, drop_lng double precision | signed-in |
| `is_support_staff` | – | signed-in |
| `live_banners` | – | anon + signed-in |
| `live_visitors` | – | signed-in |
| `log_search` | q text, result_count integer | anon + signed-in |
| `mark_conversation_read` | target_conversation uuid | signed-in |
| `mark_notifications_read` | target_notification uuid | signed-in |
| `mark_verification_documents_deleted` | target_request uuid | signed-in |
| `mock_payment_event` | target_payment uuid, event_kind text, event_id text | signed-in |
| `mock_promotion_payment` | target_promotion uuid, succeeded boolean | signed-in |
| `my_referral_summary` | – | signed-in |
| `open_dispute` | target_seller_order uuid, dispute_reason text, details text, requested_refund bigint | signed-in |
| `order_payment_accounts` | target_order uuid | signed-in |
| `payment_settings` | – | anon + signed-in |
| `pin_video_comment` | target uuid, pin boolean | signed-in |
| `place_order` | contact_name text, contact_phone text, ship_city text, ship_address text, buyer_note text, coupon_code text, use_voucher uuid, want_courier boolean, drop_lat double precision, drop_lng double precision | signed-in |
| `popular_listing_ids` | dept text, category_ids integer[], how_many integer | anon + signed-in |
| `preview_coupon` | coupon_code text | signed-in |
| `rate_courier` | target_delivery uuid, stars integer, comment text, tip_minor bigint | signed-in |
| `record_affiliate_visit` | target_handle text | anon + signed-in |
| `record_page_view` | p_visitor text, p_path text, p_entry boolean, p_source text, p_device text, p_country text | anon + signed-in |
| `record_promotion_click` | target_promotion uuid | anon + signed-in |
| `record_promotion_impressions` | promotion_ids uuid[] | anon + signed-in |
| `record_video_event` | target uuid, what text | anon + signed-in |
| `referral_inviter_name` | code text | anon + signed-in |
| `referral_leaderboard` | target_competition uuid, max_rows integer | anon + signed-in |
| `reply_support_ticket` | target_ticket uuid, reply_text text | signed-in |
| `reply_to_review` | target_review uuid, reply_text text | signed-in |
| `report_conversation` | target_conversation uuid, report_reason_text text, report_details text, target_message uuid | signed-in |
| `report_photo` | kind text, target uuid, report_reason text, report_details text | signed-in |
| `report_review` | target_review uuid, report_reason text, report_details text | signed-in |
| `report_video` | target uuid, report_reason text, report_details text | signed-in |
| `request_download` | target_file uuid | signed-in |
| `request_points_withdrawal` | points integer, method text, account_name text, account_number text, provider_name text | signed-in |
| `retry_payment` | target_order uuid | signed-in |
| `search_listings` | q text, dept text, category_slug text, min_price bigint, max_price bigint, cond text, city text, sort text | anon + signed-in |
| `seller_add_payment_account` | method text, account_name text, account_number text, provider_name text | signed-in |
| `seller_add_video` | new_platform text, new_ref text, is_vertical boolean, new_title text, new_caption text, new_thumbnail text, listing_ids uuid[] | signed-in |
| `seller_affiliate_commissions` | how_many integer | signed-in |
| `seller_analytics` | from_date date, to_date date | signed-in |
| `seller_answer_dispute` | target_dispute uuid, refund_amount bigint, message_text text | signed-in |
| `seller_approve_download` | target_seller_order uuid | signed-in |
| `seller_cancel_banner` | target uuid | signed-in |
| `seller_confirm_direct_payment` | target_seller_order uuid | signed-in |
| `seller_create_banner` | new_image_path text, new_link_path text, new_days integer | signed-in |
| `seller_delete_video` | target uuid | signed-in |
| `seller_hand_over` | target_delivery uuid | signed-in |
| `seller_orders_by_source` | days integer | signed-in |
| `seller_reject_direct_payment` | target_seller_order uuid, note text | signed-in |
| `seller_remove_payment_account` | target_account uuid | signed-in |
| `seller_report_banner_payment` | target uuid, method text, reference text | signed-in |
| `seller_report_promotion_payment` | target_promotion uuid, paid_with text, reference text | signed-in |
| `seller_review_affiliate_video` | target uuid, approve boolean, note text | signed-in |
| `seller_set_affiliate_offer` | target_listing uuid, offer_kind text, amount bigint, turn_on boolean | signed-in |
| `seller_set_pickup_location` | lat double precision, lng double precision, note text | signed-in |
| `seller_set_social_links` | links jsonb | signed-in |
| `seller_start_conversation` | target_order uuid | signed-in |
| `seller_update_order_status` | target_order uuid, next_status text, update_note text | signed-in |
| `seller_update_video` | target uuid, new_title text, new_caption text, listing_ids uuid[] | signed-in |
| `send_message` | target_conversation uuid, message_text text, about_listing uuid, about_order uuid, attachment text | signed-in |
| `seo_keyword_ideas` | category integer, title_text text | signed-in |
| `server_get_checkout` | server_secret text, target_checkout uuid | anon + signed-in |
| `set_conversation_blocked` | target_conversation uuid, should_block boolean | signed-in |
| `set_order_affiliate` | target_order uuid, aff_handle text, seen_at timestamp with time zone, via_video uuid | signed-in |
| `set_order_source` | target uuid, src text | signed-in |
| `set_support_ticket_status` | target_ticket uuid, new_status text | signed-in |
| `settle_gateway_checkout` | server_secret text, target_checkout uuid, gateway text, session_ref text, paid_amount_minor bigint, paid_currency text | anon + signed-in |
| `sponsored_listings` | dept text, category_slug text, q text, max_results integer | anon + signed-in |
| `staff_approve_digital` | target_listing uuid | signed-in |
| `staff_clear_social_links` | target_store uuid, reason text | signed-in |
| `staff_decide_photo` | kind text, target uuid, decision text, reason text | signed-in |
| `staff_decide_video` | target uuid, decision text, reason text | signed-in |
| `staff_digital_review_queue` | – | signed-in |
| `staff_forget_courier_id` | target_user uuid | signed-in |
| `staff_photo_reports` | – | signed-in |
| `staff_reject_digital` | target_listing uuid, reason text | signed-in |
| `staff_reopen_delivery` | target_delivery uuid, reason text | signed-in |
| `staff_review_banner` | target uuid, approve boolean, reason text | signed-in |
| `staff_review_courier` | target_user uuid, decision text, reason text | signed-in |
| `staff_video_reports` | – | signed-in |
| `start_conversation` | target_store uuid | signed-in |
| `start_gateway_checkout` | checkout_kind text, target uuid, gateway text | signed-in |
| `submit_review` | target_item uuid, stars smallint, review_text text | signed-in |
| `submit_verification` | business_name text, business_type text, tin_number text, note text, documents text[] | signed-in |
| `toggle_comment_like` | target uuid | signed-in |
| `toggle_store_follow` | target_store uuid | signed-in |
| `toggle_video_like` | target uuid | signed-in |
| `unread_conversation_count` | – | signed-in |
| `update_public_profile` | new_bio text, new_avatar_path text, new_cover_path text | signed-in |
| `update_store_images` | new_logo_path text, new_cover_path text | signed-in |
| `video_comment_list` | target_video uuid, parent uuid, how_many integer, skip integer | anon + signed-in |
| `video_feed` | how_many integer, skip integer, store_slug text, listing uuid, newest boolean, only_id uuid, affiliate_handle text | anon + signed-in |

The 23 anonymous functions are read-only lists, settings, or counters (`record_page_view`, `log_search`, `record_video_event`, `record_promotion_click`, `record_promotion_impressions`, `record_affiliate_visit`), and four that only work with the server secret (`assistant_check`, `assistant_record`, `server_get_checkout`, `settle_gateway_checkout`). The mobile app must **never** contain the server secret, so it can never call those four.

## 8. Every table

Generated from the migrated database. `?` after a type means the column can be empty. "Table grant: none" usually means the table uses column-level grants or is only reachable through RPCs.

### `private.assistant_daily`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `day` date, `who` text, `count` integer

Policies: none (no direct client access; only security-definer functions read or write it)

### `private.payment_server_secret`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` boolean, `secret_hash` text, `set_at` timestamptz

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.admin_audit_log`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `actor_id` uuid?, `actor_name` text, `action` text, `target_type` text, `target_id` uuid?, `target_label` text?, `reason` text?, `details` jsonb, `created_at` timestamptz

References: `actor_id` → `auth.users.id` (set null)

Policies:
- SELECT for authenticated: `( SELECT private.is_admin() AS is_admin)`

### `public.affiliate_commissions`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` uuid, `affiliate_id` uuid, `order_id` uuid, `seller_order_id` uuid, `order_item_id` uuid, `store_id` uuid, `listing_id` uuid?, `video_id` uuid?, `title` text, `base_minor` bigint, `rate_kind` text, `rate_value` bigint, `amount_minor` bigint, `status` text, `void_reason` text?, `paid_at` timestamptz?, `payout_reference` text?, `created_at` timestamptz

References: `affiliate_id` → `affiliates.user_id`; `listing_id` → `listings.id` (set null); `order_id` → `orders.id` (cascade); `order_item_id` → `order_items.id` (cascade); `seller_order_id` → `seller_orders.id` (cascade); `store_id` → `stores.id` (cascade); `video_id` → `store_videos.id` (set null)

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.affiliate_offers`

RLS: on · policies: 2 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `listing_id` uuid, `store_id` uuid, `kind` text, `percent_bps` integer?, `fixed_minor` bigint?, `active` boolean, `updated_at` timestamptz

References: `listing_id` → `listings.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for anon,authenticated: `active`
- SELECT for authenticated: `(EXISTS ( SELECT 1 FROM stores s WHERE ((s.id = affiliate_offers.store_id) AND (s.owner_id = ( SELECT auth.uid() AS uid)))))`

### `public.affiliate_settings`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` boolean, `enabled` boolean, `attribution_days` integer, `max_percent_bps` integer, `updated_at` timestamptz, `updated_by` uuid?

References: `updated_by` → `auth.users.id` (set null)

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.affiliates`

RLS: on · policies: 2 · anon table grant: none · authenticated table grant: SELECT

Columns: `user_id` uuid, `handle` text, `display_name` text, `bio` text?, `socials` text, `payout_method` text, `payout_provider_name` text?, `payout_account_name` text, `payout_account_number` text, `status` text, `status_reason` text?, `visits` bigint, `created_at` timestamptz, `approved_at` timestamptz?, `updated_at` timestamptz

References: `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `private.is_admin()`
- SELECT for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.assistant_settings`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` boolean, `enabled` boolean, `model` text, `visitor_daily_limit` integer, `user_daily_limit` integer, `monthly_budget_cents` integer, `input_usd_per_mtok` numeric, `output_usd_per_mtok` numeric, `knowledge` text, `updated_at` timestamptz

Policies:
- SELECT for authenticated: `private.is_admin()`

### `public.assistant_usage`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `month` date, `questions` integer, `input_tokens` bigint, `output_tokens` bigint, `cost_microusd` bigint

Policies:
- SELECT for authenticated: `private.is_admin()`

### `public.banner_ads`

RLS: on · policies: 3 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `owner_id` uuid, `image_path` text, `link_path` text, `days` integer, `price_minor` bigint, `status` text, `pay_method` text?, `pay_reference` text?, `pay_reported_at` timestamptz?, `paid_at` timestamptz?, `approved_at` timestamptz?, `review_note` text?, `starts_at` timestamptz?, `ends_at` timestamptz?, `created_at` timestamptz

References: `owner_id` → `auth.users.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for anon,authenticated: `((status = 'active'::text) AND (ends_at > now()))`
- SELECT for authenticated: `(owner_id = ( SELECT auth.uid() AS uid))`
- SELECT for authenticated: `(private.is_moderator() OR private.is_designer())`

### `public.banner_settings`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` boolean, `enabled` boolean, `price_per_day_minor` bigint, `max_days` integer, `max_live` integer

Policies:
- SELECT for anon,authenticated: `true`

### `public.cart_items`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: DELETE,INSERT,SELECT

Columns: `id` uuid, `user_id` uuid, `listing_id` uuid, `quantity` smallint, `created_at` timestamptz, `updated_at` timestamptz

References: `listing_id` → `listings.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- ALL for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.categories`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` smallint, `slug` text, `name` text, `names` jsonb, `department` enum, `parent_id` smallint?, `sort_order` smallint, `is_active` boolean, `created_at` timestamptz

References: `parent_id` → `categories.id`

Policies:
- SELECT for anon,authenticated: `is_active`

### `public.conversations`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `buyer_id` uuid, `store_id` uuid, `buyer_name` text, `last_message_at` timestamptz?, `last_sender_role` text?, `last_message_preview` text?, `buyer_last_read_at` timestamptz, `seller_last_read_at` timestamptz, `blocked_by` text?, `blocked_at` timestamptz?, `created_at` timestamptz

References: `buyer_id` → `auth.users.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for authenticated: `((buyer_id = ( SELECT auth.uid() AS uid)) OR private.owns_store(store_id))`

### `public.coupon_redemptions`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` uuid, `coupon_id` uuid, `buyer_id` uuid, `order_id` uuid, `seller_order_id` uuid, `discount_minor` bigint, `status` text, `created_at` timestamptz

References: `buyer_id` → `auth.users.id` (cascade); `coupon_id` → `coupons.id` (cascade); `order_id` → `orders.id` (cascade); `seller_order_id` → `seller_orders.id` (cascade)

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.coupons`

RLS: on · policies: 3 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `code` text, `kind` text, `percent_off` smallint?, `amount_off_minor` bigint?, `min_subtotal_minor` bigint, `starts_at` timestamptz, `ends_at` timestamptz?, `max_uses` integer?, `max_uses_per_buyer` smallint, `times_used` integer, `is_active` boolean, `created_at` timestamptz

References: `store_id` → `stores.id` (cascade)

Policies:
- INSERT for authenticated: `( SELECT private.owns_store(coupons.store_id) AS owns_store)`
- SELECT for authenticated: `( SELECT private.owns_store(coupons.store_id) AS owns_store)`
- UPDATE for authenticated: `( SELECT private.owns_store(coupons.store_id) AS owns_store)`

### `public.courier_ratings`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `delivery_id` uuid, `courier_id` uuid, `rater_id` uuid, `rater_role` text, `stars` smallint, `comment` text?, `tip_minor` bigint, `created_at` timestamptz, `updated_at` timestamptz

References: `courier_id` → `auth.users.id` (cascade); `delivery_id` → `deliveries.id` (cascade); `rater_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((rater_id = ( SELECT auth.uid() AS uid)) OR (courier_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_moderator() AS is_moderator))`

### `public.couriers`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `user_id` uuid, `full_name` text, `phone` text, `city` text, `vehicle` text, `id_number` text?, `id_card_path` text?, `photo_path` text, `payout_method` text, `payout_provider_name` text?, `payout_account_name` text, `payout_account_number` text, `status` text, `review_note` text?, `reviewed_by` uuid?, `reviewed_at` timestamptz?, `rating_sum` integer, `rating_count` integer, `deliveries_done` integer, `created_at` timestamptz, `updated_at` timestamptz, `id_last4` text?

References: `reviewed_by` → `auth.users.id` (set null); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_moderator() AS is_moderator))`

### `public.deliveries`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `order_id` uuid, `seller_order_id` uuid, `store_id` uuid, `buyer_id` uuid, `courier_id` uuid?, `status` text, `pickup_lat` double precision, `pickup_lng` double precision, `drop_lat` double precision, `drop_lng` double precision, `distance_km` numeric, `fee_minor` bigint, `opened_at` timestamptz?, `accepted_at` timestamptz?, `seller_handed_at` timestamptz?, `courier_picked_at` timestamptz?, `picked_up_at` timestamptz?, `arrived_at` timestamptz?, `delivered_at` timestamptz?, `fee_received_at` timestamptz?, `completed_at` timestamptz?, `cancelled_at` timestamptz?, `last_lat` double precision?, `last_lng` double precision?, `last_location_at` timestamptz?, `created_at` timestamptz, `updated_at` timestamptz, `fee_method` text?, `tip_minor` bigint, `fee_paid_online_at` timestamptz?, `payout_status` text, `payout_at` timestamptz?, `payout_reference` text?

References: `buyer_id` → `auth.users.id`; `courier_id` → `auth.users.id` (set null); `order_id` → `orders.id` (cascade); `seller_order_id` → `seller_orders.id` (cascade); `store_id` → `stores.id`

Policies:
- SELECT for authenticated: `((buyer_id = ( SELECT auth.uid() AS uid)) OR (courier_id = ( SELECT auth.uid() AS uid)) OR private.owns_store(store_id) OR ( SELECT private.is_moderator() AS is_moderator))`

### `public.dispute_messages`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `dispute_id` uuid, `author_id` uuid?, `author_role` text, `body` text, `created_at` timestamptz

References: `author_id` → `auth.users.id` (set null); `dispute_id` → `disputes.id` (cascade)

Policies:
- SELECT for authenticated: `( SELECT private.can_see_dispute(dispute_messages.dispute_id) AS can_see_dispute)`

### `public.disputes`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `seller_order_id` uuid, `order_id` uuid, `buyer_id` uuid, `store_id` uuid, `order_number` text, `store_name` text, `reason` text, `description` text, `requested_refund_minor` bigint, `status` text, `resolution` text?, `resolved_by` text?, `refund_minor` bigint, `resolution_note` text?, `seller_deadline` timestamptz, `escalated_at` timestamptz?, `resolved_at` timestamptz?, `created_at` timestamptz, `updated_at` timestamptz

References: `buyer_id` → `auth.users.id` (cascade); `order_id` → `orders.id` (cascade); `seller_order_id` → `seller_orders.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for authenticated: `((buyer_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.owns_store(disputes.store_id) AS owns_store) OR ( SELECT private.is_moderator() AS is_moderator) OR ( SELECT private.has_role('support'::s`

### `public.download_events`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `listing_file_id` uuid, `user_id` uuid, `created_at` timestamptz

References: `listing_file_id` → `listing_files.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(EXISTS ( SELECT 1 FROM listing_files f WHERE ((f.id = download_events.listing_file_id) AND private.owns_store(f.store_id))))`

### `public.gateway_checkouts`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `kind` text, `order_id` uuid?, `payment_id` uuid?, `promotion_id` uuid?, `user_id` uuid, `gateway` text, `mode` text, `amount_minor` bigint, `currency` character, `etb_amount_minor` bigint, `status` text, `gateway_session` text?, `paid_at` timestamptz?, `refund_note` text?, `created_at` timestamptz, `delivery_id` uuid?

References: `delivery_id` → `deliveries.id` (cascade); `order_id` → `orders.id` (cascade); `payment_id` → `payments.id` (cascade); `promotion_id` → `promotions.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_admin() AS is_admin))`

### `public.home_slides`

RLS: on · policies: 2 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `image_path` text, `link` text?, `alt` jsonb, `sort` integer, `active` boolean, `starts_at` timestamptz?, `ends_at` timestamptz?, `created_at` timestamptz

Policies:
- SELECT for anon,authenticated: `(active AND ((starts_at IS NULL) OR (starts_at <= now())) AND ((ends_at IS NULL) OR (ends_at > now())))`
- SELECT for authenticated: `private.is_designer()`

### `public.listing_files`

RLS: on · policies: 3 · anon table grant: none · authenticated table grant: DELETE,SELECT

Columns: `id` uuid, `listing_id` uuid, `store_id` uuid, `path` text, `file_name` text, `size_bytes` bigint, `mime_type` text, `created_at` timestamptz, `approved` boolean

References: `listing_id` → `listings.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- INSERT for authenticated: `private.owns_store(store_id)`
- DELETE for authenticated: `private.owns_store(store_id)`
- SELECT for authenticated: `(private.owns_store(store_id) OR ( SELECT private.is_moderator() AS is_moderator) OR (approved AND private.has_purchased(listing_id)))`

### `public.listing_images`

RLS: on · policies: 6 · anon table grant: SELECT · authenticated table grant: DELETE,SELECT

Columns: `id` uuid, `listing_id` uuid, `store_id` uuid, `path` text, `thumb_path` text, `width` smallint?, `height` smallint?, `position` integer, `created_at` timestamptz, `approved` boolean

References: `listing_id` → `listings.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- INSERT for authenticated: `private.owns_store(store_id)`
- DELETE for authenticated: `private.owns_store(store_id)`
- UPDATE for authenticated: `private.owns_store(store_id)`
- SELECT for authenticated: `private.owns_store(store_id)`
- SELECT for anon,authenticated: `(approved AND (EXISTS ( SELECT 1 FROM listings l WHERE (l.id = listing_images.listing_id))))`
- SELECT for authenticated: `( SELECT private.is_moderator() AS is_moderator)`

### `public.listings`

RLS: on · policies: 4 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `department` enum, `category_id` smallint, `title` text, `slug` text, `description` text?, `price_minor` bigint, `compare_at_price_minor` bigint?, `currency` character, `status` enum, `stock_quantity` integer?, `condition` enum?, `delivery_days` smallint?, `delivery_note` text?, `created_at` timestamptz, `updated_at` timestamptz, `review_count` integer, `rating_sum` integer, `review_status` text, `submitted_at` timestamptz?, `pending_changes` jsonb?, `review_note` text?, `reviewed_at` timestamptz?, `reviewed_by` uuid?, `announced_at` timestamptz?

References: `category_id` → `categories.id`; `reviewed_by` → `auth.users.id` (set null); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for anon,authenticated: `((status = 'active'::listing_status) AND (EXISTS ( SELECT 1 FROM stores s WHERE ((s.id = listings.store_id) AND (s.status = 'active'::store_status)))))`
- INSERT for authenticated: `(private.owns_store(store_id) AND (status = ANY (ARRAY['draft'::listing_status, 'active'::listing_status, 'paused'::listing_status])))`
- UPDATE for authenticated: `(private.owns_store(store_id) AND (status <> 'removed'::listing_status))`
- SELECT for authenticated: `private.owns_store(store_id)`

### `public.marzeneb_payment_accounts`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `method` text, `provider_name` text?, `account_name` text, `account_number` text, `created_at` timestamptz

Policies:
- SELECT for authenticated: `true`

### `public.message_reports`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `reporter_id` uuid, `conversation_id` uuid, `message_id` uuid?, `reason` enum, `details` text?, `status` enum, `created_at` timestamptz, `resolved_by` uuid?, `resolved_at` timestamptz?, `resolution` text?, `resolution_note` text?

References: `conversation_id` → `conversations.id` (cascade); `message_id` → `messages.id` (set null); `reporter_id` → `auth.users.id` (cascade); `resolved_by` → `auth.users.id` (set null)

Policies:
- SELECT for authenticated: `((reporter_id = ( SELECT auth.uid() AS uid)) OR private.has_role('admin'::staff_role) OR private.has_role('moderator'::staff_role))`

### `public.messages`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `conversation_id` uuid, `sender_id` uuid, `sender_role` text, `body` text, `listing_id` uuid?, `seller_order_id` uuid?, `created_at` timestamptz, `attachment_path` text?

References: `conversation_id` → `conversations.id` (cascade); `listing_id` → `listings.id` (set null); `seller_order_id` → `seller_orders.id` (set null); `sender_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(private.conversation_role(conversation_id) IS NOT NULL)`

### `public.notifications`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `user_id` uuid, `kind` text, `title` text, `body` text?, `link` text?, `read_at` timestamptz?, `created_at` timestamptz

References: `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.order_items`

RLS: on · policies: 2 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `order_id` uuid, `seller_order_id` uuid, `listing_id` uuid?, `title` text, `department` enum, `unit_price_minor` bigint, `quantity` smallint, `line_total_minor` bigint

References: `listing_id` → `listings.id` (set null); `order_id` → `orders.id` (cascade); `seller_order_id` → `seller_orders.id` (cascade)

Policies:
- SELECT for authenticated: `private.is_my_order(order_id)`
- SELECT for authenticated: `(EXISTS ( SELECT 1 FROM seller_orders so WHERE ((so.id = order_items.seller_order_id) AND private.owns_store(so.store_id))))`

### `public.orders`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `order_number` text, `buyer_id` uuid, `status` enum, `currency` character, `total_minor` bigint, `contact_name` text, `contact_phone` text, `ship_city` text?, `ship_address` text?, `buyer_note` text?, `expires_at` timestamptz, `paid_at` timestamptz?, `cancelled_at` timestamptz?, `created_at` timestamptz, `discount_minor` bigint, `voucher_discount_minor` bigint, `refunded_minor` bigint, `payment_mode` text, `service_fee_minor` bigint, `delivery_method` text, `source` text?, `affiliate_id` uuid?

References: `affiliate_id` → `affiliates.user_id` (set null); `buyer_id` → `auth.users.id`

Policies:
- SELECT for authenticated: `(buyer_id = ( SELECT auth.uid() AS uid))`

### `public.page_views`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` bigint, `at` timestamptz, `visitor` text, `path` text, `kind` text, `store_id` uuid?, `listing_id` uuid?, `entry` boolean, `source` text?, `device` text?, `country` text?

References: `listing_id` → `listings.id` (set null); `store_id` → `stores.id` (set null)

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.payment_events`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` bigint, `payment_id` uuid, `provider_event_id` text, `event_type` text, `received_at` timestamptz

References: `payment_id` → `payments.id` (cascade)

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.payment_gateways`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `name` text, `enabled` boolean, `mode` text, `etb_per_usd` numeric?, `sort` smallint, `updated_at` timestamptz, `updated_by` uuid?

References: `updated_by` → `auth.users.id` (set null)

Policies:
- SELECT for anon,authenticated: `true`

### `public.payments`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `order_id` uuid, `provider` text, `provider_reference` text, `status` enum, `amount_minor` bigint, `currency` character, `created_at` timestamptz, `updated_at` timestamptz

References: `order_id` → `orders.id` (cascade)

Policies:
- SELECT for authenticated: `private.is_my_order(order_id)`

### `public.photo_reports`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `photo` text, `target_id` uuid, `photo_path` text, `reporter_id` uuid, `reason` enum, `details` text?, `status` text, `created_at` timestamptz

References: `reporter_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(reporter_id = ( SELECT auth.uid() AS uid))`

### `public.platform_settings`

RLS: on · policies: 0 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` boolean, `payment_mode` text, `commission_bps` integer, `service_fee_bps` integer, `service_fee_fixed_minor` bigint, `updated_at` timestamptz, `updated_by` uuid?, `delivery_enabled` boolean, `delivery_base_fee_minor` bigint, `delivery_per_km_minor` bigint, `delivery_max_km` integer, `test_payments_enabled` boolean, `gateway_name` text?

References: `updated_by` → `auth.users.id` (set null)

Policies: none (no direct client access; only security-definer functions read or write it)

### `public.profiles`

RLS: on · policies: 2 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `display_name` text?, `phone` text?, `preferred_language` text, `country_code` character, `active_mode` text, `adult_confirmed_at` timestamptz?, `created_at` timestamptz, `updated_at` timestamptz, `referral_code` text, `suspended_at` timestamptz?, `suspended_reason` text?

References: `id` → `auth.users.id` (cascade)

Policies:
- UPDATE for authenticated: `(id = ( SELECT auth.uid() AS uid))`
- SELECT for authenticated: `(id = ( SELECT auth.uid() AS uid))`

### `public.promotion_plans`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` text, `days` smallint, `price_minor` bigint, `currency` character, `sort_order` smallint

Policies:
- SELECT for anon,authenticated: `true`

### `public.promotions`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `listing_id` uuid, `plan_id` text, `days` smallint, `price_minor` bigint, `currency` character, `status` text, `starts_at` timestamptz?, `ends_at` timestamptz?, `paid_at` timestamptz?, `impressions` bigint, `clicks` bigint, `created_at` timestamptz, `pay_method` text?, `pay_reference` text?, `pay_reported_at` timestamptz?, `review_note` text?, `reviewed_by` uuid?

References: `listing_id` → `listings.id` (cascade); `plan_id` → `promotion_plans.id`; `reviewed_by` → `auth.users.id` (set null); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for authenticated: `( SELECT private.owns_store(promotions.store_id) AS owns_store)`

### `public.public_profiles`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `user_id` uuid, `display_name` text, `bio` text?, `avatar_path` text?, `cover_path` text?, `created_at` timestamptz, `updated_at` timestamptz

References: `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for anon,authenticated: `true`

### `public.referral_competitions`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `title` text, `starts_at` timestamptz, `ends_at` timestamptz, `prizes` ARRAY, `status` text, `created_at` timestamptz

Policies:
- SELECT for anon,authenticated: `(status <> 'cancelled'::text)`

### `public.referral_milestone_awards`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `user_id` uuid, `milestone_id` uuid, `invites` integer, `reward_kind` text, `reward_points` integer, `gift` text?, `status` text, `given_note` text?, `created_at` timestamptz, `given_at` timestamptz?

References: `milestone_id` → `referral_milestones.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_admin() AS is_admin))`

### `public.referral_milestones`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `invites` integer, `reward_kind` text, `reward_points` integer, `gift` text?, `active` boolean

Policies:
- SELECT for anon,authenticated: `true`

### `public.referral_points`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `user_id` uuid, `points` integer, `kind` text, `referral_id` uuid?, `note` text?, `created_at` timestamptz

References: `referral_id` → `referrals.id` (set null); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_admin() AS is_admin))`

### `public.referral_program`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` boolean, `enabled` boolean, `points_per_invite` integer, `welcome_points` integer, `point_value_minor` integer, `friend_min_order_minor` bigint, `min_withdraw_points` integer, `updated_at` timestamptz, `updated_by` uuid?

References: `updated_by` → `auth.users.id` (set null)

Policies:
- SELECT for anon,authenticated: `true`

### `public.referral_withdrawals`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `user_id` uuid, `points` integer, `amount_minor` bigint, `method` text, `provider_name` text?, `account_name` text, `account_number` text, `status` text, `admin_reference` text?, `admin_note` text?, `decided_by` uuid?, `decided_at` timestamptz?, `created_at` timestamptz

References: `decided_by` → `auth.users.id` (set null); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_admin() AS is_admin))`

### `public.referrals`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` uuid, `referrer_id` uuid, `referred_id` uuid, `referred_name` text, `status` text, `first_order_id` uuid?, `rewarded_at` timestamptz?, `created_at` timestamptz, `qualified_at` timestamptz?

References: `first_order_id` → `orders.id` (set null); `referred_id` → `auth.users.id` (cascade); `referrer_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((referrer_id = ( SELECT auth.uid() AS uid)) OR (referred_id = ( SELECT auth.uid() AS uid)))`

### `public.refunds`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `dispute_id` uuid?, `order_id` uuid, `seller_order_id` uuid, `payment_id` uuid?, `amount_minor` bigint, `currency` character, `provider` text, `provider_reference` text, `status` text, `issued_by` text, `created_at` timestamptz

References: `dispute_id` → `disputes.id` (set null); `order_id` → `orders.id` (cascade); `payment_id` → `payments.id` (set null); `seller_order_id` → `seller_orders.id` (cascade)

Policies:
- SELECT for authenticated: `((EXISTS ( SELECT 1 FROM orders o WHERE ((o.id = refunds.order_id) AND (o.buyer_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1 FROM seller_orders so WHERE ((so.id = refunds.seller_order_id`

### `public.review_reports`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `review_id` uuid, `reporter_id` uuid, `reason` text, `details` text?, `status` text, `created_at` timestamptz

References: `reporter_id` → `auth.users.id` (cascade); `review_id` → `reviews.id` (cascade)

Policies:
- SELECT for authenticated: `(reporter_id = ( SELECT auth.uid() AS uid))`

### `public.reviews`

RLS: on · policies: 3 · anon table grant: none · authenticated table grant: none (column grants or RPC only)

Columns: `id` uuid, `order_item_id` uuid, `listing_id` uuid?, `store_id` uuid, `buyer_id` uuid, `reviewer_name` text, `rating` smallint, `comment` text?, `seller_reply` text?, `seller_replied_at` timestamptz?, `status` enum, `created_at` timestamptz, `updated_at` timestamptz, `hidden_at` timestamptz?, `hidden_reason` text?

References: `buyer_id` → `auth.users.id` (cascade); `listing_id` → `listings.id` (set null); `order_item_id` → `order_items.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for anon,authenticated: `(status = 'published'::review_status)`
- SELECT for authenticated: `(buyer_id = ( SELECT auth.uid() AS uid))`
- SELECT for authenticated: `private.owns_store(store_id)`

### `public.search_terms`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `term` text, `searches` integer, `zero_results` integer, `last_results` integer, `first_seen` timestamptz, `last_seen` timestamptz

Policies:
- SELECT for authenticated: `private.is_moderator()`

### `public.seller_order_events`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `seller_order_id` uuid, `status` enum, `actor` text, `note` text?, `created_at` timestamptz

References: `seller_order_id` → `seller_orders.id` (cascade)

Policies:
- SELECT for authenticated: `(EXISTS ( SELECT 1 FROM seller_orders so WHERE ((so.id = seller_order_events.seller_order_id) AND (private.owns_store(so.store_id) OR private.is_my_order(so.order_id)))))`

### `public.seller_orders`

RLS: on · policies: 2 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `order_id` uuid, `store_id` uuid, `status` enum, `currency` character, `subtotal_minor` bigint, `contact_name` text, `contact_phone` text, `ship_city` text?, `ship_address` text?, `buyer_note` text?, `created_at` timestamptz, `updated_at` timestamptz, `order_number` text, `tracking_note` text?, `shipped_at` timestamptz?, `delivered_at` timestamptz?, `completed_at` timestamptz?, `discount_minor` bigint, `coupon_code` text?, `refunded_minor` bigint, `commission_bps` integer, `commission_minor` bigint, `direct_status` text?, `direct_method` text?, `direct_reference` text?, `direct_reported_at` timestamptz?, `direct_confirmed_at` timestamptz?, `direct_seller_note` text?, `download_approved_at` timestamptz?

References: `order_id` → `orders.id` (cascade); `store_id` → `stores.id`

Policies:
- SELECT for authenticated: `private.is_my_order(order_id)`
- SELECT for authenticated: `private.owns_store(store_id)`

### `public.seller_payment_accounts`

RLS: on · policies: 2 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `method` text, `provider_name` text?, `account_name` text, `account_number` text, `created_at` timestamptz

References: `store_id` → `stores.id` (cascade)

Policies:
- SELECT for authenticated: `( SELECT private.is_admin() AS is_admin)`
- SELECT for authenticated: `private.owns_store(store_id)`

### `public.site_design`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` boolean, `theme` jsonb, `logo_path` text?, `announcement` jsonb, `menu` jsonb, `footer` jsonb, `home` jsonb, `updated_at` timestamptz, `updated_by` uuid?, `watch` jsonb, `facebook_login` boolean

References: `updated_by` → `auth.users.id` (set null)

Policies:
- SELECT for anon,authenticated: `true`

### `public.site_design_versions`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `saved_at` timestamptz, `saved_by` uuid?, `note` text?, `data` jsonb

References: `saved_by` → `auth.users.id` (set null)

Policies:
- SELECT for authenticated: `private.is_designer()`

### `public.store_follows`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `store_id` uuid, `user_id` uuid, `created_at` timestamptz

References: `store_id` → `stores.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.store_pickup_locations`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `store_id` uuid, `lat` double precision, `lng` double precision, `note` text?, `updated_at` timestamptz

References: `store_id` → `stores.id` (cascade)

Policies:
- SELECT for authenticated: `(private.owns_store(store_id) OR ( SELECT private.is_moderator() AS is_moderator))`

### `public.store_social_links`

RLS: on · policies: 3 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `store_id` uuid, `network` text, `handle` text, `updated_at` timestamptz

References: `store_id` → `stores.id` (cascade)

Policies:
- SELECT for anon,authenticated: `(EXISTS ( SELECT 1 FROM stores s WHERE ((s.id = store_social_links.store_id) AND (s.status = 'active'::store_status))))`
- SELECT for authenticated: `(EXISTS ( SELECT 1 FROM stores s WHERE ((s.id = store_social_links.store_id) AND (s.owner_id = ( SELECT auth.uid() AS uid)))))`
- SELECT for authenticated: `private.is_moderator()`

### `public.store_video_items`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `video_id` uuid, `listing_id` uuid, `position` smallint

References: `listing_id` → `listings.id` (cascade); `video_id` → `store_videos.id` (cascade)

Policies:
- SELECT for anon,authenticated: `(EXISTS ( SELECT 1 FROM store_videos v WHERE (v.id = store_video_items.video_id)))`

### `public.store_video_likes`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `video_id` uuid, `user_id` uuid, `created_at` timestamptz

References: `user_id` → `auth.users.id` (cascade); `video_id` → `store_videos.id` (cascade)

Policies:
- SELECT for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.store_videos`

RLS: on · policies: 4 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `owner_id` uuid, `platform` text, `video_ref` text, `vertical` boolean, `title` text, `caption` text?, `thumbnail_url` text?, `status` text, `removed_reason` text?, `views` bigint, `likes` bigint, `buy_clicks` bigint, `created_at` timestamptz, `comments` bigint, `shares` bigint, `affiliate_id` uuid?, `review_note` text?, `reviewed_at` timestamptz?

References: `affiliate_id` → `affiliates.user_id` (cascade); `owner_id` → `auth.users.id` (cascade); `store_id` → `stores.id` (cascade)

Policies:
- SELECT for authenticated: `(affiliate_id = ( SELECT auth.uid() AS uid))`
- SELECT for anon,authenticated: `((status = 'active'::text) AND (EXISTS ( SELECT 1 FROM stores s WHERE ((s.id = store_videos.store_id) AND (s.status = 'active'::store_status)))))`
- SELECT for authenticated: `(owner_id = ( SELECT auth.uid() AS uid))`
- SELECT for authenticated: `private.is_moderator()`

### `public.stores`

RLS: on · policies: 4 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `owner_id` uuid, `slug` text, `name` text, `tagline` text?, `description` text?, `city` text?, `region` text?, `country_code` character, `status` enum, `verification_status` enum, `created_at` timestamptz, `updated_at` timestamptz, `review_count` integer, `rating_sum` integer, `logo_path` text?, `cover_path` text?, `followers` bigint

References: `owner_id` → `auth.users.id` (cascade)

Policies:
- SELECT for anon,authenticated: `(status = 'active'::store_status)`
- UPDATE for authenticated: `((owner_id = ( SELECT auth.uid() AS uid)) AND (status = 'active'::store_status))`
- SELECT for authenticated: `(owner_id = ( SELECT auth.uid() AS uid))`
- INSERT for authenticated: `(owner_id = ( SELECT auth.uid() AS uid))`

### `public.support_messages`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `ticket_id` uuid, `author_id` uuid?, `author_role` text, `body` text, `is_internal` boolean, `created_at` timestamptz

References: `author_id` → `auth.users.id` (set null); `ticket_id` → `support_tickets.id` (cascade)

Policies:
- SELECT for authenticated: `(( SELECT private.is_support_staff() AS is_support_staff) OR ((NOT is_internal) AND (EXISTS ( SELECT 1 FROM support_tickets t WHERE ((t.id = support_messages.ticket_id) AND (t.user_id = ( SELECT auth.`

### `public.support_tickets`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `ticket_number` text, `user_id` uuid, `requester_name` text, `requester_email` text?, `category` text, `subject` text, `status` text, `seller_order_id` uuid?, `order_number` text?, `assigned_to` uuid?, `last_reply_by` text, `last_reply_at` timestamptz, `closed_at` timestamptz?, `created_at` timestamptz, `updated_at` timestamptz

References: `assigned_to` → `auth.users.id` (set null); `seller_order_id` → `seller_orders.id` (set null); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_support_staff() AS is_support_staff))`

### `public.user_roles`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `user_id` uuid, `role` enum, `granted_by` uuid?, `created_at` timestamptz

References: `granted_by` → `auth.users.id` (set null); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `((user_id = ( SELECT auth.uid() AS uid)) OR private.has_role('admin'::staff_role))`

### `public.verification_requests`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `store_id` uuid, `submitted_by` uuid, `business_name` text, `business_type` text, `tin_number` text?, `note` text?, `document_paths` ARRAY, `document_count` smallint, `status` text, `decided_by` uuid?, `decided_at` timestamptz?, `decision_reason` text?, `documents_deleted_at` timestamptz?, `created_at` timestamptz

References: `decided_by` → `auth.users.id` (set null); `store_id` → `stores.id` (cascade); `submitted_by` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(( SELECT private.owns_store(verification_requests.store_id) AS owns_store) OR ( SELECT private.is_moderator() AS is_moderator))`

### `public.video_comment_likes`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `comment_id` uuid, `user_id` uuid

References: `comment_id` → `video_comments.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.video_comments`

RLS: on · policies: 1 · anon table grant: SELECT · authenticated table grant: SELECT

Columns: `id` uuid, `video_id` uuid, `user_id` uuid, `parent_id` uuid?, `body` text, `likes` bigint, `replies` bigint, `pinned` boolean, `created_at` timestamptz

References: `parent_id` → `video_comments.id` (cascade); `user_id` → `auth.users.id` (cascade); `video_id` → `store_videos.id` (cascade)

Policies:
- SELECT for anon,authenticated: `(EXISTS ( SELECT 1 FROM store_videos v WHERE (v.id = video_comments.video_id)))`

### `public.video_reports`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` bigint, `video_id` uuid, `reporter_id` uuid, `reason` enum, `details` text?, `status` text, `created_at` timestamptz

References: `reporter_id` → `auth.users.id` (cascade); `video_id` → `store_videos.id` (cascade)

Policies:
- SELECT for authenticated: `private.is_moderator()`

### `public.vouchers`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: SELECT

Columns: `id` uuid, `user_id` uuid, `amount_minor` bigint, `min_order_minor` bigint, `currency` character, `reason` text, `referral_id` uuid?, `status` text, `order_id` uuid?, `expires_at` timestamptz, `created_at` timestamptz, `cancelled_reason` text?

References: `order_id` → `orders.id` (set null); `referral_id` → `referrals.id` (set null); `user_id` → `auth.users.id` (cascade)

Policies:
- SELECT for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

### `public.wishlist_items`

RLS: on · policies: 1 · anon table grant: none · authenticated table grant: DELETE,INSERT,SELECT

Columns: `user_id` uuid, `listing_id` uuid, `created_at` timestamptz

References: `listing_id` → `listings.id` (cascade); `user_id` → `auth.users.id` (cascade)

Policies:
- ALL for authenticated: `(user_id = ( SELECT auth.uid() AS uid))`

