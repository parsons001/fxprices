import Link from "next/link";

export default function PublicFooter() {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>FX Prices compares saved provider quotes. Prices can change.</p>
        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap gap-x-5 gap-y-2"
        >
          <Link
            className="min-h-11 py-3 hover:text-foreground"
            href="/send-comparison"
          >
            Send rates
          </Link>
          <Link
            className="min-h-11 py-3 hover:text-foreground"
            href="/currency-pairs"
          >
            Currency pairs
          </Link>
          <Link className="min-h-11 py-3 hover:text-foreground" href="/sign-in">
            Sign in
          </Link>
        </nav>
      </div>
    </footer>
  );
}
