import { clerkMiddleware } from "@clerk/nextjs/server";
import {
  isProtectedRoute,
  isPublicRoute,
  SIGN_IN_PATH,
  SIGN_UP_PATH,
} from "@/lib/auth/routes";

const clerkOptions = {
  signInUrl: SIGN_IN_PATH,
  signUpUrl: SIGN_UP_PATH,
};

export default clerkMiddleware(async (auth, request) => {
  const pathname = request.nextUrl.pathname;

  // Public routes (including every /api/v1/* gateway request) are never
  // redirected by Clerk, even if a future route list overlaps.
  if (isProtectedRoute(pathname) && !isPublicRoute(pathname)) {
    await auth.protect();
  }
}, clerkOptions);

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes and Clerk's frontend API proxy path.
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
