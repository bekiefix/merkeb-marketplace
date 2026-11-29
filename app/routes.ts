import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),

  // Accounts
  route("signup", "routes/signup.tsx"),
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("auth/confirm", "routes/auth.confirm.tsx"),
  route("account", "routes/account.tsx"),

  // Sellers
  route("seller", "routes/seller.tsx"),
  route("seller/store", "routes/seller.store.tsx"),

  // Public catalog
  route("store/:slug", "routes/store.tsx"),

  // Staff (protected by role checks)
  route("admin", "routes/admin.tsx"),

  // Development-only tools
  route("dev/supabase-check", "routes/dev.supabase-check.tsx"),
] satisfies RouteConfig;
