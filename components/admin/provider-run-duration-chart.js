"use client";

import { CartesianGrid, Legend, Line, LineChart, XAxis, YAxis } from "recharts";
import { useBrowserDateFormatter } from "../quotes/use-browser-date-formatter.js";
import { Card } from "../ui/card.js";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "../ui/chart.js";

const chartConfig = {
  Wise: { label: "Wise", color: "#2563eb" },
  Revolut: { label: "Revolut", color: "#b93429" },
  Remitly: { label: "Remitly", color: "#6b4eff" },
  LemFi: { label: "LemFi", color: "#008060" },
  "Western Union": { label: "Western Union", color: "#b7791f" },
  TapTapSend: { label: "TapTapSend", color: "#d6336c" },
  Visa: { label: "Visa", color: "#1a1f71" },
  Mastercard: { label: "Mastercard", color: "#eb001b" },
};

function formatDuration(value) {
  return `${(Number(value) / 1000).toFixed(2)} s`;
}

export default function ProviderRunDurationChart({ data }) {
  const formatDate = useBrowserDateFormatter();

  if (!data.length) {
    return (
      <Card className="p-5">
        <h3 className="font-semibold">Provider time per run</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          Provider timing charts will appear after a run with timing data is
          recorded.
        </p>
      </Card>
    );
  }

  return (
    <Card className="p-5 sm:p-6">
      <h3 className="font-semibold">Provider time per run</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Elapsed time from provider run creation to completion, including queue
        waits. Active runs are shown as gaps.
      </p>
      <ChartContainer
        config={chartConfig}
        className="mt-4 aspect-[8/3] sm:aspect-[4/1]"
      >
        <LineChart data={data} margin={{ left: 8, right: 12, top: 10 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="runAt"
            tickLine={false}
            axisLine={false}
            minTickGap={24}
            tickFormatter={(value) =>
              formatDate(value, { month: "short", day: "numeric" })
            }
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={50}
            tickFormatter={(value) => `${(Number(value) / 1000).toFixed(1)}s`}
          />
          <Legend />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(value) =>
                  formatDate(value, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })
                }
                formatter={(value) => formatDuration(value)}
              />
            }
          />
          {Object.entries(chartConfig).map(([provider, config]) => (
            <Line
              key={provider}
              dataKey={provider}
              name={config.label}
              type="monotone"
              stroke={config.color}
              strokeWidth={2}
              dot={{ r: 3, fill: config.color, stroke: config.color }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ChartContainer>
    </Card>
  );
}
