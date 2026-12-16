export default function robots() {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/pair/", "/currency-pairs", "/send-comparison"],
      disallow: [
        "/admin",
        "/dashboard",
        "/profile",
        "/api/",
        "/sign-in",
        "/sign-up",
      ],
    },
    sitemap: "https://fxprices.vercel.app/sitemap.xml",
  };
}
