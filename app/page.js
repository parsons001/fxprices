import PublicHome from "../components/public/public-home";
import {
  findPublicPair,
  getPublicPairSnapshots,
  getPublicSiteConfig,
  supportedPublicAmount,
} from "../lib/public-site.js";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Compare Currency Conversion Prices",
  description:
    "Compare the latest saved Wise and Revolut conversion quotes. See recipient amounts and effective exchange rates for configured currency pairs.",
  alternates: { canonical: "/" },
};

export default async function Home({ searchParams = {} }) {
  const params = await searchParams;
  const { pairs, amounts, defaultPair } = await getPublicSiteConfig();
  const pair = findPublicPair(pairs, params.pair) ?? defaultPair;
  const amount = supportedPublicAmount(params.amount, amounts);
  const snapshots =
    pair && amount ? await getPublicPairSnapshots(pair, amount) : [];

  return (
    <PublicHome
      pairs={pairs}
      amounts={amounts}
      pair={pair}
      amount={amount}
      snapshots={snapshots}
    />
  );
}
