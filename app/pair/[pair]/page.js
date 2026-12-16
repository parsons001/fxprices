import { notFound } from "next/navigation";
import PublicPairPage from "../../../components/public/public-pair-page";
import {
  findPublicPair,
  getPublicPairSnapshots,
  getPublicSiteConfig,
  supportedPublicAmount,
} from "../../../lib/public-site.js";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { pair: slug } = await params;
  const { pairs } = await getPublicSiteConfig();
  const pair = findPublicPair(pairs, slug);
  if (!pair)
    return {
      title: "Currency pair not found",
      robots: { index: false, follow: false },
    };

  return {
    title: `${pair.sourceCurrency} to ${pair.currency} Exchange Rate & Calculator`,
    description: `Compare saved ${pair.sourceName} to ${pair.targetName} conversion quotes. Check the recipient amount and effective exchange rate for ${pair.countryName}.`,
    alternates: { canonical: `/pair/${pair.slug}` },
    openGraph: {
      title: `${pair.sourceCurrency} to ${pair.currency} exchange rate`,
      description: `Compare the latest saved ${pair.sourceCurrency}/${pair.currency} provider prices by amount received.`,
      type: "article",
    },
  };
}

export default async function CurrencyPairPage({ params, searchParams = {} }) {
  const [{ pair: slug }, query, config] = await Promise.all([
    params,
    searchParams,
    getPublicSiteConfig(),
  ]);
  const pair = findPublicPair(config.pairs, slug);
  if (!pair) notFound();

  const amount = supportedPublicAmount(query.amount, config.amounts);
  const snapshots = amount ? await getPublicPairSnapshots(pair, amount) : [];

  return (
    <PublicPairPage
      pairs={config.pairs}
      pair={pair}
      amounts={config.amounts}
      amount={amount}
      snapshots={snapshots}
    />
  );
}
