import { Analytics } from "@vercel/analytics/next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import SiteShell from "../components/layout/site-shell";
import "./globals.css";

export const metadata = {
  metadataBase: new URL("https://fxprices.vercel.app"),
  title: {
    default: "FX Prices — Compare Currency Conversion Prices",
    template: "%s | FX Prices",
  },
  description:
    "Compare saved Wise and Revolut conversion prices by the amount your recipient gets. Explore exchange rate calculators for configured currency pairs.",
  applicationName: "FX Prices",
  openGraph: {
    type: "website",
    siteName: "FX Prices",
    title: "FX Prices — Compare Currency Conversion Prices",
    description:
      "Compare saved provider quotes and see the recipient amount for configured currency pairs.",
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#ffffff",
};

export default function Layout({ children }) {
  return (
    <html lang="en" className="bg-background">
      <body className={`${GeistSans.variable} ${GeistMono.variable}`}>
        <a
          href="#workspace"
          className="sr-only z-50 rounded bg-primary p-3 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          Skip to content
        </a>
        <SiteShell>{children}</SiteShell>
        <Analytics />
      </body>
    </html>
  );
}
