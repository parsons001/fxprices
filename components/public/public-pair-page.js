import Link from "next/link";
import PublicCalculator from "./public-calculator";
import PublicFooter from "./public-footer";
import PublicHeader from "./public-header";
import PublicPairList from "./public-pair-list";

export default function PublicPairPage({
  pairs,
  pair,
  amounts,
  amount,
  snapshots,
}) {
  const source = pair.sourceCurrency;
  const target = pair.currency;
  const pairName = `${pair.sourceName} to ${pair.targetName}`;
  const faqs = [
    {
      question: `How is the ${source} to ${target} effective rate calculated?`,
      answer:
        "The effective rate is the provider's quoted recipient amount divided by the source amount. It reflects the quote total, including fees reported by that provider, rather than only its headline exchange rate.",
    },
    {
      question: `Why do ${source} to ${target} quotes differ between providers?`,
      answer:
        "Providers can use different exchange rates, fees, pricing plans, and rounding rules. Comparing the amount received for the same source amount makes those differences easier to see.",
    },
    {
      question: `Are these ${source} to ${target} prices guaranteed?`,
      answer:
        "No. FX Prices shows saved provider quote snapshots with their update time. Provider prices and availability can change before a transfer is confirmed.",
    },
  ];
  const faqStructuredData = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicHeader />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-7 sm:px-6 sm:pt-10">
        <nav
          aria-label="Breadcrumb"
          className="mb-6 text-sm text-muted-foreground"
        >
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link className="min-h-11 py-3 hover:text-foreground" href="/">
                FX Prices
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>
              <Link
                className="min-h-11 py-3 hover:text-foreground"
                href="/currency-pairs"
              >
                Currency pairs
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li aria-current="page" className="font-medium text-foreground">
              {source} to {target}
            </li>
          </ol>
        </nav>

        <section className="grid items-start gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-12">
          <div className="flex flex-col gap-4">
            <p className="text-sm font-semibold tracking-wide text-muted-foreground">
              CURRENCY CONVERSION GUIDE
            </p>
            <h1 className="text-balance text-4xl font-semibold leading-tight tracking-[-0.04em] sm:text-5xl">
              {source} to {target} exchange rate
            </h1>
            <p className="text-base leading-relaxed text-muted-foreground sm:text-lg">
              Compare the latest saved {pairName} conversion prices for{" "}
              {pair.countryName}. See how much the recipient gets after the
              provider&apos;s quoted fees.
            </p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              This guide covers the {source}/{target} currency pair. The
              comparison uses the same {source} budget for each provider and
              shows the recipient amount and effective exchange rate.
            </p>
          </div>
          <PublicCalculator
            pairs={pairs}
            pair={pair}
            amounts={amounts}
            amount={amount}
            snapshots={snapshots}
            formAction={`/pair/${pair.slug}`}
          />
        </section>

        <section className="mt-12 grid gap-8 border-y border-border py-8 lg:grid-cols-[1fr_1fr]">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Understanding the {source}/{target} rate
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              An exchange rate tells you how many {target} units correspond to
              one {source}. The amount received can be lower than a simple rate
              calculation when a provider includes transfer charges or applies a
              different customer plan. FX Prices compares each provider&apos;s
              saved recipient amount for an identical source budget, so the
              effective rate accounts for the quote total.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              The prices above come from saved quote records for the{" "}
              {pair.countryName} profile. Check the timestamp beside each
              comparison and confirm the final rate and fees with your provider
              before sending money.
            </p>
          </div>
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              How to compare conversion prices
            </h2>
            <ol className="mt-3 flex flex-col gap-3 text-sm leading-relaxed text-muted-foreground">
              <li>
                <span className="font-semibold text-foreground">
                  Choose a budget.
                </span>{" "}
                Select one of the amounts configured for this pair.
              </li>
              <li>
                <span className="font-semibold text-foreground">
                  Compare what arrives.
                </span>{" "}
                Review each provider&apos;s quoted recipient amount, not just
                its headline rate.
              </li>
              <li>
                <span className="font-semibold text-foreground">
                  Check the details.
                </span>{" "}
                Verify the quote date, fees, and current availability before
                confirming a transfer.
              </li>
            </ol>
          </div>
        </section>

        <section className="mt-10" aria-labelledby="faq-heading">
          <h2
            id="faq-heading"
            className="text-2xl font-semibold tracking-tight"
          >
            Questions about {source} to {target}
          </h2>
          <div className="mt-4 flex flex-col gap-3">
            {faqs.map(({ question, answer }) => (
              <article
                key={question}
                className="rounded-xl border border-border bg-card px-5 py-4"
              >
                <h3 className="font-semibold">{question}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {answer}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-12">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground">
                More markets
              </p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">
                Other currency pair guides
              </h2>
            </div>
            <Link
              href="/currency-pairs"
              className="flex min-h-11 items-center rounded-md text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Browse all pairs
            </Link>
          </div>
          <PublicPairList
            pairs={pairs.filter((entry) => entry.slug !== pair.slug)}
            limit={6}
          />
        </section>
      </main>
      <PublicFooter />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(faqStructuredData).replace(/</g, "\\u003c"),
        }}
      />
    </div>
  );
}
