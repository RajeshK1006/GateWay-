/**
 * Dashboard auth boundary: one source of truth for which routes Clerk
 * protects and which stay public.
 *
 * `/api/v1/*` is intentionally public to Clerk: programs call the gateway
 * with `gw_live_...` API keys, never a browser session. The gateway does its
 * own key check.
 */
export const SIGN_IN_PATH = "/sign-in";
export const SIGN_UP_PATH = "/sign-up";

export const PROTECTED_ROUTE_PREFIXES = [
  "/dashboard",
  "/logs",
  "/teams",
  "/keys",
] as const;
export const PUBLIC_EXACT_ROUTES = ["/"] as const;
export const PUBLIC_ROUTE_PREFIXES = [
  SIGN_IN_PATH,
  SIGN_UP_PATH,
  "/api/v1",
] as const;

function matchesRoutePrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isProtectedRoute(pathname: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some((prefix) =>
    matchesRoutePrefix(pathname, prefix),
  );
}

export function isPublicRoute(pathname: string): boolean {
  return (
    (PUBLIC_EXACT_ROUTES as readonly string[]).includes(pathname) ||
    PUBLIC_ROUTE_PREFIXES.some((prefix) =>
      matchesRoutePrefix(pathname, prefix),
    )
  );
}
