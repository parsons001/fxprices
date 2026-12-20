import QuotePage from "../../components/quotes/quote-page";

export default function Page({ searchParams }) {
  return <QuotePage mode="convert" searchParams={searchParams} />;
}
