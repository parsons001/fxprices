import PublicFooter from "../../components/public/public-footer";
import PublicHeader from "../../components/public/public-header";
import PublicPairList from "../../components/public/public-pair-list";
import { getPublicSiteConfig } from "../../lib/public-site.js";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Currency Pair Exchange Rate Guides",
  description:
    "Browse FX Prices exchange rate calculators and saved provider quote comparisons for every configured currency pair.",
  alternates: { canonical: "/currency-pairs" },
};

export default async function CurrencyPairsPage() {
  const { pairs } = await getPublicSiteConfig();
  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicHeader />
      <main className="mx-auto min-h-[70vh] max-w-6xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
        <p className="text-sm font-semibold tracking-wide text-muted-foreground">
          FX PRICES MARKET GUIDES
        </p>
        <h1 className="mt-3 text-balance text-4xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl">
          Currency pair exchange rates
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
          Explore a dedicated calculator and quote guide for every currency pair
          configured in FX Prices. Each page explains the effective rate and
          shows the latest saved provider prices when available.
        </p>
        <section className="mt-8" aria-label="All configured currency pairs">
          <PublicPairList pairs={pairs} />
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
