import type { CreateApiKeyFieldErrors } from "@/lib/keys/validation";

export type CreateApiKeyActionState =
  | { status: "idle" }
  | { status: "success"; key: string; message: string }
  | {
      status: "error";
      message?: string;
      fieldErrors?: CreateApiKeyFieldErrors;
    };

export const INITIAL_CREATE_API_KEY_STATE: CreateApiKeyActionState = {
  status: "idle",
};

export type RevokeApiKeyActionState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export const INITIAL_REVOKE_API_KEY_STATE: RevokeApiKeyActionState = {
  status: "idle",
};
