import Link from "next/link";
import PublicCalculator from "./public-calculator";
import PublicFooter from "./public-footer";
import PublicHeader from "./public-header";
import PublicPairList from "./public-pair-list";

export default function PublicHome({
  pairs,
  amounts,
  pair,
  amount,
  snapshots,
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicHeader />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 sm:pt-14">
        <section className="grid items-start gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-12">
          <div className="flex flex-col gap-4 lg:py-8">
            <p className="text-sm font-semibold tracking-wide text-muted-foreground">
              CURRENCY CONVERSION, MADE CLEAR
            </p>
            <h1 className="max-w-xl text-balance text-4xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl lg:text-6xl">
              Know what you&apos;ll actually get.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Compare saved conversion quotes from Wise and Revolut by the
              amount that lands in your recipient&apos;s account—not just the
              headline rate.
            </p>
            <Link
              href="#currency-pairs"
              className="flex min-h-11 w-fit items-center rounded-md text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Explore currency pair guides
            </Link>
            <Link
              href="/send-comparison"
              className="flex min-h-11 w-fit items-center rounded-md text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Compare bank-transfer quotes
            </Link>
          </div>
          <div id="calculator" className="scroll-mt-6">
            <PublicCalculator
              pairs={pairs}
              pair={pair}
              amounts={amounts}
              amount={amount}
              snapshots={snapshots}
              formAction="/"
              showPairSelect
            />
          </div>
        </section>

        <section className="mt-14 grid gap-4 border-y border-border py-8 sm:grid-cols-3 sm:gap-8">
          <article>
            <h2 className="font-semibold">Compare the amount received</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Compare provider quotes for the same configured source amount and
              currency pair.
            </p>
          </article>
          <article>
            <h2 className="font-semibold">Look beyond the headline rate</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              The effective rate uses each saved quote&apos;s actual source and
              recipient amounts, including reported fees.
            </p>
          </article>
          <article>
            <h2 className="font-semibold">Know when prices were checked</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Every comparison shows the timestamp of its latest saved provider
              quote.
            </p>
          </article>
        </section>

        <section id="currency-pairs" className="scroll-mt-6 pt-12">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">
                Browse the markets
              </p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                Currency pair guides
              </h2>
            </div>
            <Link
              href="/currency-pairs"
              className="flex min-h-11 items-center rounded-md text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              View all pairs
            </Link>
          </div>
          <PublicPairList pairs={pairs} limit={9} />
        </section>

        <section className="mt-12 rounded-xl border border-border bg-muted/30 px-5 py-5 sm:px-6">
          <h2 className="text-lg font-semibold">
            How FX Prices compares quotes
          </h2>
          <p className="mt-2 max-w-4xl text-sm leading-relaxed text-muted-foreground">
            FX Prices displays the latest saved conversion quotes configured for
            each market. The recipient amount is taken from the provider quote,
            while the effective rate is calculated as recipient amount divided
            by source amount. Quotes are snapshots, not a promise of the price
            you will receive when you make a transfer.
          </p>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
