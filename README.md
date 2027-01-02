# FX Convert

A Next.js app displaying the latest MongoDB snapshot for each currency and GBP amount. Loading the page and changing filters never request new provider quotes or write to the database.

## Run

Quote settings are stored in MongoDB and managed from **Admin → Quote settings**. Convert and international payments have independent currency-pair configurations. The application reads quote settings from the `app_settings` collection in MongoDB; if the settings document is missing, it reports an error instead of falling back to an external configuration store.

```sh
npm install
npm run dev
```

For production, run `npm run build` followed by `npm start`.

## Authentication

Users can register with email/password or Google. Email verification is required. Verification, password-reset and email-change confirmation links are sent through the configured SMTP server. Authentication data is stored in MongoDB using Better Auth.

Configure these server-only variables in `.env.local` and in the deployment environment:

- `BETTER_AUTH_SECRET`: random secret of at least 32 characters.
- `BETTER_AUTH_URL`: canonical site origin, such as `https://fx.example.com`.
- `BETTER_AUTH_TRUSTED_ORIGINS`: optional comma-separated extra website origins if you use a custom development port, preview deployment, or a separate frontend origin. The configured `BETTER_AUTH_URL` and local `http://localhost:3000` / `http://127.0.0.1:3000` in development are trusted automatically; production origins should be listed explicitly.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google OAuth credentials. Add `${BETTER_AUTH_URL}/api/auth/callback/google` as an authorized redirect URI in Google Cloud.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM`: SMTP connection and sender settings. Use port `587` with `SMTP_SECURE=false` for STARTTLS, or port `465` with `SMTP_SECURE=true` for implicit TLS.

The Better Auth handler is mounted at `/api/auth/[...all]`. Website pages are protected. The MCP endpoint requires OAuth authorization through existing FX Compare accounts. Quote-update endpoints continue to require their existing cron secret.

Cookie-authenticated settings, preference and admin changes require JSON and an `Origin` matching `BETTER_AUTH_URL` or `BETTER_AUTH_TRUSTED_ORIGINS`.

User roles (`standard`, `subscribed`, `admin`) are stored in the Better Auth `user` collection. New accounts receive `standard`; authorization reads the stored role and does not infer admin status from an email address.

## Saved results

The app reads `fxprices_app.conversion_snapshots`, selecting the newest `fetchedAt` for each provider and currency/amount pair, with document ID as a tie-breaker. The Convert and Send pages read MongoDB afresh. Filters operate locally on those saved results. Saved timestamps, provider errors, empty states and database failures are displayed; there is no live-quote fallback.

Currency sections include provider tables and markup charts. Revolut fees are deducted from the selected GBP budget before conversion. Markup compares received currency against the full GBP budget multiplied by the saved Wise mid-market rate. Negative markup means more is received than at mid-market; positive markup means less. Paid-plan estimates exclude subscriptions and retain the existing allowance assumptions.

## API and code

- `GET /api/convert`: latest saved snapshots; optional `senderCountry`, `sourceCurrency`, `currency` and `amount` filters. Add `days` to return saved history for that range. Read-only; requires a signed-in session.
- `GET /api/convert/meta`: supported currencies and amounts; requires a signed-in session.
- `PATCH /api/user-preferences`: saves the signed-in user's quote display preferences.
- `POST /api/mcp`: OAuth-protected, read-only MCP server for inspecting both saved quote collections.
- `POST /api/admin/provider-jobs`: starts an update for all providers and returns a shared `refreshId` and per-provider outcomes. Requires an admin session.
- `GET /api/admin/provider-jobs/:runId`: returns one provider run’s planned request count, batch progress, saved quote count and failure reasons. Requires an admin session.
- `POST /api/admin/provider-jobs/:runId`: republishes an unfinished provider run. Requires an admin session.
- `DELETE /api/admin/provider-jobs/:runId`: deletes a finished provider run and its linked quote snapshots. Requires an admin session; queued or running runs cannot be deleted.
- `app/page.js`: loads saved results on the server.
- `components/`: converter filters, tables, notes and charts.
- `lib/db/quote-store.js`: MongoDB snapshot reads.
- `lib/quotes/update-conversion.js` and `update-send.js`: select providers and fetch their results.
- `lib/jobs/providers/revolut/conversion/pricing.js`: Revolut conversion and paid-plan calculations.

Admin API endpoints return JSON errors for missing sessions (401), non-admin users (403), and session-verification failures (503).

MCP clients connect to `https://<deployed-host>/api/mcp` using Streamable HTTP and OAuth 2.1 authorization-code flow with PKCE. Authorization uses the existing FX Compare sign-in and requires user consent for the `mcp:read` scope. OAuth discovery, protected-resource metadata, and dynamic client registration are enabled for MCP clients. `get_quote_database_overview` returns raw observation counts and date ranges by market. `list_quote_snapshots` returns paginated daily UTC averages from `conversion_snapshots` and `send_snapshots`, with country, currency, amount and date filters. Daily averages are grouped by market, provider and plan; each market/day record includes the average mid-market benchmark rate, and each quote includes its average provider rate, fee, recipient amount, and observation count. Results are cached for one hour. Pagination is capped at 100 daily records per page. The tools are read-only and cannot modify the database.

The Dashboard sidebar's ChatGPT card copies the MCP endpoint URL for adding FX Compare as a custom app/connector in ChatGPT. Complete the OAuth sign-in and consent when ChatGPT connects.

`npm test` checks calculations, ingestion and the authenticated read-only endpoints.

## Vercel deployment

Set `MONGODB_URI` and `MONGODB_DB` in the deployment environment (or `.env.local` for local development). Standalone MongoDB is supported. The client sets `retryWrites: false`, and provider runs use individually atomic, repeatable writes rather than multi-document transactions. MCP authorization uses the Better Auth configuration above; OAuth clients discover endpoints from the OAuth metadata routes and use the registered `mcp:read` scope.

Set `WISE_API_TOKEN` securely in local and deployment environments for the Wise mid-market rates provider.

Before deployment, create these MongoDB indexes:

- On each of `conversion_snapshots`, `send_snapshots` and `spend_snapshots`: `(providerRunId: 1)`, `(senderCountry: 1, sourceCurrency: 1, currency: 1, amount: 1, provider: 1, fetchedAt: -1, _id: -1)` and `(senderCountry: 1, sourceCurrency: 1, fetchedAt: -1)`.
- On `provider_runs`: `(startedAt: -1)`, unique `(refreshId: 1, provider: 1)` and unique `(scheduleExecutionId: 1, provider: 1)` with a partial filter matching only string `scheduleExecutionId` values.
- On `mid_market_rates`: unique `(runId: 1, sourceCurrency: 1, currency: 1)` and `(providerRunId: 1)`.

Index creation can increase database load while it runs. Resolve duplicate `(refreshId, provider)` and `(scheduleExecutionId, provider)` values before creating the respective unique indexes.

The refresh uses `@vercel/queue`. Deploy `vercel.json` with the `provider-refresh-wise`, `provider-refresh-mid-market`, `provider-refresh-revolut`, `provider-refresh-remitly`, `provider-refresh-lemfi`, `provider-refresh-western-union`, `provider-refresh-taptapsend`, `provider-refresh-visa` and `provider-refresh-mastercard` topics. Each topic has one concurrent consumer. Vercel supplies queue authentication in deployed functions. For local queue development, link the project with `vercel link`, pull credentials with `vercel env pull`, then use `npm run dev`. See [Vercel Queues setup](https://vercel.com/docs/queues/quickstart).

Each refresh creates one `provider_runs` document and one queue message for each provider. The run stores its provider, countries, configuration snapshot, configured request rate, upfront request count, progress and batch outcomes. A shared refresh ID groups the providers' historical snapshots. The Mid-market provider makes one Wise API request per refresh and saves one rate per configured currency pair in `mid_market_rates`; other providers request one mode/country/currency pair/amount at a time, and returned plan prices are counted separately in `quotesRetrieved`.

Configure `providerRequestsPerSecond` independently for each provider in admin quote settings; it defaults to 10. Requests start evenly (10/second means one start every 100 ms), with a fixed internal cap of 200 in-flight requests per provider. The rate applies to quote requests, which may each make multiple provider HTTP calls. Each request is attempted once; errors, including 429 responses, are recorded without retrying or pausing.

Batch size matches the provider's configured requests-per-second value. The worker waits for each batch to finish, saves its snapshots in bulk, and updates the run's batch results and quote count. Separate snapshot collections require separate writes. The run finishes success, partial or failed based on its batch results. Admin monitoring displays batch progress and quote counts, refreshing every ten seconds.

Admins can delete a finished provider run and its linked snapshots from Provider updates. This does not delete the other providers' runs from the same refresh.

The worker uses Vercel's default function duration and does not checkpoint individual requests or resume individual batches. If a queue message is redelivered after an interruption, the run starts again and can repeat provider requests; saved snapshots use deterministic IDs. Publishing errors return HTTP 503 with an outcome for every provider. POST to a run's resume URL to enqueue an unfinished run again. Terminal runs are not reopened; start a new refresh to try their failed requests.

This is a fresh provider-run architecture. There is no migration or compatibility path for old queue messages.

Vercel Schedules invokes the private provider-refresh function hourly in UTC. The function waits five seconds before dispatching the refresh so Wise's hourly mid-market rate update has time to publish. Each scheduled run records the execution ID; attempting to create another run for the same execution and provider fails instead of enqueueing it again. A duplicate delivery reports an error, and an existing run whose enqueue failed must be resumed manually. Vercel applies a jitter window, and function-target failures are not retried automatically. The schedule becomes active when deployed to production; new preview schedules start inactive. To test it locally with a current Vercel CLI:

```sh
vercel dev
# In another terminal:
vercel schedules invoke provider-refresh --local
```

Admins can also start an update from Provider updates or via `POST /api/admin/provider-jobs`, then use a provider run ID to view or resume it via `/api/admin/provider-jobs/:runId`.

Chart ranges include Last 24 hours and Last 7 days with UTC hourly points (multiple quotes within an hour are averaged per provider). The 30/60/90/180-day ranges show daily arithmetic mean markup per provider. Missing intervals remain gaps; table quotes remain individual snapshots.

## Navigation

The site navigation links to `/dashboard` (market overview), `/convert` (saved conversion charts and tables), `/send` (saved bank-transfer comparisons), and `/spend` (card scheme rates). `/` redirects to `/dashboard`, preserving filter query parameters.

Dashboard quote comparisons are cached for 30 minutes. The provider-run data points tile sums the saved quotes from the latest run for each provider.

## International card payments

The card page compares the Visa and Mastercard transaction-to-cardholder-billing amounts, with no issuer fee, against Wise's mid-market rate. Amounts are transaction amounts. Markup is `(1 - billing amount / (transaction amount × mid-market rate)) × 100`; a negative value is a higher cardholder cost. Scheme rates are indicative and actual charges may differ. Same-currency transactions use a rate of one and do not call the schemes.

The page uses the shared quote filters, chart, date selector and table. Its filter preferences are shared with Convert and Send; provider selections not applicable to the current page are retained. `GET /api/spend` and `GET /api/spend/meta` require a signed-in session and read saved data only.

Card pairs are edited alongside Convert and international payment pairs in Admin → Provider settings and stored in the same quote settings document. Quote amounts are shared with the other pages.

The hourly provider refresh and manual Provider updates include Spend requests for Visa, Mastercard and Wise. Each provider fetches its rate once per pair (and, for Wise, profile country) per run, independently of the amount ladder. Results and errors are stored in `spend_snapshots`. Deploy the new queue triggers in `vercel.json` and create the indexes above. Verify that both public calculator endpoints are reachable from the deployment; browser-session cookies are not used.

## Send comparisons

`/send` reuses the Convert filters, Graph/Table views, quote-date selection and hourly/daily chart aggregation. It reads only `send_snapshots` in MongoDB. `/api/send` and `/api/send/meta` require a signed-in session and provide read-only saved results and metadata. Add `days` to `/api/send` to return saved history for that range. No live provider requests are made when either page loads.

The hourly schedule and admin provider-jobs endpoint queue updates for both Convert and Send. An HTTP 202 response confirms acceptance, not completion; use each provider’s `runId` to inspect results and errors through the admin provider-jobs endpoint.

Send uses Wise `gateway/v1/price` with `BALANCE` funding and `BANK_TRANSFER` payout. Revolut uses `api/remittance/routes`, selecting `BANK` and the API's plan fees. Remitly uses the public `graphql-public` endpoint's `MarketingCalculatorEstimate` operation for its bank-deposit estimate; it is available only in Send. Source amounts use major source-currency units. Revolut received amounts deduct the API total fee from the source-currency budget before applying the quoted rate. No conversion-plan fee estimates are reused for transfers.

Each International payments currency pair stores its destination country as an ISO-2 code. Remitly converts ISO-2 and ISO-3 codes using the ISO 3166 country dataset; a new currency can be paired with any valid destination country without adding a provider-specific mapping. The country is shown on Send. Intermediary-bank fees are not included in the comparison.

## Sending country

Both pages have a Profile country selector: United Kingdom and Ireland. A separate Source currency selector allows a currency pair independent of the profile country; Target currency choices are limited to configured pairs. The same configured numeric amount ladder applies in the selected source currency. Navigation preserves the selected country; filters, fee comparisons and CSV files use the selected source currency.

Requests and snapshots carry `senderCountry` and `sourceCurrency`. Wise receives `profileCountry`; Revolut receives `country` for conversion and `senderCountry` for remittance. History and latest queries filter by profile country and source currency. Existing snapshots without a country remain UK-only. Revolut paid-plan estimates are provided for GBP and EUR source currencies; other currencies use provider-returned plans only. GBP/EUR Plus estimates apply the 0.5% allowance and weekend assumptions; subscriptions are excluded. API-returned plans take precedence. Send continues using remittance API fees.

The protected update endpoint refreshes United Kingdom and Ireland profiles only. Add `?senderCountry=IE` or `?senderCountry=GB` to update one country. Spain updates are disabled, including explicit `?senderCountry=ES` requests. Spain is not a supported profile in the dropdown or read-only endpoints. No live quote fetching occurs when viewing the pages.

Snapshot quotes contain `provider`, `plan`, `rate`, `displayedFee`, `sourceAmount`, `targetAmount`, `transferFee` and `exchangeFee`. Fees and source amounts use the snapshot's `sourceCurrency`; target amounts use its `currency`. Unavailable fee components and plans are `null`. Quote filters use the `amount` query parameter in both Convert and Send.

## Code organization

- `app/`: Next.js routes, page entry points and layouts.
- `components/layout/`: navigation and page headings.
- `components/quotes/`: quote pages, filters, tables and notes.
- `components/charts/`: markup chart presentation.
- `components/ui/`: reusable UI primitives.
- `lib/api/`: shared API handlers and metadata responses.
- `lib/config/`: supported currencies, amounts and countries.
- `lib/db/`: MongoDB access and snapshot stores.
- `lib/jobs/`: job planning, queue publishing, workers and provider implementations.
- `lib/jobs/providers/`: Wise, Revolut and Remitly fetching and Revolut plan calculations.
- `lib/quotes/`: filters, fee comparisons, snapshots and update summaries.
- `lib/charts/`: history aggregation and CSV exports.
- `lib/utils/`: formatting and CSS class helpers.
- `test/`: automated tests.

### Finding provider code

Provider code is grouped by mode, with the same three files in each folder:

```text
lib/jobs/providers/
  wise/
    send/          index.js  api.js  pricing.js
    conversion/    index.js  api.js  pricing.js
  revolut/
    send/          index.js  api.js  pricing.js
    conversion/    index.js  api.js  pricing.js
  remitly/
    send/          index.js  api.js  pricing.js
  shared/
    http.js
    track-request.js
    fixed-budget.js
```

- `index.js`: entry point — `fetchSend(context)` or `fetchConversion(context)`.
- `api.js`: that mode’s endpoint, request parameters and raw response.
- `pricing.js`: that mode’s response parsing and fee calculations. Revolut’s conversion plan calculations live in `revolut/conversion/pricing.js`.

Shared helpers handle HTTP requests, request timing and the fixed-budget calculation used by both Revolut modes.

The provider files return quotes; they do not manage queues or write to MongoDB. `lib/quotes/update-conversion.js` and `update-send.js` select providers and apply exclusions.

For background execution, follow `app/api/schedules/provider-refresh/route.js` or `app/api/admin/provider-jobs/route.js` → `lib/jobs/start-provider-refresh.js` → `lib/jobs/quote-queue.js` → `quote-worker.js`. `lib/jobs/provider-run-store.js` records provider and batch progress and saves each response. `lib/jobs/quote-plan.js` expands settings into provider requests. Provider update analytics, including previous provider runs and batch status, are in `app/admin/provider-jobs/page.js` and `components/admin/cron-runs-analytics.js`.

### Quote exclusions

Provider exclusions are managed in **Admin → Quote settings** and exclude exact provider requests before fetching. Each rule specifies all four fields:

```json
[
  {
    "provider": "Revolut",
    "amount": 100,
    "sourceCurrency": "JPY",
    "currency": "JPY"
  }
]
```

An empty list enables all requests. There are no built-in exclusions. Providers are `Wise`, `Revolut` and `Remitly`; Remitly rules apply to Send only. Other provider rules apply wherever that provider is available. Rules apply to all sender countries. Other amounts and pairs continue running. Excluded requests produce no provider errors or timing entries. Cron jobs excluded for every applicable provider are not scheduled.
