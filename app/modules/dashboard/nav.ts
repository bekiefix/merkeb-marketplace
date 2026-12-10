// Menus of the dashboards (seller, courier, my account, staff).
// Labels are English on seller/courier/staff pages; "account" items are translated (keys).

export type Area = "account" | "seller" | "courier" | "affiliate" | "admin";
export type NavItem = {
  href: string; label: string; icon: string;
  /** Count shown in a red bubble (from the layout's badges). */
  badge?: string;
  /** Staff only: which roles see it. */
  roles?: string[];
  /** Shown in the phone bottom bar (max 4 per area). */
  tab?: boolean;
  /** Exact match only (for "/seller" itself). */
  exact?: boolean;
};
export type NavGroup = { title?: string; items: NavItem[] };

export const NAV: Record<Area, NavGroup[]> = {
  account: [
    { items: [
      { href: "/account", label: "dash.overview", icon: "🏠", exact: true, tab: true },
      { href: "/orders", label: "dash.my_orders", icon: "📦", badge: "ordersActive", tab: true },
      { href: "/messages", label: "header.messages", icon: "💬", badge: "messages", tab: true },
      { href: "/notifications", label: "header.notifications", icon: "🔔", badge: "notifications" },
      { href: "/wishlist", label: "header.wishlist", icon: "♡" },
    ] },
    { title: "dash.group_profile", items: [
      { href: "/account/profile", label: "dash.photos", icon: "🖼️", tab: true },
      { href: "/account/referrals", label: "dash.invite", icon: "🎁" },
      { href: "/affiliate", label: "dash.affiliate", icon: "🎥" },
      { href: "/help/tickets", label: "dash.help", icon: "🛟" },
    ] },
  ],
  seller: [
    { items: [
      { href: "/seller", label: "Overview", icon: "🏠", exact: true, tab: true },
      { href: "/seller/orders", label: "Orders", icon: "📦", badge: "ordersToFulfil", tab: true },
      { href: "/seller/listings", label: "Listings", icon: "🏷️", tab: true },
      { href: "/seller/analytics", label: "Analytics", icon: "📈" },
      { href: "/messages", label: "Messages", icon: "💬", badge: "messages", tab: true },
      { href: "/seller/reviews", label: "Reviews", icon: "⭐" },
    ] },
    { title: "Grow", items: [
      { href: "/seller/videos", label: "Videos", icon: "🎬" },
      { href: "/seller/affiliates", label: "Affiliate marketers", icon: "🎥", badge: "affiliateVideos" },
      { href: "/seller/promotions", label: "Promote listings", icon: "📣" },
      { href: "/seller/banners", label: "Home page banners", icon: "🖼️" },
      { href: "/seller/coupons", label: "Discount codes", icon: "🏷️" },
      { href: "/seller/seo-ideas", label: "SEO keyword ideas", icon: "🔎" },
      { href: "/seller/social", label: "Social links & QR", icon: "🔗" },
      { href: "/seller/facebook", label: "Facebook & Instagram", icon: "📘" },
    ] },
    { title: "Store settings", items: [
      { href: "/seller/store", label: "Store details", icon: "🏪" },
      { href: "/seller/payment-accounts", label: "Payment accounts", icon: "💳", badge: "paymentsToCheck" },
      { href: "/seller/pickup", label: "Pickup point", icon: "📍" },
      { href: "/seller/verification", label: "Verified badge", icon: "✓" },
      { href: "/disputes", label: "Disputes", icon: "⚖️" },
    ] },
  ],
  courier: [
    { items: [
      { href: "/courier", label: "Overview & jobs", icon: "🛵", exact: true, tab: true },
      { href: "/messages", label: "Messages", icon: "💬", badge: "messages", tab: true },
      { href: "/notifications", label: "Notifications", icon: "🔔", badge: "notifications", tab: true },
    ] },
    { title: "Account", items: [
      { href: "/courier/apply", label: "My courier profile", icon: "🪪" },
      { href: "/help/tickets", label: "Help", icon: "🛟" },
    ] },
  ],
  affiliate: [
    { items: [
      { href: "/affiliate", label: "Overview", icon: "🏠", exact: true, tab: true },
      { href: "/affiliate/videos", label: "Products & videos", icon: "🎬", tab: true },
      { href: "/affiliate/earnings", label: "Earnings", icon: "💰", tab: true },
      { href: "/notifications", label: "Notifications", icon: "🔔", badge: "notifications", tab: true },
    ] },
    { title: "Account", items: [
      { href: "/affiliate/profile", label: "Profile & payout", icon: "🪪" },
      { href: "/messages", label: "Messages", icon: "💬", badge: "messages" },
      { href: "/help/tickets", label: "Help", icon: "🛟" },
    ] },
  ],
  admin: [
    { items: [
      { href: "/admin", label: "Overview", icon: "🏠", roles: ["admin", "moderator"], exact: true, tab: true },
      { href: "/admin/analytics", label: "Analytics", icon: "📈", roles: ["admin", "moderator"] },
    ] },
    { title: "People", items: [
      { href: "/admin/users", label: "Users", icon: "👥", roles: ["admin"], tab: true },
      { href: "/admin/staff", label: "Staff roles", icon: "🪪", roles: ["admin"] },
      { href: "/admin/stores", label: "Stores", icon: "🏪", roles: ["admin", "moderator"] },
      { href: "/admin/verifications", label: "Verification", icon: "✓", roles: ["admin", "moderator"], badge: "verifications" },
    ] },
    { title: "Trust & safety", items: [
      { href: "/admin/disputes", label: "Disputes", icon: "⚖️", roles: ["admin", "support", "moderator"], badge: "disputes", tab: true },
      { href: "/admin/reports", label: "Reports", icon: "🚩", roles: ["admin", "moderator"], badge: "reports" },
      { href: "/admin/listings", label: "Listings", icon: "📦", roles: ["admin", "moderator"] },
      { href: "/admin/digital", label: "Digital review", icon: "💾", roles: ["admin", "moderator"] },
      { href: "/admin/reviews", label: "Reviews", icon: "⭐", roles: ["admin", "moderator"] },
      { href: "/admin/photos", label: "Photos", icon: "🖼️", roles: ["admin", "moderator"] },
      { href: "/admin/videos", label: "Reported videos", icon: "🎬", roles: ["admin", "moderator"] },
    ] },
    { title: "Support", items: [
      { href: "/admin/support", label: "Support tickets", icon: "🛟", roles: ["admin", "support"], badge: "tickets", tab: true },
    ] },
    { title: "Money", items: [
      { href: "/admin/market", label: "Market & countries", icon: "🌍", roles: ["admin"] },
      { href: "/admin/payments", label: "Payments & fees", icon: "💳", roles: ["admin"] },
      { href: "/admin/gateways", label: "Payment gateways", icon: "🔌", roles: ["admin"] },
      { href: "/admin/promotions", label: "Promotion payments", icon: "📣", roles: ["admin"] },
      { href: "/admin/referrals", label: "Referrals", icon: "🎁", roles: ["admin"] },
      { href: "/admin/affiliates", label: "Affiliates", icon: "🎥", roles: ["admin"], badge: "affiliates" },
    ] },
    { title: "Delivery", items: [
      { href: "/admin/couriers", label: "Couriers", icon: "🛵", roles: ["admin", "moderator"] },
      { href: "/admin/deliveries", label: "Deliveries", icon: "🗺️", roles: ["admin", "moderator"] },
    ] },
    { title: "Site", items: [
      { href: "/admin/design", label: "Site design", icon: "🎨", roles: ["admin", "designer"], tab: true, exact: true },
      { href: "/admin/design/social", label: "Social media icons", icon: "🔗", roles: ["admin", "designer"] },
      { href: "/admin/banners", label: "Banner ads", icon: "📣", roles: ["admin", "moderator", "designer"] },
      { href: "/admin/seo", label: "SEO", icon: "🔎", roles: ["admin", "moderator"] },
      { href: "/admin/assistant", label: "AI assistant", icon: "✨", roles: ["admin"] },
      { href: "/admin/audit", label: "Audit log", icon: "📜", roles: ["admin"] },
    ] },
  ],
};

export function areaOf(pathname: string): Area {
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/seller")) return "seller";
  if (pathname.startsWith("/courier")) return "courier";
  if (pathname === "/affiliate" || pathname.startsWith("/affiliate/")) return "affiliate";
  return "account";
}

/** The menu for this person (staff items filtered by role). */
export function navFor(area: Area, roles: string[]): NavGroup[] {
  return NAV[area]
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || i.roles.some((r) => roles.includes(r))) }))
    .filter((g) => g.items.length > 0);
}

export function isActive(item: NavItem, pathname: string) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}
