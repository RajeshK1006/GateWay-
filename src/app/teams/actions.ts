"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { getCurrentMembership } from "@/lib/auth/current-membership";
import { normalizeRole, ROLES } from "@/lib/auth/roles";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import { describeDbError } from "@/lib/db/errors";
import { createTeam, DuplicateTeamNameError } from "@/lib/db/teams";
import { parseCreateTeamInput } from "@/lib/teams/validation";
import type { CreateTeamActionState } from "./action-state";

function readFormValue(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * Create a team in the signed-in owner's organization.
 *
 * The organization id and user id always come from the server session; any
 * org/team ids supplied in the form are ignored. Only owners may create teams.
 */
export async function createTeamAction(
  _previousState: CreateTeamActionState,
  formData: FormData,
): Promise<CreateTeamActionState> {
  let membership;

  try {
    membership = await getCurrentMembership();
  } catch (error) {
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[teams] failed to provision user (${describeDbError(error)})`,
    );
    return {
      status: "error",
      message: "Could not create the team. Please try again.",
    };
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  if (normalizeRole(membership.role) !== ROLES.OWNER) {
    return {
      status: "error",
      message: "Only organization owners can create teams.",
    };
  }

  const parsed = parseCreateTeamInput({
    name: readFormValue(formData, "name"),
    monthlyBudgetInr: readFormValue(formData, "monthlyBudgetInr"),
  });

  if (!parsed.success) {
    return { status: "error", fieldErrors: parsed.fieldErrors };
  }

  try {
    await createTeam(membership.orgId, membership.userId, parsed.data);
  } catch (error) {
    if (error instanceof DuplicateTeamNameError) {
      return {
        status: "error",
        fieldErrors: { name: error.message },
      };
    }

    unstable_rethrow(error);
    console.error(`[teams] failed to create team (${describeDbError(error)})`);
    return {
      status: "error",
      message: "Could not create the team. Please try again.",
    };
  }

  // Next.js 16 Server Action invalidation: revalidatePath immediately
  // re-renders the current /teams route in the action response so the new team
  // appears without a separate client refresh.
  revalidatePath("/teams");

  return { status: "success", message: "Team created." };
}
