import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { RequestLogRow } from "@/lib/db/request-logs";
import { formatCostInr } from "@/lib/gateway/cost";

const timestampFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const numberFormatter = new Intl.NumberFormat("en-IN");

function formatTimestamp(value: Date | null): string {
  return value ? `${timestampFormatter.format(value)} IST` : "—";
}

function formatCount(value: number | null): string {
  return value === null ? "—" : numberFormatter.format(value);
}

function formatLatency(value: number | null): string {
  return value === null ? "—" : `${numberFormatter.format(value)} ms`;
}

function statusBadgeClass(status: number | null): string {
  if (status === null) {
    return "border-border text-muted-foreground";
  }

  if (status >= 200 && status < 300) {
    return "border-success/30 bg-success/10 text-success";
  }

  if (status >= 400 && status < 500) {
    return "border-warning/30 bg-warning/10 text-warning";
  }

  if (status >= 500) {
    return "border-danger/30 bg-danger/10 text-danger";
  }

  return "border-border text-muted-foreground";
}

const headCellClass = "h-9 px-3 first:pl-4 last:pr-4";
const bodyCellClass = "p-3 first:pl-4 last:pr-4";

export function RequestLogsTable({ rows }: { rows: RequestLogRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table
        className="min-w-[960px]"
        containerProps={{
          role: "region",
          "aria-label": "Request logs table",
          tabIndex: 0,
          className:
            "relative w-full overflow-x-auto focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        }}
      >
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead scope="col" className={headCellClass}>
              Timestamp
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Model
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Team
            </TableHead>
            <TableHead scope="col" className={headCellClass}>
              Status
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Prompt tokens
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Completion tokens
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Cost
            </TableHead>
            <TableHead scope="col" className={`${headCellClass} text-right`}>
              Latency
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} data-log-id={row.id}>
              <TableCell
                className={`${bodyCellClass} type-meta whitespace-nowrap font-mono tabular-nums text-muted-foreground`}
              >
                {row.createdAt ? (
                  <time dateTime={row.createdAt.toISOString()}>
                    {formatTimestamp(row.createdAt)}
                  </time>
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} max-w-[18rem] truncate font-mono`}
                title={row.model ?? undefined}
              >
                {row.model ?? "—"}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} max-w-[12rem] truncate`}
                title={row.teamName ?? undefined}
              >
                {row.teamName ?? "—"}
              </TableCell>
              <TableCell className={bodyCellClass}>
                <Badge
                  variant="outline"
                  className={statusBadgeClass(row.status)}
                  aria-label={
                    row.status === null
                      ? "No HTTP status recorded"
                      : `HTTP status ${row.status}`
                  }
                >
                  {row.status ?? "—"}
                </Badge>
              </TableCell>
              <TableCell
                className={`${bodyCellClass} text-right font-mono tabular-nums`}
              >
                {formatCount(row.promptTokens)}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} text-right font-mono tabular-nums`}
              >
                {formatCount(row.completionTokens)}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} text-right font-mono tabular-nums`}
              >
                {formatCostInr(row.costInr)}
              </TableCell>
              <TableCell
                className={`${bodyCellClass} text-right font-mono tabular-nums`}
              >
                {formatLatency(row.latencyMs)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
