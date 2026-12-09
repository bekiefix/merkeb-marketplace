import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  // Search engines
  route("robots.txt", "routes/robots.tsx"),
  route("sitemap.xml", "routes/sitemap.tsx"),
  route("sitemaps/:part", "routes/sitemap.part.tsx"),
  route("indexnow.txt", "routes/indexnow-key.tsx"),
  route("api/hit", "routes/api.hit.tsx"),
  route("api/menu/:slug", "routes/api.menu.tsx"),
  route("api/videos", "routes/api.videos.tsx"),
  route("api/comments", "routes/api.comments.tsx"),
  route("api/follow", "routes/api.follow.tsx"),
  route("api/quick/:id", "routes/api.quick.tsx"),
  route("api/dash-search", "routes/api.dash-search.tsx"),
  route("watch", "routes/watch.tsx", { id: "watch" }),
  route("watch/:id", "routes/watch.tsx", { id: "watch-one" }),

  // Accounts
  route("signup", "routes/signup.tsx"),
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("auth/confirm", "routes/auth.confirm.tsx"),
  route("auth/google", "routes/auth.google.tsx"),
  route("auth/callback", "routes/auth.callback.tsx"),
  route("welcome", "routes/welcome.tsx"),

  // Sellers

  // Couriers

  // Public catalog
  route("search", "routes/search.tsx"),
  route("d/:department", "routes/department.tsx"),
  route("c/:slug", "routes/category.tsx"),
  route("store/:slug", "routes/store.tsx"),
  route("store/:slug/:listing", "routes/listing.tsx"),

  // Shopping
  route("cart", "routes/cart.tsx"),
  route("checkout", "routes/checkout.tsx"),
  route("pay/mock/:paymentId", "routes/pay.mock.tsx"),
  route("pay/:kind/:id", "routes/pay.tsx"),
  route("pay/return/:gateway", "routes/pay.return.tsx"),
  route("webhooks/chapa", "routes/webhooks.chapa.tsx"),
  route("webhooks/stripe", "routes/webhooks.stripe.tsx"),
  route("download/:fileId", "routes/download.tsx"),

  // Messaging
  route("messages", "routes/messages.tsx"),
  route("messages/start", "routes/messages.start.tsx"),
  route("messages/:id", "routes/messages.thread.tsx"),
  route("set-language", "routes/set-language.tsx"),
  route("disputes", "routes/disputes.tsx"),
  route("disputes/new", "routes/disputes.new.tsx"),
  route("disputes/:id", "routes/disputes.thread.tsx"),
  route("r/:code", "routes/r.tsx"),

  // Help Center and support
  route("help", "routes/help.tsx"),
  route("help/contact", "routes/help.contact.tsx"),
  route("help/tickets", "routes/help.tickets.tsx"),
  route("help/tickets/:id", "routes/help.ticket.tsx"),

  // Staff (protected by role checks)
  route("analytics/export", "routes/analytics.export.tsx"),
  route("analytics/live", "routes/analytics.live.tsx"),
  route("delivery-location/:id", "routes/delivery.location.tsx"),
  route("u/:id", "routes/user-profile.tsx"),
  route("photos/report", "routes/photos.report.tsx"),
  route("api/assistant", "routes/api.assistant.tsx"),

  // Dashboards (My account, Seller, Courier, Staff) share one frame: sidebar, top bar, phone tabs
  layout("routes/dashboard-layout.tsx", [
    route("account", "routes/account.tsx"),
    route("seller", "routes/seller.tsx"),
    route("seller/store", "routes/seller.store.tsx"),
    route("seller/listings", "routes/seller.listings.tsx"),
    route("seller/listings/new", "routes/seller.listings.new.tsx"),
    route("seller/listings/:id", "routes/seller.listings.edit.tsx"),
    route("seller/seo-ideas", "routes/seller.seo-ideas.tsx"),
    route("seller/listings/:id/photos", "routes/seller.listings.photos.tsx"),
    route("seller/listings/:id/files", "routes/seller.listings.files.tsx"),
    route("seller/orders", "routes/seller.orders.tsx"),
    route("seller/orders/:id", "routes/seller.order.tsx"),
    route("seller/reviews", "routes/seller.reviews.tsx"),
    route("seller/coupons", "routes/seller.coupons.tsx"),
    route("seller/promotions", "routes/seller.promotions.tsx"),
    route("seller/verification", "routes/seller.verification.tsx"),
    route("seller/promotions/:id/pay", "routes/seller.promotions.pay.tsx"),
    route("seller/payment-accounts", "routes/seller.payment-accounts.tsx"),
    route("seller/pickup", "routes/seller.pickup.tsx"),
    route("courier", "routes/courier.tsx"),
    route("courier/apply", "routes/courier.apply.tsx"),
    route("courier/jobs/:id", "routes/courier.job.tsx"),
    route("wishlist", "routes/wishlist.tsx"),
    route("orders", "routes/orders.tsx"),
    route("orders/:id", "routes/order.tsx"),
    route("notifications", "routes/notifications.tsx"),
    route("account/referrals", "routes/account.referrals.tsx"),
    route("admin", "routes/admin.tsx"),
    route("admin/users", "routes/admin.users.tsx"),
    route("admin/stores", "routes/admin.stores.tsx"),
    route("admin/listings", "routes/admin.listings.tsx"),
    route("admin/digital", "routes/admin.digital.tsx"),
    route("admin/audit", "routes/admin.audit.tsx"),
    route("admin/verifications", "routes/admin.verifications.tsx"),
    route("admin/disputes", "routes/admin.disputes.tsx"),
    route("admin/reports", "routes/admin.reports.tsx"),
    route("admin/seo", "routes/admin.seo.tsx"),
    route("admin/analytics", "routes/admin.analytics.tsx"),
    route("seller/analytics", "routes/seller.analytics.tsx"),
    route("account/profile", "routes/account.profile.tsx"),
    route("admin/photos", "routes/admin.photos.tsx"),
    route("admin/assistant", "routes/admin.assistant.tsx"),
    route("admin/reviews", "routes/admin.reviews.tsx"),
    route("admin/referrals", "routes/admin.referrals.tsx"),
    route("admin/payments", "routes/admin.payments.tsx"),
    route("admin/gateways", "routes/admin.gateways.tsx"),
    route("admin/promotions", "routes/admin.promotions.tsx"),
    route("admin/couriers", "routes/admin.couriers.tsx"),
    route("admin/deliveries", "routes/admin.deliveries.tsx"),
    route("admin/support", "routes/admin.support.tsx"),
    route("admin/support/:id", "routes/admin.support.ticket.tsx"),
    route("admin/design", "routes/admin.design.tsx"),
    route("admin/banners", "routes/admin.banners.tsx"),
    route("admin/staff", "routes/admin.staff.tsx"),
    route("seller/banners", "routes/seller.banners.tsx"),
    route("seller/videos", "routes/seller.videos.tsx"),
    route("seller/social", "routes/seller.social.tsx"),
    route("admin/videos", "routes/admin.videos.tsx"),
  ]),

  // Development-only tools
  route("dev/supabase-check", "routes/dev.supabase-check.tsx"),
  // Short store links: /@store-name (must stay last)
  route(":handle", "routes/at-handle.tsx"),
] satisfies RouteConfig;
