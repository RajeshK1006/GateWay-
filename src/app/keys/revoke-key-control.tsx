"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { INITIAL_REVOKE_API_KEY_STATE } from "./action-state";
import { revokeApiKeyAction } from "./actions";

export function RevokeKeyControl({ keyId }: { keyId: string }) {
  const [state, formAction, isPending] = useActionState(
    revokeApiKeyAction,
    INITIAL_REVOKE_API_KEY_STATE,
  );
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex items-center justify-end gap-2">
      {confirming ? (
        <>
          <form action={formAction} className="inline-flex">
            <input type="hidden" name="keyId" value={keyId} />
            <Button
              type="submit"
              variant="destructive"
              size="sm"
              disabled={isPending}
            >
              {isPending ? "Revoking…" : "Confirm revoke"}
            </Button>
          </form>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirming(false)}
            disabled={isPending}
          >
            Cancel
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setConfirming(true)}
        >
          Revoke
        </Button>
      )}
      {state.status === "error" ? (
        <span role="alert" className="type-meta text-destructive">
          {state.message}
        </span>
      ) : null}
    </div>
  );
}
