import type { CreateTeamFieldErrors } from "@/lib/teams/validation";

export type CreateTeamActionState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | {
      status: "error";
      message?: string;
      fieldErrors?: CreateTeamFieldErrors;
    };

export const INITIAL_CREATE_TEAM_STATE: CreateTeamActionState = {
  status: "idle",
};
