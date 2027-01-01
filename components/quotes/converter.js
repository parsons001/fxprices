import SendNotes from "./send-notes";
import QuoteNotes from "./quote-notes";
import MarkupChart from "../charts/markup-chart";
import QuoteTable from "./quote-table";
import { SENDER_COUNTRIES } from "../../lib/config/sender-countries";
import { quoteLabel, markupFor, money } from "../../lib/utils/format";
import { cardMarkup } from "../../lib/quotes/card-comparison";
import QuoteLoadingState from "./quote-loading-state";
import { Card } from "../ui/card";
import { useBrowserDateFormatter } from "./use-browser-date-formatter";
import {
  normalizeSnapshots,
  sortQuotesForDisplay,
} from "../../lib/quotes/snapshot";
import {
  DEFAULT_SELECTED_PROVIDERS,
  isQuoteProviderSelected,
} from "../../lib/quotes/provider-filters";

export default function Converter({
  snapshots,
  selectedDays = 30,
  mode,
  sourceCurrency = "GBP",
  senderCountry = "GB",
  selectedProviders = DEFAULT_SELECTED_PROVIDERS,
  isLoading = false,
  emptyMessage = "No saved quotes",
}) {
  const formatDate = useBrowserDateFormatter();
  const safeSnapshots = normalizeSnapshots(snapshots);
  const groups = groupSnapshots(safeSnapshots);

  return (
    <main className="min-w-0">
      {isLoading ? (
        <QuoteLoadingState />
      ) : !safeSnapshots.length ? (
        <Card role="status" className="my-6 p-8 text-center">
          <h2 className="font-semibold">{emptyMessage}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Try another currency, amount or date range.
          </p>
        </Card>
      ) : (
        <div className="min-w-0">
          {Object.entries(groups).map(([code, pairs]) => (
            <CurrencySection
              key={code}
              currency={code}
              pairs={pairs}
              days={selectedDays}
              mode={mode}
              sourceCurrency={sourceCurrency}
              senderCountry={senderCountry}
              selectedProviders={selectedProviders}
              formatDate={formatDate}
            />
          ))}
        </div>
      )}
      <Card as="footer" className="mt-8">
        <details>
          <summary className="px-5 py-4 text-sm font-semibold sm:px-6">
            Sources and calculation notes
          </summary>
          <div className="space-y-4 border-t px-5 py-5 leading-6 sm:px-6">
            {mode === "spend" ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Visa and Mastercard rates convert the transaction currency to
                  the card billing currency. Rates are indicative, saved hourly,
                  and exclude issuer fees and merchant or ATM conversion.
                </p>
                <p className="text-sm text-muted-foreground">
                  Markup is (scheme rate ÷ Wise mid-market rate − 1) × 100.
                  Positive markup means a higher cardholder cost. Actual charges
                  depend on the rate applied to the transaction.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Sources are saved quotes from each provider’s pricing API,
                  fetched for the selected country, currency pair and amount.
                  They are not guaranteed checkout prices. From amount is the
                  total budget in the source currency, including available
                  quoted fees; to amount is the currency received. Exchange
                  rates are shown before fees.
                </p>
                {mode === "send" ? (
                  <SendNotes />
                ) : (
                  <QuoteNotes sourceCurrency={sourceCurrency} />
                )}
                <p className="text-sm text-muted-foreground">
                  No bonus rates are added separately to the comparisons.
                  Personalised website or checkout offers may differ from the
                  saved quotes.
                </p>
                <p className="text-sm text-muted-foreground">
                  Markup compares the received amount with the saved Wise
                  mid-market benchmark: (received amount ÷ (source budget ×
                  mid-market rate) − 1) × 100. Negative values mean more
                  received than the mid market; Subscription costs, card-issuer
                  charges and additional intermediary-bank charges are not
                  included.
                </p>
              </>
            )}
          </div>
        </details>
      </Card>
    </main>
  );
}

function CurrencySection({
  currency,
  pairs,
  days,
  mode,
  sourceCurrency,
  senderCountry,
  selectedProviders,
  formatDate,
}) {
  const preparedPairs = pairs.map((pair) =>
    preparePair(pair, selectedProviders, mode),
  );
  const rows = preparedPairs.flatMap(({ rows: pairRows }) => pairRows);
  const lastFetched = preparedPairs
    .map(({ pair }) => pair.fetchedAt)
    .sort()
    .at(-1);
  const heading = `currency-${currency}`;
  return (
    <section className="mt-6" aria-labelledby={heading}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4 border-b pb-4">
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">
            {mode === "spend"
              ? "Card payment comparison"
              : mode === "send"
                ? "Transfer comparison"
                : "Conversion comparison"}
          </p>
          <h2 id={heading} className="text-xl font-semibold tracking-tight">
            {sourceCurrency} → {currency}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {SENDER_COUNTRIES[senderCountry]?.name} ·{" "}
            {money(pairs[0]?.amount, sourceCurrency)}{" "}
            {mode === "spend" ? "transaction" : "budget"}
            {mode === "send"
              ? ` · Destination: ${pairs[0]?.recipientCountry ?? currency}`
              : ""}
          </p>
        </div>
        <div className="text-xs leading-5 text-muted-foreground">
          <span className="block font-medium">Latest saved quote</span>
          <time dateTime={lastFetched}>
            {formatDate(lastFetched, {
              day: "numeric",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </div>
      </div>
      <MarkupChart
        currency={currency}
        points={rows}
        loading={!preparedPairs.length}
        days={days}
        sourceCurrency={sourceCurrency}
        senderCountry={senderCountry}
        mode={mode}
      />
      <QuoteTable
        heading={heading}
        currency={currency}
        pairs={preparedPairs}
        sourceCurrency={sourceCurrency}
        mode={mode}
      />
    </section>
  );
}

function groupSnapshots(snapshots) {
  return snapshots.reduce((groups, snapshot) => {
    (groups[snapshot.currency] ??= []).push(snapshot);
    return groups;
  }, {});
}

function preparePair(pair, selectedProviders, mode) {
  const normalizedPair = {
    ...pair,
    quotes: Array.isArray(pair.quotes) ? pair.quotes : [],
    errors: Array.isArray(pair.errors) ? pair.errors : [],
    storage: pair.storage ?? {},
  };
  const midMarketRate =
    mode === "spend"
      ? normalizedPair.midMarketRate
      : normalizedPair.quotes.find((quote) => quote.provider === "Wise")?.rate;
  const rows = sortQuotesForDisplay(normalizedPair.quotes)
    .filter((quote) => isQuoteProviderSelected(quote, selectedProviders))
    .map((quote) => {
      const markup =
        mode === "spend"
          ? cardMarkup(quote.rate, midMarketRate)
          : markupFor(quote, midMarketRate);
      return {
        ...quote,
        amount: normalizedPair.amount,
        midMarketRate,
        markup:
          mode === "spend"
            ? markup
            : Number.isFinite(markup)
              ? Math.abs(markup)
              : markup,
        label: quoteLabel(quote),
        estimated: normalizedPair.quoteEstimates?.some(
          (entry) =>
            entry.provider === quote.provider &&
            entry.plan === quote.plan &&
            entry.estimated,
        ),
        fetchedAt:
          normalizedPair.providerFetchedAt?.[quote.provider] ??
          normalizedPair.fetchedAt,
      };
    });
  return { pair: normalizedPair, rows };
}
