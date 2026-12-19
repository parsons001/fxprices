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

User roles (`standard`, `subscribed`, `admin`) are stored in the Better Auth `user` collection. New accounts receive `standard`; authorization reads the stored role and does not infer admin status from an email address. To assign or change a role, run this command with MongoDB environment variables configured:

```sh
node --env-file=.env.local scripts/set-user-role.js --email=account@example.com --role=admin
```

Use `--role=standard` or `--role=subscribed` as needed. In a deployment environment where MongoDB variables are already set, omit `--env-file=.env.local`.

## Saved results

The app reads `fxprices_app.conversion_snapshots`, selecting the newest `fetchedAt` for each provider and currency/amount pair, with document ID as a tie-breaker. The Convert and Send pages read MongoDB afresh. Filters operate locally on those saved results. Saved timestamps, provider errors, empty states and database failures are displayed; there is no live-quote fallback.

Currency sections include provider tables and markup charts. Revolut fees are deducted from the selected GBP budget before conversion. Markup compares received currency against the full GBP budget multiplied by the saved Wise mid-market rate. Percentages display two decimals. Paid-plan estimates exclude subscriptions and retain the existing allowance assumptions.

## API and code

- `GET /api/convert`: latest saved snapshots; optional `senderCountry`, `sourceCurrency`, `currency` and `amount` filters. Add `days` to return saved history for that range. Read-only; requires a signed-in session.
- `GET /api/convert/meta`: supported currencies and amounts; requires a signed-in session.
- `POST /api/mcp`: OAuth-protected, read-only MCP server for inspecting both saved quote collections.
- `GET /api/cron/update-quotes`: creates three provider runs and returns HTTP 202 with a shared `refreshId` and a `runs` array containing each provider’s `runId` and `statusUrl`. Requires `Authorization: Bearer <CRON_SECRET>`; missing or incorrect tokens return HTTP 401.
- `GET /api/cron/runs/:runId`: returns one provider run’s planned request count, batch progress, saved quote count and failure reasons. Requires the same cron secret.
- `POST /api/cron/runs/:runId`: republishes an unfinished provider run, reusing saved responses and batch checkpoints. Requires the same cron secret.
- `GET /api/quotes/live`: fetches the same conversion and bank-transfer quotes without saving them. Uses the same filters and authorization as the cron endpoint and returns the quote results in the response.
- `app/page.js`: loads saved results on the server.
- `components/`: converter filters, tables, notes and charts.
- `lib/db/quote-store.js`: MongoDB snapshot reads.
- `lib/db/quote-metrics.js`: all-time quote counts.
- `lib/quotes/update-conversion.js` and `update-send.js`: select providers and fetch their results.
- `lib/jobs/providers/revolut/conversion/pricing.js`: Revolut conversion and paid-plan calculations.

MCP clients connect to `https://<deployed-host>/api/mcp` using Streamable HTTP and OAuth 2.1 authorization-code flow with PKCE. Authorization uses the existing FX Compare sign-in and requires user consent for the `mcp:read` scope. OAuth discovery, protected-resource metadata, and dynamic client registration are enabled for MCP clients. `get_quote_database_overview` returns raw observation counts and date ranges by market. `list_quote_snapshots` returns paginated daily UTC averages from `conversion_snapshots` and `send_snapshots`, with country, currency, amount and date filters. Daily averages are grouped by market, provider and plan; each market/day record includes the average mid-market benchmark rate, and each quote includes its average provider rate, fee, recipient amount, and observation count. Results are cached for one hour. Pagination is capped at 100 daily records per page. The tools are read-only and cannot modify the database.

The Dashboard sidebar's ChatGPT card copies the MCP endpoint URL for adding FX Compare as a custom app/connector in ChatGPT. Complete the OAuth sign-in and consent when ChatGPT connects.

`npm test` checks calculations, ingestion and the authenticated read-only endpoints.

## Vercel deployment

Set `MONGODB_URI`, `MONGODB_DB` and `CRON_SECRET` in the deployment environment (or `.env.local` for local development). Standalone MongoDB is supported. The client sets `retryWrites: false`, and provider runs use individually atomic, repeatable writes rather than multi-document transactions. `CRON_SECRET` protects quote updates. MCP authorization uses the Better Auth configuration above; OAuth clients discover endpoints from the OAuth metadata routes and use the registered `mcp:read` scope. No Vercel cron schedule is configured.

Create the provider-aware snapshot indexes once per database before deployment:

```sh
node --env-file=.env.local scripts/ensure-quote-indexes.js
```

In deployment environments where MongoDB variables are already set, omit `--env-file=.env.local`. Index creation can increase database load while it runs.

The refresh uses `@vercel/queue`. Deploy `vercel.json` with the `provider-refresh-wise`, `provider-refresh-revolut` and `provider-refresh-remitly` topics. Each topic has one concurrent consumer. Vercel supplies queue authentication in deployed functions. For local queue development, link the project with `vercel link`, pull credentials with `vercel env pull`, then use `npm run dev`. See [Vercel Queues setup](https://vercel.com/docs/queues/quickstart).

Each refresh creates one `provider_runs` document and one queue message for each provider. The run stores its provider, countries, configuration snapshot, configured request rate, upfront request count, progress and batch outcomes. A shared refresh ID groups the three providers’ historical snapshots. A configured request is one mode/country/currency pair/amount for one provider; returned plan prices are counted separately in `quotesRetrieved`.

Configure `providerRequestsPerSecond` independently for each provider in admin quote settings; it defaults to 10. Requests start evenly (10/second means one start every 100 ms), with a fixed internal cap of 200 in-flight requests per provider. Slow responses occupy their own slots without blocking other work. Fresh requests and retries share the same limiter. Ordinary failures retry after 5 and 10 seconds, up to three attempts total, without pausing unrelated requests.

A 429 halves the provider's current rate (down to 0.25 requests/second) and pauses new starts for at least five seconds. `Retry-After` (seconds or HTTP date) extends the pause when provided. Requests already in flight can finish and save. Multiple 429s during a cooldown extend it without repeatedly halving the rate. After the cooldown expires, each successful response raises the rate by one request/second, capped by the configured rate. Rate, pacing and cooldown state persist across deliveries and carry into later runs for the same provider. Long cooldowns yield the queue message instead of holding a function open.

Provider runs have a 330-second lease and a unique running-provider index. Workers have no shorter application work budget and run until completion, a long cooldown, or the 300-second function limit. Attempts are persisted before network calls. Deterministic snapshot IDs and absolute progress checkpoints prevent duplicate responses or counts after interrupted writes; an expired lease lets a later delivery resume unfinished work. Recovery skips saved results regardless of completion order; no batch cursor or per-quote job collection is used.

Quotes are saved immediately. Progress updates approximately every five seconds and at delivery boundaries, including requests that finish out of order. Reporting batch size matches the provider's configured requests-per-second value; these groups do not control scheduling. Batches show queued/running/success/partial/failed status and contextual failure reasons. The provider run finishes success, partial or failed based on its saved outcomes. Admin monitoring displays the configured rate, current adaptive rate and quote counts, refreshing every ten seconds. All-time quote counts come from saved snapshots independently of run history.

Run timings include quote attempt duration, serialized state-write queue and database time, snapshot-write time, peak in-flight requests, and scheduler wait time for a slot when a request is otherwise ready. An attempt includes quote processing and may make multiple provider HTTP calls. Slot wait excludes time spent performing other worker operations. Database timings include connection-pool waits but exclude checkpoints and other run-management operations. Attempt and write totals sum overlapping operations and should not be added together or compared directly to runtime. Timings are checkpointed with progress; work since the last checkpoint can be lost if a worker is interrupted, and runs recorded before instrumentation have no timings.

Publishing errors return HTTP 503 with an outcome for every provider and a resume URL for each created run. Other providers are still queued. POST to a run’s resume URL to recover a publishing failure or expired queue message. Infrastructure/storage interruptions redeliver unfinished runs and reuse saved responses. Terminal runs are not reopened; start a new refresh to try their failed requests again.

This is a fresh provider-run architecture. There is no migration or compatibility path for old queue messages. After deploying the new consumers and stopping old workers, remove the obsolete run collections with:

```sh
node --env-file=.env.local scripts/reset-quote-run-history.js
```

The cleanup drops only `quote_jobs`, `cron_runs` and the unused `quote_metrics` counters. It preserves quote snapshots, settings and the new provider runs.

Trigger a database update or fetch quotes without saving with the secret set in your shell environment:

```sh
curl --header "Authorization: Bearer $CRON_SECRET" https://your-app.example/api/cron/update-quotes
curl --header "Authorization: Bearer $CRON_SECRET" https://your-app.example/api/quotes/live
```

Poll or resume using a provider run ID from the trigger’s `runs` array:

```sh
curl --header "Authorization: Bearer $CRON_SECRET" "https://your-app.example/api/cron/runs/$RUN_ID"
curl --request POST --header "Authorization: Bearer $CRON_SECRET" "https://your-app.example/api/cron/runs/$RUN_ID"
```

Chart ranges include Last 24 hours and Last 7 days with UTC hourly points (multiple quotes within an hour are averaged per provider). The 30/60/90/180-day ranges show daily arithmetic mean markup per provider. Missing intervals remain gaps; table quotes remain individual snapshots.

## Navigation

The site navigation links to `/dashboard` (market overview), `/convert` (saved conversion charts and tables) and `/send` (saved bank-transfer comparisons). `/` redirects to `/dashboard`, preserving filter query parameters.

Dashboard quote comparisons are cached for 30 minutes. All-time counts are read from MongoDB and are not cached by the snapshot store.

## Send comparisons

`/send` reuses the Convert filters, Graph/Table views, quote-date selection and hourly/daily chart aggregation. It reads only `send_snapshots` in MongoDB. `/api/send` and `/api/send/meta` require a signed-in session and provide read-only saved results and metadata. Add `days` to `/api/send` to return saved history for that range. No live provider requests are made when either page loads.

The bearer-protected `/api/cron/update-quotes` queues updates for both Convert and Send. Its HTTP 202 response confirms acceptance, not completion; inspect each provider’s `statusUrl` for results and explicit provider errors. There is no automatic Vercel schedule.

Send uses Wise `gateway/v1/price` with `BALANCE` funding and `BANK_TRANSFER` payout. Revolut uses `api/remittance/routes`, selecting `BANK` and the API's plan fees. Remitly uses the public `graphql-public` endpoint's `MarketingCalculatorEstimate` operation for its bank-deposit estimate; it is available only in Send. Source amounts use major source-currency units. Revolut received amounts deduct the API total fee from the source-currency budget before applying the quoted rate. No conversion-plan fee estimates are reused for transfers.

Each International payments currency pair stores its destination country as an ISO-2 code. Remitly converts ISO-2 and ISO-3 codes using the ISO 3166 country dataset; a new currency can be paired with any valid destination country without adding a provider-specific mapping. The country is shown on Send. Intermediary-bank fees are not included in the comparison.

## Sending country

Both pages have a Profile country selector: United Kingdom and Ireland. A separate Source currency selector allows a currency pair independent of the profile country; Target currency choices are limited to configured pairs. The same configured numeric amount ladder applies in the selected source currency. Navigation preserves the selected country; filters, fee comparisons and CSV files use the selected source currency.

Requests and snapshots carry `senderCountry` and `sourceCurrency`. Wise receives `profileCountry`; Revolut receives `country` for conversion and `senderCountry` for remittance. History and latest queries filter by profile country and source currency. Existing snapshots without a country remain UK-only. Revolut paid-plan estimates are provided for GBP and EUR source currencies; other currencies use provider-returned plans only. GBP/EUR Plus estimates apply the 0.5% allowance and weekend assumptions; subscriptions are excluded. API-returned plans take precedence. Send continues using remittance API fees.

The protected update endpoint refreshes United Kingdom and Ireland profiles only. Add `?senderCountry=IE` or `?senderCountry=GB` to update one country. Spain updates are disabled, including explicit `?senderCountry=ES` requests. Spain is not a supported profile in the dropdown or read-only endpoints. No live quote fetching occurs when viewing the pages.

Snapshot quotes contain `provider`, `plan`, `rate`, `displayedFee`, `sourceAmount`, `targetAmount`, `transferFee` and `exchangeFee`. Fees and source amounts use the snapshot's `sourceCurrency`; target amounts use its `currency`. Unavailable fee components and plans are `null`. Estimated-plan status is stored separately in the snapshot's `quoteEstimates`. Quote filters use the `amount` query parameter in both Convert and Send.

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

For background execution, follow `app/api/cron/update-quotes/route.js` → `lib/jobs/quote-queue.js` → `quote-worker.js`. `lib/jobs/provider-run-store.js` records provider and batch progress and saves each response. `lib/jobs/quote-plan.js` expands settings into provider requests. Provider update analytics, including previous provider runs and batch status, are in `app/admin/cron-runs/page.js` and `components/admin/cron-runs-analytics.js`.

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
