import { ArrowRight } from "lucide-react";
import { Card } from "../ui/card";
import { formatRate, money, quoteLabel } from "../../lib/utils/format.js";

export default function PublicCalculator({
  pairs,
  pair,
  amounts,
  amount,
  snapshots,
  formAction,
  showPairSelect = false,
}) {
  const snapshot = snapshots.find((entry) => entry.amount === amount);
  const quotes = comparisonQuotes(snapshot);
  const bestQuote = quotes[0];
  const sourceCurrency = pair?.sourceCurrency ?? "GBP";

  return (
    <Card
      as="section"
      aria-labelledby="calculator-title"
      className="overflow-hidden"
    >
      <div className="flex flex-col gap-2 border-b border-border px-5 py-5 sm:px-6">
        <p className="text-sm font-medium text-muted-foreground">
          Latest saved provider prices
        </p>
        <h2
          id="calculator-title"
          className="text-xl font-semibold tracking-tight"
        >
          Calculate your conversion
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Compare the amount each provider reports after its quoted fees.
        </p>
      </div>

      <form
        action={formAction}
        method="get"
        className="flex flex-col gap-4 p-5 sm:px-6"
      >
        <div
          className={`grid gap-4 ${showPairSelect ? "sm:grid-cols-2" : "sm:grid-cols-1"}`}
        >
          {showPairSelect && (
            <label className="flex flex-col gap-2 text-sm font-medium">
              Currency pair
              <select
                className="min-h-12 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                name="pair"
                defaultValue={pair?.slug ?? ""}
                required
              >
                {pairs.map((option) => (
                  <option key={option.slug} value={option.slug}>
                    {option.sourceCurrency} to {option.currency} ·{" "}
                    {option.sourceName} to {option.targetName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-2 text-sm font-medium">
            You send
            <select
              className="min-h-12 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              name="amount"
              defaultValue={amount === null ? "" : String(amount)}
              required
            >
              {amounts.map((option) => (
                <option key={option} value={option}>
                  {money(option, sourceCurrency)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={!pair || !amounts.length}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-5 text-base font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          Compare prices
          <ArrowRight aria-hidden="true" />
        </button>
      </form>

      <div
        className="border-t border-border bg-muted/30 px-5 py-5 sm:px-6"
        aria-live="polite"
      >
        {pair && (
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">Comparing</p>
              <p className="font-semibold">
                {pair.sourceCurrency}
                <span aria-hidden="true"> → </span>
                <span className="sr-only"> to </span>
                {pair.currency}
              </p>
            </div>
            {snapshot?.fetchedAt && (
              <time
                dateTime={snapshot.fetchedAt}
                className="text-sm text-muted-foreground"
              >
                Updated {formatUpdatedAt(snapshot.fetchedAt)} UTC
              </time>
            )}
          </div>
        )}

        {quotes.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {quotes.map((quote) => {
              const isBest = quote === bestQuote;
              const effectiveRate = quote.targetAmount / quote.sourceAmount;
              return (
                <article
                  key={`${quote.provider}-${quote.plan ?? "default"}`}
                  className={`rounded-xl border bg-background p-4 ${isBest ? "border-primary" : "border-border"}`}
                >
                  <div className="flex min-h-7 items-center justify-between gap-2">
                    <h3 className="font-semibold">{quoteLabel(quote)}</h3>
                    {isBest && (
                      <span className="rounded-full bg-primary px-2.5 py-1 text-sm font-medium text-primary-foreground">
                        Best result
                      </span>
                    )}
                  </div>
                  <p className="mt-4 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                    {money(quote.targetAmount, pair.currency)}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Effective rate:{" "}
                    <span className="font-mono text-foreground">
                      {`1 ${sourceCurrency} = ${formatRate(effectiveRate)} ${pair.currency}`}
                    </span>
                  </p>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="rounded-xl border border-border bg-background px-4 py-4 text-sm leading-relaxed text-muted-foreground">
            No saved provider prices are available for this amount yet. Try
            another listed amount or check back after the next quote update.
          </p>
        )}
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          These are saved provider quotes, not guaranteed rates. Your final
          amount can change before a transfer is confirmed.
        </p>
        {snapshot?.midMarketRate && (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            Mid-market reference:{" "}
            <span className="font-mono text-foreground">
              {`1 ${sourceCurrency} = ${formatRate(snapshot.midMarketRate)} ${pair.currency}`}
            </span>
          </p>
        )}
      </div>
    </Card>
  );
}

function comparisonQuotes(snapshot) {
  if (!Array.isArray(snapshot?.quotes)) return [];
  return snapshot.quotes
    .filter(
      (quote) =>
        Number.isFinite(quote.sourceAmount) &&
        quote.sourceAmount > 0 &&
        Number.isFinite(quote.targetAmount) &&
        quote.targetAmount >= 0 &&
        (quote.provider !== "Revolut" || quote.plan === "STANDARD"),
    )
    .sort((a, b) => b.targetAmount - a.targetAmount)
    .filter(
      (quote, index, items) =>
        items.findIndex((item) => item.provider === quote.provider) === index,
    );
}

function formatUpdatedAt(value) {
  return new Date(value).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}
