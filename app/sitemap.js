import { getPublicSiteConfig } from "../lib/public-site.js";

export const dynamic = "force-dynamic";

export default async function sitemap() {
  const { pairs } = await getPublicSiteConfig();
  const baseUrl = "https://fxprices.vercel.app";
  const urls = [
    "",
    "/currency-pairs",
    "/send-comparison",
    ...pairs.map((pair) => `/pair/${pair.slug}`),
  ];

  return urls.map((path) => ({
    url: `${baseUrl}${path}`,
    changeFrequency: path.startsWith("/pair/") ? "daily" : "weekly",
    priority: path === "" ? 1 : path === "/currency-pairs" ? 0.8 : 0.7,
  }));
}
