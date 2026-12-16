import Link from "next/link";

export default function PublicPairList({ pairs, limit }) {
  const visiblePairs = Number.isInteger(limit) ? pairs.slice(0, limit) : pairs;

  if (!visiblePairs.length) {
    return (
      <p className="rounded-xl border border-border bg-card px-5 py-6 text-sm text-muted-foreground">
        Currency pair guides will appear here when comparison markets are
        configured.
      </p>
    );
  }

  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {visiblePairs.map((pair) => (
        <li key={pair.slug}>
          <Link
            href={`/pair/${pair.slug}`}
            className="flex min-h-16 items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>
              <span className="block font-medium">
                {pair.sourceCurrency} <span aria-hidden="true">→</span>{" "}
                {pair.currency}
              </span>
              <span className="block text-sm text-muted-foreground">
                {pair.sourceName} to {pair.targetName}
              </span>
            </span>
            <span aria-hidden="true" className="font-mono text-base">
              ↗
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
