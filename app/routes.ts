import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),

  // Accounts
  route("signup", "routes/signup.tsx"),
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("auth/confirm", "routes/auth.confirm.tsx"),
  route("account", "routes/account.tsx"),

  // Development-only tools
  route("dev/supabase-check", "routes/dev.supabase-check.tsx"),
] satisfies RouteConfig;
