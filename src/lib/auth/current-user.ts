import { auth, currentUser } from "@clerk/nextjs/server";
import { cache } from "react";
import { getOrCreateUser, type UserRecord } from "@/lib/db/users";

/**
 * Return the signed-in user's row from our `users` table, provisioning it on
 * first visit.
 *
 * Clerk's `currentUser()` is only called when the `users` row does not exist
 * yet, to load the profile for the first insert. Existing rows are returned
 * without a Clerk Backend API call.
 *
 * Wrapped in React `cache()` so it runs once per request. Because it reads
 * Clerk's session inside Suspense-wrapped dynamic server code (cacheComponents
 * is enabled).
 */
export const getCurrentUser = cache(async (): Promise<UserRecord | null> => {
  const { userId } = await auth();
  if (!userId) {
    return null;
  }

  return getOrCreateUser(userId, async () => {
    const clerkUser = await currentUser();
    if (!clerkUser) {
      return { email: null, name: null };
    }

    return {
      email: clerkUser.primaryEmailAddress?.emailAddress ?? null,
      name: clerkUser.fullName?.trim() || clerkUser.username?.trim() || null,
    };
  });
});
