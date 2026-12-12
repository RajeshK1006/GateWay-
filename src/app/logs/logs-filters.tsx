"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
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
import {
  buildLogsHref,
  hasActiveFilters,
  LOGS_SEARCH_MAX_LENGTH,
  type RequestLogFilters,
} from "@/lib/logs/filters";
import type { RequestLogsFilterOptions } from "@/lib/db/request-logs";

const ALL_VALUE = "__all__";

type LogsFiltersProps = {
  filters: RequestLogFilters;
  options: RequestLogsFilterOptions;
};

function toOptionalValue(value: string): string {
  return value === ALL_VALUE ? "" : value;
}

export function LogsFilters({ filters, options }: LogsFiltersProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [q, setQ] = useState(filters.q ?? "");
  const [model, setModel] = useState(filters.model ?? "");
  const [status, setStatus] = useState(
    filters.status === null ? "" : String(filters.status),
  );
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? "");

  const active = hasActiveFilters({
    q: q.trim() ? q.trim() : null,
    model: model || null,
    status: status ? Number(status) : null,
    from: from || null,
    to: to || null,
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedSearch = q.trim().slice(0, LOGS_SEARCH_MAX_LENGTH);

    startTransition(() => {
      router.push(
        buildLogsHref({
          q: trimmedSearch || null,
          model: model || null,
          status: status ? Number(status) : null,
          from: from || null,
          to: to || null,
        }),
      );
    });
  }

  function handleClear() {
    setQ("");
    setModel("");
    setStatus("");
    setFrom("");
    setTo("");

    startTransition(() => {
      router.push("/logs");
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-label="Filter request logs"
      className="rounded-lg border border-border p-4"
    >
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-12">
        <div className="space-y-1.5 xl:col-span-3">
          <Label htmlFor="logs-search" className="type-label">
            Search
          </Label>
          <Input
            id="logs-search"
            type="search"
            value={q}
            maxLength={LOGS_SEARCH_MAX_LENGTH}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Model, user tag or feature tag"
            autoComplete="off"
          />
        </div>

        <div className="space-y-1.5 xl:col-span-3">
          <Label htmlFor="logs-model" className="type-label">
            Model
          </Label>
          <Select
            value={model || ALL_VALUE}
            onValueChange={(value) => setModel(toOptionalValue(value))}
          >
            <SelectTrigger id="logs-model" className="w-full">
              <SelectValue>{model || "All models"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All models</SelectItem>
              {options.models.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5 xl:col-span-2">
          <Label htmlFor="logs-status" className="type-label">
            Status
          </Label>
          <Select
            value={status || ALL_VALUE}
            onValueChange={(value) => setStatus(toOptionalValue(value))}
          >
            <SelectTrigger id="logs-status" className="w-full">
              <SelectValue>{status || "All statuses"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All statuses</SelectItem>
              {options.statuses.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5 xl:col-span-2">
          <Label htmlFor="logs-from" className="type-label">
            From date (IST)
          </Label>
          <Input
            id="logs-from"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>

        <div className="space-y-1.5 xl:col-span-2">
          <Label htmlFor="logs-to" className="type-label">
            To date (IST)
          </Label>
          <Input
            id="logs-to"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Applying…" : "Apply filters"}
        </Button>
        {active ? (
          <Button
            type="button"
            variant="ghost"
            onClick={handleClear}
            disabled={isPending}
          >
            Clear filters
          </Button>
        ) : null}
        <p className="type-secondary ml-auto text-muted-foreground">
          Dates are inclusive in Asia/Kolkata (IST).
        </p>
      </div>
    </form>
  );
}
