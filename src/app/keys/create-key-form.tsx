"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamRecord } from "@/lib/db/teams";
import { API_KEY_NAME_MAX_LENGTH } from "@/lib/keys/validation";
import {
  INITIAL_CREATE_API_KEY_STATE,
  type CreateApiKeyActionState,
} from "./action-state";
import { createApiKeyAction } from "./actions";

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to a temporary selection below.
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

type CreateKeyFormInnerProps = {
  teams: TeamRecord[];
  onDone: () => void;
};

function CreateKeyFormInner({ teams, onDone }: CreateKeyFormInnerProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [teamId, setTeamId] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const [state, formAction, isPending] = useActionState(
    async (
      previousState: CreateApiKeyActionState,
      formData: FormData,
    ) => {
      const nextState = await createApiKeyAction(previousState, formData);
      if (nextState.status === "success") {
        setTeamId("");
        setCopyStatus("idle");
      }
      return nextState;
    },
    INITIAL_CREATE_API_KEY_STATE,
  );

  useEffect(() => {
    if (state.status === "success") {
      formRef.current?.reset();
    }
  }, [state]);

  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;
  const formError = state.status === "error" ? state.message : undefined;
  const selectedTeam = teams.find((team) => team.id === teamId);

  async function handleCopy() {
    if (state.status !== "success") {
      return;
    }

    const copied = await copyText(state.key);
    setCopyStatus(copied ? "copied" : "failed");
  }

  return (
    <section
      aria-labelledby="create-key-heading"
      className="rounded-lg border border-border p-4"
    >
      <h2 id="create-key-heading" className="type-subheading">
        Create an API key
      </h2>
      <p className="type-secondary mt-1 text-muted-foreground">
        Keys are shown once. Only a hash and short prefix are stored.
      </p>

      <form
        ref={formRef}
        action={formAction}
        className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start"
        noValidate
      >
        <div className="space-y-1.5">
          <Label htmlFor="key-team" className="type-label">
            Team
          </Label>
          <input type="hidden" name="teamId" value={teamId} />
          <Select value={teamId} onValueChange={setTeamId}>
            <SelectTrigger
              id="key-team"
              className="w-full"
              aria-invalid={Boolean(fieldErrors?.teamId)}
              aria-describedby={
                fieldErrors?.teamId ? "key-team-error" : undefined
              }
            >
              <SelectValue placeholder="Select a team">
                {selectedTeam?.name ?? "Select a team"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {teams.map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name ?? "Untitled team"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fieldErrors?.teamId ? (
            <p
              id="key-team-error"
              className="type-secondary text-destructive"
            >
              {fieldErrors.teamId}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="key-name" className="type-label">
            Name (optional)
          </Label>
          <Input
            id="key-name"
            name="name"
            type="text"
            maxLength={API_KEY_NAME_MAX_LENGTH}
            autoComplete="off"
            placeholder="Production"
            aria-invalid={Boolean(fieldErrors?.name)}
            aria-describedby={fieldErrors?.name ? "key-name-error" : undefined}
          />
          {fieldErrors?.name ? (
            <p id="key-name-error" className="type-secondary text-destructive">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div className="md:pt-6">
          <Button type="submit" disabled={isPending} className="w-full md:w-auto">
            {isPending ? "Creating…" : "Create key"}
          </Button>
        </div>
      </form>

      {formError ? (
        <p role="alert" className="type-secondary mt-3 text-destructive">
          {formError}
        </p>
      ) : null}

      {state.status === "success" ? (
        <div
          role="region"
          aria-label="New API key"
          className="mt-5 rounded-lg border border-border bg-muted/30 p-4"
        >
          <p className="type-subheading">Your new API key</p>
          <p className="type-secondary mt-1 font-medium text-warning">
            Copy this key now. You won&apos;t be able to see it again.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Input
              readOnly
              value={state.key}
              aria-label="New API key"
              className="font-mono"
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={handleCopy}>
                {copyStatus === "copied"
                  ? "Copied"
                  : copyStatus === "failed"
                    ? "Copy failed"
                    : "Copy"}
              </Button>
              <Button type="button" variant="secondary" onClick={onDone}>
                Done
              </Button>
            </div>
          </div>
          <p role="status" className="type-secondary mt-2 text-muted-foreground">
            {copyStatus === "copied"
              ? "Key copied to the clipboard."
              : copyStatus === "failed"
                ? "Could not copy automatically. Select the key field and copy it manually."
                : ""}
          </p>
        </div>
      ) : null}
    </section>
  );
}

export function CreateKeyForm({ teams }: { teams: TeamRecord[] }) {
  const [formSession, setFormSession] = useState(0);

  // Remounting clears the action state (and the shown-once key) after Done.
  return (
    <CreateKeyFormInner
      key={formSession}
      teams={teams}
      onDone={() => setFormSession((session) => session + 1)}
    />
  );
}
