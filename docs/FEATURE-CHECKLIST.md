# Merkeb — Feature Checklist

Tick items with `[x]` as they are completed and tested.

## Phase 1 — Project setup (Weeks 1–2)
- [x] Install VS Code, Node.js LTS, Git
- [x] Create project (React Router + Cloudflare Workers)
- [x] Run locally (localhost:5173)
- [x] Private GitHub repository
- [ ] README
- [ ] Architecture document
- [ ] Feature checklist
- [ ] Development rules
- [ ] Initial Merkeb homepage

## Phase 2 — Brand, navigation, responsive design (Weeks 3–4)
- [ ] Logo and color system
- [ ] Typography
- [ ] Homepage layout
- [ ] Desktop and mobile navigation
- [ ] Search interface
- [ ] Category navigation
- [ ] Product cards, store cards, service cards
- [ ] Footer

## Phase 3 — Database and accounts (Weeks 5–7)
- [ ] Supabase setup
- [ ] Database schema (first migrations)
- [ ] User profiles, buyer/seller roles
- [ ] Authentication (email/password, Google, phone OTP architecture)
- [ ] Row-level security policies
- [ ] Sample test users
- [ ] Buyer ↔ seller mode switching

## Phase 4 — Catalog (Weeks 8–10)
- [ ] Categories and subcategories
- [ ] Physical, digital, service listings
- [ ] Store profiles
- [ ] Variations and inventory
- [ ] Image upload
- [ ] Search and filters

## Phase 5 — Buyer and seller workflows (Weeks 11–13)
- [ ] Buyer dashboard, seller dashboard
- [ ] Wishlist, cart, comparison
- [ ] Multi-vendor parent order + seller suborders
- [ ] Mock checkout
- [ ] Order history

## Phase 6 — Fulfillment (Weeks 14–15)
- [ ] Delivery status and manual tracking
- [ ] Digital delivery simulation (time-limited downloads)
- [ ] Service completion workflow
- [ ] Buyer confirmation
- [ ] Review eligibility, reviews and ratings

## Phase 7 — Messaging and support (Weeks 16–17)
- [ ] Conversations and attachments
- [ ] Notifications
- [ ] Blocking and reporting
- [ ] Support tickets, FAQ, admin ticket management

## Phase 8 — Advertising and promotions (Weeks 18–19)
- [ ] Sponsored listings, banners
- [ ] Campaigns, budget, duration (7/15/30 days + flexible)
- [ ] Impression and click tracking
- [ ] Coupons, discounts
- [ ] Referral credits (ledger, non-withdrawable)

## Phase 9 — Admin, verification, disputes (Weeks 20–21)
- [ ] Admin overview, user management
- [ ] Seller verification simulation
- [ ] Listing moderation
- [ ] Disputes and refund simulation
- [ ] Staff permissions, audit logs

## Phase 10 — Languages and PWA (Week 22)
- [ ] English, Amharic, Afaan Oromoo, Arabic (RTL), French
- [ ] Language selector
- [ ] PWA manifest, service worker, offline fallback

## Phase 11 — Testing (Week 23)
- [ ] Buyer, seller, admin workflow tests
- [ ] Security review
- [ ] Mobile and slow-network testing
- [ ] Accessibility checks
- [ ] Test report and bug list

## Phase 12 — Deployment (Week 24)
- [ ] Environment variables configured
- [ ] Demo deployed to Cloudflare Workers
- [ ] Setup, database, backup documentation
- [ ] Production-readiness report

---

## Prototype success test (Part 10)
A tester can:
- [ ] 1. Visit the homepage
- [ ] 2. Browse all three departments
- [ ] 3. Search and filter listings
- [ ] 4. Register as a buyer
- [ ] 5. Switch to seller mode
- [ ] 6. Create a store
- [ ] 7. Create a physical product listing
- [ ] 8. Create a digital product listing
- [ ] 9. Create a service listing
- [ ] 10. Add items from multiple sellers to one cart
- [ ] 11. Complete a simulated checkout
- [ ] 12. See separate seller orders
- [ ] 13. Update delivery status
- [ ] 14. Simulate digital delivery
- [ ] 15. Complete a service order
- [ ] 16. Send messages
- [ ] 17. Submit eligible reviews
- [ ] 18. Create a promotional campaign
- [ ] 19. Submit a support ticket
- [ ] 20. Open a dispute
- [ ] 21. Review the dispute as admin
- [ ] 22. Manage users, sellers, listings as admin
- [ ] 23. Switch between all five languages
- [ ] 24. Install the site as a PWA
- [ ] 25. Use the site on a mobile device
## Production-only security (needs paid plan)
- [ ] Upgrade Supabase to Pro and enable leaked password protection
- [ ] Turn on automated backups