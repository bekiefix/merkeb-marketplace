import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),

  // Development-only tools
  route("dev/supabase-check", "routes/dev.supabase-check.tsx"),
] satisfies RouteConfig;
