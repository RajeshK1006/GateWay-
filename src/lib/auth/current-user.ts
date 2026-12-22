import { auth, currentUser } from "@clerk/nextjs/server";
import { cache } from "react";
import { getOrCreateUser, type UserRecord } from "@/lib/db/users";

/**
 * Return the signed-in user's row from our `users` table, provisioning it on
 * first visit from Clerk's server-side user record.
 *
 * Wrapped in React `cache()` so it runs once per request. Because it reads
 * Clerk's session and user data, call it only inside Suspense-wrapped dynamic
 * server code (cacheComponents is enabled).
 */
export const getCurrentUser = cache(async (): Promise<UserRecord | null> => {
  const { userId } = await auth();
  if (!userId) {
    return null;
  }

  const clerkUser = await currentUser();
  if (!clerkUser) {
    return null;
  }

  const email = clerkUser.primaryEmailAddress?.emailAddress ?? null;
  const name =
    clerkUser.fullName?.trim() || clerkUser.username?.trim() || null;

  return getOrCreateUser(userId, email, name);
});
