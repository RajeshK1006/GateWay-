import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ApiKeyRecord } from "@/lib/db/api-keys";
import type { TeamRecord } from "@/lib/db/teams";
import { CreateKeyForm } from "./create-key-form";
import { RevokeKeyControl } from "./revoke-key-control";

const istDateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function formatCreated(value: Date | null): string {
  return value ? `${istDateTimeFormatter.format(value)} IST` : "—";
}

function formatRateLimit(value: number | null): string {
  return value === null ? "—" : `${value}/min`;
}

function StatePanel({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border px-6 py-12 text-center">
      <h2 className="type-subheading">{title}</h2>
      <p className="type-secondary mx-auto mt-2 max-w-md text-muted-foreground">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorState() {
  return (
    <StatePanel
      title="API keys are temporarily unavailable"
      description="The API key list could not be loaded. Check the server database configuration and try again."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/keys">Try again</Link>
        </Button>
      }
    />
  );
}

const headCellClass = "h-9 px-3 first:pl-4 last:pr-4";
const bodyCellClass = "p-3 first:pl-4 last:pr-4";

function ApiKeysTable({
  apiKeys,
  canManage,
}: {
  apiKeys: ApiKeyRecord[];
  canManage: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table
        className="min-w-[860px]"
        containerProps={{
          role: "region",
          "aria-label": "API keys table",
          tabIndex: 0,
          className:
            "relative w-full overflow-x-auto focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        }}
      >
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead scope="col" className={headCellClass}>
              Name
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Team
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Key
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Rate limit
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Created (IST)
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Status
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Actions
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {apiKeys.map((apiKey) => {
            const revoked = apiKey.revokedAt !== null;

            return (
              <TableRow
                key={apiKey.id}
                data-key-id={apiKey.id}
                data-key-prefix={apiKey.prefix ?? undefined}
              >
                <TableCell className={`${bodyCellClass} font-medium`}>
                  {apiKey.name ?? "—"}
                </TableCell>
                <TableCell className={bodyCellClass}>
                  {apiKey.teamName ?? "—"}
                </TableCell>
                <TableCell
                  className={`${bodyCellClass} font-mono tabular-nums`}
                >
                  {apiKey.prefix ? `${apiKey.prefix}…` : "—"}
                </TableCell>
                <TableCell
                  className={`${bodyCellClass} text-right font-mono tabular-nums`}
                >
                  {formatRateLimit(apiKey.rpmLimit)}
                </TableCell>
                <TableCell
                  className={`${bodyCellClass} type-meta whitespace-nowrap tabular-nums text-muted-foreground`}
                >
                  {apiKey.createdAt ? (
                    <time dateTime={apiKey.createdAt.toISOString()}>
                      {formatCreated(apiKey.createdAt)}
                    </time>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className={bodyCellClass}>
                  <Badge
                    variant="outline"
                    className={
                      revoked
                        ? "border-border bg-muted/40 text-muted-foreground"
                        : "border-success/30 bg-success/10 text-success"
                    }
                  >
                    {revoked ? "Revoked" : "Active"}
                  </Badge>
                </TableCell>
                <TableCell className={`${bodyCellClass} text-right`}>
                  {canManage && !revoked ? (
                    <RevokeKeyControl keyId={apiKey.id} />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

export function KeysContent({
  apiKeys,
  teams,
  canManage,
}: {
  apiKeys: ApiKeyRecord[];
  teams: TeamRecord[];
  canManage: boolean;
}) {
  return (
    <div className="space-y-6">
      {canManage ? (
        teams.length === 0 ? (
          <StatePanel
            title="Create a team first"
            description="API keys belong to a team. Create a team, then generate a key for it."
            action={
              <Button asChild variant="outline" size="sm">
                <Link href="/teams">Go to teams</Link>
              </Button>
            }
          />
        ) : (
          <CreateKeyForm teams={teams} />
        )
      ) : (
        <StatePanel
          title="Only organization owners can manage API keys"
          description="Ask an organization owner to create or revoke API keys."
        />
      )}

      <section aria-labelledby="keys-list-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="keys-list-heading" className="type-section">
            API key list
          </h2>
          {apiKeys.length > 0 ? (
            <p className="type-secondary text-muted-foreground">
              Newest first · full keys are never shown again
            </p>
          ) : null}
        </div>

        {apiKeys.length === 0 ? (
          <StatePanel
            title="No API keys yet"
            description="Generate a key for a team to start calling the gateway."
          />
        ) : (
          <ApiKeysTable apiKeys={apiKeys} canManage={canManage} />
        )}
      </section>
    </div>
  );
}
