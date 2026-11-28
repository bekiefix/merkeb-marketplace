# Merkeb — Architecture

Version 0.1 (Phase 1). This document will be expanded in each phase.

## 1. Approach: modular monolith

One well-organized application (not microservices). Easier for a solo founder to build, test, and maintain.
Business rules live in **separate modules on the server**, never inside UI components.
The server exposes an **API-oriented** layer so future Android/iOS apps can reuse the same logic.

## 2. High-level diagram

```
          Browser / PWA (React + Tailwind)
                       |
                       v
     React Router routes (loaders / actions)  ── /api/* routes (future mobile apps)
                       |
                       v
               Business logic modules (app/modules/*)
   ┌────────────┬────────────┬────────────┬────────────┐
   auth &        catalog &    cart &       payments
   permissions   search       orders       (adapters: mock only)
   settlements   delivery     advertising  messaging & support
   disputes &    reviews      coupons &    admin & audit
   refunds                    referrals
                       |
                       v
     Supabase PostgreSQL (row-level security) + Storage
     Notifications · Audit logs · Analytics
                       |
          Hosted on Cloudflare Workers
```

## 3. Planned folder structure (grows phase by phase)

```
app/
├── routes/            # Pages and API routes
├── components/        # Reusable UI (buttons, cards, nav, footer)
│   └── ui/
├── modules/           # Business logic — one folder per domain
│   ├── auth/
│   ├── catalog/
│   ├── cart/
│   ├── orders/
│   ├── payments/      # PaymentProvider interface + MockPaymentProvider
│   ├── settlements/
│   ├── delivery/
│   ├── advertising/
│   ├── promotions/
│   ├── messaging/
│   ├── reviews/
│   ├── disputes/
│   ├── support/
│   └── admin/
├── lib/               # Shared helpers (money, i18n, validation, supabase client)
├── i18n/              # Translations: en, am, om, ar (RTL), fr
└── styles/
workers/               # Cloudflare Worker entry
docs/
```

## 4. Key design rules

### Money
- Store amounts as **integer minor units** (e.g. 150.50 ETB → `15050`) with a **currency code** (`ETB`).
- **Never** use floating-point arithmetic for money.
- Never hard-code ETB; future currencies: USD, EUR, GBP, African currencies.

### Payments
- Provider-independent `PaymentProvider` interface.
- Prototype uses **MockPaymentProvider only**: initiated, success, failed, cancelled,
  refund requested/completed, webhook received, duplicate webhook (idempotency).
- No card numbers or security codes are ever stored.
- Real providers (Telebirr, banks, cards) only after legal and provider approval.

### Orders (multi-vendor)
One checkout → one parent order → separate seller suborders → order items,
each with its own delivery, fulfillment state, dispute, and settlement record.
Sellers can never see other sellers' private order data.

### Security
- Supabase row-level security on every table.
- Server-side authorization; users cannot change their own privileged role.
- Prices and stock are validated on the server (never trust the browser).
- Sensitive admin actions written to audit logs.
- Secrets only in `.dev.vars` / dashboards, never in Git.

### Configuration
Business rules that admins should control (payout delays, ad prices, fees, coupon rules)
are stored as settings, not hard-coded.

## 5. Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Development on founder's PC | Synthetic |
| Demo (Cloudflare Workers, Phase 12) | Public demonstration | Synthetic |
| Production | **Not in scope** until legal + payment approvals | — |

## 6. Open decisions

- [ ] Supabase project setup details (Phase 3)
- [ ] i18n library choice (verify current options before Phase 10)
- [ ] Search approach: PostgreSQL full-text first (Phase 4)
- [ ] Brand: name meaning "ship/vessel" — logo direction (Phase 2)
