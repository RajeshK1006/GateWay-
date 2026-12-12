import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "LLM Gateway",
  description:
    "An OpenAI-compatible LLM gateway with metadata-only request logging.",
};

const facts = [
  { label: "Endpoint", value: "POST /api/v1/chat/completions" },
  { label: "Logged", value: "Model, status, tokens, latency, timestamp" },
  { label: "Not logged", value: "Prompt or response content" },
];

export default function Home() {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-12 sm:px-6 sm:py-16 lg:px-8"
    >
      <div className="max-w-2xl">
        <h1 className="type-page">LLM Gateway</h1>
        <p className="type-body mt-3 text-muted-foreground">
          An OpenAI-compatible endpoint for routing model requests, with a
          metadata-only request log for usage, latency and status visibility.
        </p>
        <div className="mt-7">
          <Button asChild size="lg">
            <Link href="/logs">View request logs</Link>
          </Button>
        </div>
      </div>

      <section aria-labelledby="endpoint-heading" className="mt-12 max-w-2xl">
        <h2 id="endpoint-heading" className="type-section">
          Endpoint
        </h2>
        <div className="mt-3 flex items-center gap-3 overflow-x-auto rounded-lg border border-border bg-card px-4 py-3">
          <Badge variant="outline" className="font-mono">
            POST
          </Badge>
          <code className="type-table font-mono text-foreground">
            /api/v1/chat/completions
          </code>
        </div>
        <p className="type-secondary mt-3 text-muted-foreground">
          Point the OpenAI SDK at this route using the OpenAI chat completions
          format.
        </p>
      </section>

      <section aria-labelledby="logging-heading" className="mt-10 max-w-2xl">
        <h2 id="logging-heading" className="type-section">
          Logging
        </h2>
        <dl className="mt-3 divide-y divide-border rounded-lg border border-border bg-card">
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
            >
              <dt className="type-label text-muted-foreground">{fact.label}</dt>
              <dd className="type-secondary text-foreground sm:text-right">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
