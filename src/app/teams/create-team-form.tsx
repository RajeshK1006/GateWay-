"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TEAM_NAME_MAX_LENGTH } from "@/lib/teams/validation";
import { INITIAL_CREATE_TEAM_STATE } from "./action-state";
import { createTeamAction } from "./actions";

export function CreateTeamForm() {
  const [state, formAction, isPending] = useActionState(
    createTeamAction,
    INITIAL_CREATE_TEAM_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status === "success") {
      formRef.current?.reset();
    }
  }, [state]);

  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;
  const formError = state.status === "error" ? state.message : undefined;

  return (
    <section
      aria-labelledby="create-team-heading"
      className="rounded-lg border border-border p-4"
    >
      <h2 id="create-team-heading" className="type-subheading">
        Create a team
      </h2>
      <p className="type-secondary mt-1 text-muted-foreground">
        Give the team a name and a monthly budget between ₹1 and ₹1,00,00,000.
      </p>

      <form
        ref={formRef}
        action={formAction}
        className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start"
        noValidate
      >
        <div className="space-y-1.5">
          <Label htmlFor="team-name" className="type-label">
            Team name
          </Label>
          <Input
            id="team-name"
            name="name"
            type="text"
            maxLength={TEAM_NAME_MAX_LENGTH}
            autoComplete="off"
            placeholder="Platform"
            aria-invalid={Boolean(fieldErrors?.name)}
            aria-describedby={fieldErrors?.name ? "team-name-error" : undefined}
          />
          {fieldErrors?.name ? (
            <p
              id="team-name-error"
              className="type-secondary text-destructive"
            >
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="team-budget" className="type-label">
            Monthly budget (₹)
          </Label>
          <Input
            id="team-budget"
            name="monthlyBudgetInr"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="5000"
            aria-invalid={Boolean(fieldErrors?.monthlyBudgetInr)}
            aria-describedby={
              fieldErrors?.monthlyBudgetInr ? "team-budget-error" : undefined
            }
          />
          {fieldErrors?.monthlyBudgetInr ? (
            <p
              id="team-budget-error"
              className="type-secondary text-destructive"
            >
              {fieldErrors.monthlyBudgetInr}
            </p>
          ) : null}
        </div>

        <div className="md:pt-6">
          <Button type="submit" disabled={isPending} className="w-full md:w-auto">
            {isPending ? "Creating…" : "Create team"}
          </Button>
        </div>
      </form>

      {formError ? (
        <p role="alert" className="type-secondary mt-3 text-destructive">
          {formError}
        </p>
      ) : null}

      {state.status === "success" ? (
        <p role="status" className="type-secondary mt-3 text-muted-foreground">
          {state.message}
        </p>
      ) : null}
    </section>
  );
}
