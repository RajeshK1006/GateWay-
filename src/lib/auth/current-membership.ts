import { cache } from "react";
import { getCurrentUser } from "@/lib/auth/current-user";
import type { Role } from "@/lib/auth/roles";
import { getOrCreateOwnedOrg } from "@/lib/db/orgs";

export type CurrentMembership = {
  userId: number;
  orgId: string;
  role: Role;
};

/**
 * Return the signed-in user's identity with their org and role.
 *
 * Built on getCurrentUser() and wrapped in React cache() so it runs once per
 * request. Call only inside Suspense-wrapped dynamic server code
 * (cacheComponents is enabled).
 */
export const getCurrentMembership = cache(
  async (): Promise<CurrentMembership | null> => {
    const user = await getCurrentUser();
    if (!user) {
      return null;
    }

    const membership = await getOrCreateOwnedOrg(user);
    return {
      userId: user.id,
      orgId: membership.orgId,
      role: membership.role,
    };
  },
);
