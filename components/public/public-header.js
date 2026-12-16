import Image from "next/image";
import Link from "next/link";

export default function PublicHeader() {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href="/"
          aria-label="FX Prices home"
          className="flex min-h-11 items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Image src="/hat-glasses.svg" width={26} height={26} alt="" />
          </span>
          <span className="text-base font-semibold tracking-tight">
            FX Prices
          </span>
        </Link>
        <nav
          aria-label="Public navigation"
          className="flex items-center gap-2 sm:gap-5"
        >
          <Link
            href="/send-comparison"
            className="flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Send rates
          </Link>
          <Link
            href="/currency-pairs"
            className="flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="sm:hidden">Pairs</span>
            <span className="hidden sm:inline">Currency pairs</span>
          </Link>
          <Link
            href="/sign-in"
            className="flex min-h-11 items-center rounded-md border border-border px-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Sign in
          </Link>
        </nav>
      </div>
    </header>
  );
}
