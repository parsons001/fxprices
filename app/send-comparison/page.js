import PublicHeader from "../../components/public/public-header";
import PublicFooter from "../../components/public/public-footer";
import PublicSendComparison from "../../components/public/public-send-comparison";
import {
  findPublicSendMarket,
  getPublicSendConfig,
  getPublicSendSnapshots,
  supportedPublicAmount,
} from "../../lib/public-site.js";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Compare International Transfer Quotes",
  description:
    "Compare saved Wise, Revolut and Remitly bank-transfer quotes by recipient amount for supported sending routes and budgets.",
  alternates: { canonical: "/send-comparison" },
};

export default async function SendComparisonPage({ searchParams = {} }) {
  const [params, config] = await Promise.all([
    searchParams,
    getPublicSendConfig(),
  ]);
  const market =
    findPublicSendMarket(config.markets, params.market) ?? config.defaultMarket;
  const amount = supportedPublicAmount(params.amount, config.amounts);
  const snapshots =
    market && amount ? await getPublicSendSnapshots(market, amount) : [];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicHeader />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
        <section className="grid items-start gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-12">
          <div className="flex flex-col gap-4 lg:py-8">
            <p className="text-sm font-semibold tracking-wide text-muted-foreground">
              INTERNATIONAL BANK TRANSFERS
            </p>
            <h1 className="text-balance text-4xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl">
              Compare transfer quotes by what arrives.
            </h1>
            <p className="text-base leading-relaxed text-muted-foreground sm:text-lg">
              Compare saved bank-transfer quotes from Wise, Revolut and Remitly
              for the same sending route and budget.
            </p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              The effective rate uses the recipient amount divided by your full
              transfer budget, so provider-reported fees are reflected in the
              comparison.
            </p>
          </div>
          <PublicSendComparison
            markets={config.markets}
            amounts={config.amounts}
            market={market}
            amount={amount}
            snapshots={snapshots}
          />
        </section>

        <section className="mt-12 grid gap-8 border-y border-border py-8 lg:grid-cols-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              How the comparison works
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Each provider is compared using a saved quote for the same source
              currency, destination currency and budget. The result shows the
              recipient amount and an effective rate calculated from that full
              budget.
            </p>
          </div>
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Check quote availability
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              A provider can be unavailable for a route or budget, or its saved
              quote may be missing. The page labels those cases rather than
              treating a missing quote as a zero-cost transfer. Always confirm
              current fees and availability with the provider.
            </p>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
