"use client";

import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatInr2 } from "@/lib/dashboard/format";
import { formatIstDate, formatIstShortDate } from "@/lib/logs/filters";

export type SpendChartPoint = {
  date: string;
  spendInr: string;
  requests: number;
};

type PlotPoint = {
  date: string;
  spendInr: number;
  spendInrText: string;
  requests: number;
};

const chartConfig = {
  spendInr: {
    label: "Spend",
    color: "var(--chart-1)",
  },
} satisfies ChartConfig;

const compactInrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  maximumFractionDigits: 1,
});

const countFormatter = new Intl.NumberFormat("en-IN");

function formatAxisInr(value: number): string {
  return compactInrFormatter.format(value);
}

export function SpendChart({ points }: { points: SpendChartPoint[] }) {
  // Decimal strings are converted to numbers only here, for plotting.
  const data: PlotPoint[] = points.map((point) => ({
    date: point.date,
    spendInr: Number(point.spendInr),
    spendInrText: point.spendInr,
    requests: point.requests,
  }));

  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-64 w-full sm:h-72"
    >
      <AreaChart
        data={data}
        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={32}
          tickFormatter={(value) => formatIstShortDate(String(value))}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={56}
          tickFormatter={(value) => formatAxisInr(Number(value))}
        />
        <ChartTooltip
          cursor={{ stroke: "var(--border)" }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) {
              return null;
            }

            const point = payload[0]?.payload as PlotPoint | undefined;

            if (!point) {
              return null;
            }

            return (
              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-sm">
                <p className="type-meta text-muted-foreground">
                  {formatIstDate(point.date)}
                </p>
                <p className="type-secondary mt-1 tabular-nums text-foreground">
                  Spend: {formatInr2(point.spendInrText)}
                </p>
                <p className="type-secondary tabular-nums text-foreground">
                  Requests: {countFormatter.format(point.requests)}
                </p>
              </div>
            );
          }}
        />
        <Area
          type="monotone"
          dataKey="spendInr"
          stroke="var(--color-spendInr)"
          strokeWidth={2}
          fill="var(--color-spendInr)"
          fillOpacity={0.18}
          dot={false}
          activeDot={{ r: 3 }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}
