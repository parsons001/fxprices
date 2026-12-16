import { ArrowRight } from "lucide-react";
import { Card } from "../ui/card";
import { formatRate, money, quoteLabel } from "../../lib/utils/format.js";

const SEND_PROVIDERS = ["Wise", "Revolut", "Remitly"];

export default function PublicSendComparison({
  markets,
  amounts,
  market,
  amount,
  snapshots,
}) {
  const snapshot = snapshots.find((entry) => entry.amount === amount);
  const quotes = comparisonQuotes(snapshot);
  const bestQuote = quotes[0];
  const groups = groupMarkets(markets);

  return (
    <Card
      as="section"
      aria-labelledby="send-comparison-title"
      className="overflow-hidden"
    >
      <div className="flex flex-col gap-2 border-b border-border px-5 py-5 sm:px-6">
        <p className="text-sm font-medium text-muted-foreground">
          Saved bank-transfer quotes
        </p>
        <h2
          id="send-comparison-title"
          className="text-xl font-semibold tracking-tight"
        >
          Compare what arrives
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Compare the recipient amount for the same transfer budget, including
          each provider&apos;s quoted fees.
        </p>
      </div>

      <form
        action="/send-comparison"
        method="get"
        className="flex flex-col gap-4 p-5 sm:px-6"
      >
        <label
          className="flex flex-col gap-2 text-sm font-medium"
          htmlFor="market"
        >
          Sending route
          <select
            id="market"
            name="market"
            className="min-h-12 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue={market?.value ?? ""}
            required
            disabled={!markets.length}
          >
            {!markets.length && <option value="">No routes available</option>}
            {groups.map(([key, entries]) => (
              <optgroup
                key={key}
                label={`${entries[0].countryName} · ${entries[0].sourceCurrency}`}
              >
                {entries.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.sourceCurrency} to {option.currency} ·{" "}
                    {option.targetName}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <label
          className="flex flex-col gap-2 text-sm font-medium"
          htmlFor="amount"
        >
          Your transfer budget
          <select
            id="amount"
            name="amount"
            className="min-h-12 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue={amount === null ? "" : String(amount)}
            required
            disabled={!amounts.length}
          >
            {amounts.map((option) => (
              <option key={option} value={option}>
                {money(option, market?.sourceCurrency ?? "GBP")}
              </option>
            ))}
          </select>
        </label>

        <button
          type="submit"
          disabled={!market || !amounts.length}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-5 text-base font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          Compare providers
          <ArrowRight aria-hidden="true" />
        </button>
      </form>

      <div
        className="border-t border-border bg-muted/30 px-5 py-5 sm:px-6"
        aria-live="polite"
      >
        {market && amount !== null ? (
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">
                {market.countryName} send route
              </p>
              <p className="font-semibold">
                {market.sourceCurrency}
                <span aria-hidden="true"> → </span>
                <span className="sr-only"> to </span>
                {market.currency}
                <span className="ml-2 font-normal text-muted-foreground">
                  · {money(amount, market.sourceCurrency)} budget
                </span>
              </p>
            </div>
            {snapshot?.fetchedAt && (
              <p className="text-sm text-muted-foreground">
                Provider updates shown on each quote
              </p>
            )}
          </div>
        ) : (
          <p className="mb-4 text-sm text-muted-foreground">
            No send routes are currently configured.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {SEND_PROVIDERS.map((provider) => {
            const quote = quotes.find((entry) => entry.provider === provider);
            const isBest = quote !== undefined && quote === bestQuote;
            const effectiveRate = quote
              ? quote.targetAmount / quote.sourceAmount
              : null;
            const updatedAt =
              snapshot?.providerFetchedAt?.[provider] ?? snapshot?.fetchedAt;

            return (
              <article
                key={provider}
                className={`rounded-xl border bg-background p-4 ${isBest ? "border-primary" : "border-border"}`}
              >
                <div className="flex min-h-7 items-center justify-between gap-2">
                  <h3 className="font-semibold">
                    {quote ? quoteLabel(quote) : provider}
                  </h3>
                  {isBest && (
                    <span className="rounded-full bg-primary px-2.5 py-1 text-sm font-medium text-primary-foreground">
                      Highest amount
                    </span>
                  )}
                </div>
                {quote ? (
                  <>
                    <p className="mt-4 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                      {money(quote.targetAmount, market.currency)}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Effective rate:{" "}
                      <span className="font-mono text-foreground">
                        {`1 ${market.sourceCurrency} = ${formatRate(effectiveRate)} ${market.currency}`}
                      </span>
                    </p>
                    {updatedAt && (
                      <time
                        dateTime={updatedAt}
                        className="mt-3 block text-sm text-muted-foreground"
                      >
                        Updated {formatUpdatedAt(updatedAt)} UTC
                      </time>
                    )}
                  </>
                ) : (
                  <p className="mt-4 rounded-lg bg-muted/50 px-3 py-3 text-sm leading-relaxed text-muted-foreground">
                    No saved quote for this route and budget right now.
                  </p>
                )}
              </article>
            );
          })}
        </div>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          Saved quotes are estimates, not guaranteed rates. Providers may update
          at different times; check the final amount and fees with your provider
          before confirming a transfer.
        </p>
      </div>
    </Card>
  );
}

function groupMarkets(markets) {
  const groups = new Map();
  for (const market of markets) {
    const key = `${market.senderCountry}:${market.sourceCurrency}`;
    const entries = groups.get(key) ?? [];
    entries.push(market);
    groups.set(key, entries);
  }
  return [...groups.entries()];
}

function comparisonQuotes(snapshot) {
  if (!Array.isArray(snapshot?.quotes)) return [];
  return snapshot.quotes
    .filter(
      (quote) =>
        SEND_PROVIDERS.includes(quote.provider) &&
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
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}
