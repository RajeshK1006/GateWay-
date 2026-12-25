"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { getCurrentMembership } from "@/lib/auth/current-membership";
import { normalizeRole, ROLES } from "@/lib/auth/roles";
import { SIGN_IN_PATH } from "@/lib/auth/routes";
import {
  ApiKeyNotFoundError,
  createApiKey,
  revokeApiKey,
  TeamNotFoundError,
} from "@/lib/db/api-keys";
import { describeDbError } from "@/lib/db/errors";
import {
  isValidApiKeyId,
  parseCreateApiKeyInput,
} from "@/lib/keys/validation";
import type {
  CreateApiKeyActionState,
  RevokeApiKeyActionState,
} from "./action-state";

function readFormValue(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * Create an API key in the signed-in owner's organization.
 *
 * The organization id and user id always come from the server session; any
 * org/team/user ids supplied in the form are ignored. Only owners may create
 * keys. The full key is returned once in the action state and is never logged.
 */
export async function createApiKeyAction(
  _previousState: CreateApiKeyActionState,
  formData: FormData,
): Promise<CreateApiKeyActionState> {
  let membership;

  try {
    membership = await getCurrentMembership();
  } catch (error) {
    unstable_rethrow(error);
    // Keep the message safe: no connection string, SQL, or credentials.
    console.error(
      `[keys] failed to provision user (${describeDbError(error)})`,
    );
    return {
      status: "error",
      message: "Could not create the API key. Please try again.",
    };
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  if (normalizeRole(membership.role) !== ROLES.OWNER) {
    return {
      status: "error",
      message: "Only organization owners can create API keys.",
    };
  }

  const parsed = parseCreateApiKeyInput({
    teamId: readFormValue(formData, "teamId"),
    name: readFormValue(formData, "name"),
  });

  if (!parsed.success) {
    return { status: "error", fieldErrors: parsed.fieldErrors };
  }

  let created;
  try {
    created = await createApiKey(
      membership.orgId,
      membership.userId,
      parsed.data,
    );
  } catch (error) {
    if (error instanceof TeamNotFoundError) {
      return {
        status: "error",
        fieldErrors: { teamId: error.message },
      };
    }

    unstable_rethrow(error);
    console.error(`[keys] failed to create API key (${describeDbError(error)})`);
    return {
      status: "error",
      message: "Could not create the API key. Please try again.",
    };
  }

  // Next.js 16 Server Action invalidation: revalidatePath immediately
  // re-renders the current /keys route in the action response so the new key
  // row appears without a separate client refresh.
  revalidatePath("/keys");

  return {
    status: "success",
    key: created.key,
    message: "API key created.",
  };
}

/**
 * Revoke an API key in the signed-in owner's organization.
 *
 * The organization id and user id always come from the server session; only
 * the key id comes from the form and must belong to the session's org. Only
 * owners may revoke keys. Revoking an already-revoked key is a no-op.
 */
export async function revokeApiKeyAction(
  _previousState: RevokeApiKeyActionState,
  formData: FormData,
): Promise<RevokeApiKeyActionState> {
  let membership;

  try {
    membership = await getCurrentMembership();
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `[keys] failed to provision user (${describeDbError(error)})`,
    );
    return {
      status: "error",
      message: "Could not revoke the API key. Please try again.",
    };
  }

  if (!membership) {
    redirect(SIGN_IN_PATH);
  }

  if (normalizeRole(membership.role) !== ROLES.OWNER) {
    return {
      status: "error",
      message: "Only organization owners can revoke API keys.",
    };
  }

  const keyId = readFormValue(formData, "keyId").trim();
  if (!isValidApiKeyId(keyId)) {
    return { status: "error", message: "API key not found." };
  }

  try {
    await revokeApiKey(membership.orgId, membership.userId, keyId);
  } catch (error) {
    if (error instanceof ApiKeyNotFoundError) {
      return { status: "error", message: error.message };
    }

    unstable_rethrow(error);
    console.error(`[keys] failed to revoke API key (${describeDbError(error)})`);
    return {
      status: "error",
      message: "Could not revoke the API key. Please try again.",
    };
  }

  revalidatePath("/keys");

  return { status: "success", message: "API key revoked." };
}
