# FX Convert

A Next.js app displaying the latest MongoDB snapshot for each currency and GBP amount. Loading the page and changing filters never request new provider quotes or write to the database.

## Run

Currency and amount settings require Vercel Global Config. The SDK reads the server-side `GLOBAL_CONFIG` connection string by default, and falls back to `EDGE_CONFIG` if `GLOBAL_CONFIG` is not set. Set `FX_CURRENCY_PAIRS` to an object keyed by profile country, with each value an array of source/target pairs (for example `{"GB":["GBP:AED","GBP:EUR"],"IE":["EUR:GBP","EUR:USD"]}`). Configure a separate list for every supported profile country (`GB` and `IE`). Identical pairs such as `EUR:EUR` are allowed; the app requests them from providers like other pairs, so provider fees or availability still apply. Set `FX_AMOUNTS` to an array of positive numbers (for example `[100, 500, 1000]`). The app derives available currencies from the pairs configured for the selected profile country and reports an error if the connection or either key is missing or invalid. Neither setting has an environment-variable or file fallback.

```sh
npm install
npm run dev
```

For production, run `npm run build` followed by `npm start`. Configure the same environment variables on your deployment; do not expose `GLOBAL_CONFIG` to client-side code.

## Authentication

Users can register with email/password or Google and sign in immediately; email verification is not required. Password-reset and email-change confirmation links are sent through the configured SMTP server. Authentication data is stored in MongoDB using Better Auth.

Configure these server-only variables in `.env.local` and in the deployment environment:

- `BETTER_AUTH_SECRET`: random secret of at least 32 characters.
- `BETTER_AUTH_URL`: canonical site origin, such as `https://fx.example.com`.
- `BETTER_AUTH_TRUSTED_ORIGINS`: optional comma-separated extra website origins if you use a custom development port, preview deployment, or a separate frontend origin. The configured `BETTER_AUTH_URL` and local `http://localhost:3000` / `http://127.0.0.1:3000` in development are trusted automatically; production origins should be listed explicitly.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google OAuth credentials. Add `${BETTER_AUTH_URL}/api/auth/callback/google` as an authorized redirect URI in Google Cloud.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM`: SMTP connection and sender settings. Use port `587` with `SMTP_SECURE=false` for STARTTLS, or port `465` with `SMTP_SECURE=true` for implicit TLS.

The Better Auth handler is mounted at `/api/auth/[...all]`. Website pages are protected. The MCP endpoint requires OAuth authorization through existing FX Compare accounts. Quote-update endpoints continue to require their existing cron secret.

User roles (`standard`, `subscribed`, `admin`) are stored in the Better Auth `user` collection. New accounts receive `standard`; authorization reads the stored role and does not infer admin status from an email address. To assign or change a role, run this command with MongoDB environment variables configured:

```sh
node --env-file=.env.local scripts/set-user-role.js --email=account@example.com --role=admin
```

Use `--role=standard` or `--role=subscribed` as needed. In a deployment environment where MongoDB variables are already set, omit `--env-file=.env.local`.

## Saved results

The app reads `fxprices_app.conversion_snapshots`, selecting the newest `fetchedAt` for each provider and currency/amount pair, with document ID as a tie-breaker. Every page load reads MongoDB afresh. Filters operate locally on those saved results. Saved timestamps, provider errors, empty states and database failures are displayed; there is no live-quote fallback.

Currency sections include provider tables and markup charts. Revolut fees are deducted from the selected GBP budget before conversion. Markup compares received currency against the full GBP budget multiplied by the saved Wise mid-market rate. Percentages display two decimals. Paid-plan estimates exclude subscriptions and retain the existing allowance assumptions.

## API and code

- `GET /api/convert`: latest saved snapshots; optional `senderCountry`, `sourceCurrency`, `currency` and `gbpAmount` filters. Add `days` to return saved history for that range. Read-only.
- `GET /api/convert/meta`: supported currencies and amounts.
- `POST /api/mcp`: OAuth-protected, read-only MCP server for inspecting both saved quote collections.
- `GET /api/cron/update-quotes`: queues a refresh and returns HTTP 202 with `runId` and `statusUrl`. Requires `Authorization: Bearer <CRON_SECRET>`; missing or incorrect tokens return HTTP 401.
- `GET /api/cron/runs/:runId`: returns refresh progress, saved quote counts and failures. Requires the same cron secret.
- `POST /api/cron/runs/:runId`: resumes pending jobs for an existing run, without repeating completed jobs. Requires the same cron secret.
- `GET /api/quotes/live`: fetches the same conversion and bank-transfer quotes without saving them. Uses the same filters and authorization as the cron endpoint and returns the quote results in the response.
- `app/page.js`: loads saved results on the server.
- `components/`: converter filters, tables, notes and charts.
- `lib/db/conversion-store.js`: MongoDB snapshot reads and writes.
- `lib/quotes/update-conversion.js` and `update-send.js`: select providers and save their results.
- `lib/providers/revolut/conversion/pricing.js`: Revolut conversion and paid-plan calculations.

MCP clients connect to `https://<deployed-host>/api/mcp` using Streamable HTTP and OAuth 2.1 authorization-code flow with PKCE. Authorization uses the existing FX Compare sign-in and requires user consent for the `mcp:read` scope. OAuth discovery, protected-resource metadata, and dynamic client registration are enabled for MCP clients. `get_quote_database_overview` returns raw observation counts and date ranges by market. `list_quote_snapshots` returns paginated daily UTC averages from `conversion_snapshots` and `send_snapshots`, with country, currency, amount and date filters. Daily averages are grouped by market, provider and plan; each market/day record includes the average mid-market benchmark rate, and each quote includes its average provider rate, fee, recipient amount, and observation count. Results are cached for one hour. Pagination is capped at 100 daily records per page. The tools are read-only and cannot modify the database.

The Dashboard sidebar's ChatGPT card copies the MCP endpoint URL for adding FX Compare as a custom app/connector in ChatGPT. Complete the OAuth sign-in and consent when ChatGPT connects.

`npm test` checks calculations, ingestion and the read-only public endpoint.

## Vercel deployment

Set `MONGODB_URI`, `MONGODB_DB` and `CRON_SECRET` in the deployment environment (or `.env.local` for local development). Standalone MongoDB is supported. The client sets `retryWrites: false`, and quote jobs use individually atomic, repeatable writes rather than multi-document transactions. `CRON_SECRET` protects quote updates. MCP authorization uses the Better Auth configuration above; OAuth clients discover endpoints from the OAuth metadata routes and use the registered `mcp:read` scope. No Vercel cron schedule is configured.

The refresh uses `@vercel/queue`. Deploy `vercel.json` with the private `quote-refresh-provider` queue consumer. Vercel supplies queue authentication in deployed functions. For local queue development, link the project with `vercel link`, pull credentials with `vercel env pull`, then use `npm run dev`. See [Vercel Queues setup](https://vercel.com/docs/queues/quickstart).

The trigger first stores a run and configuration snapshot, then creates jobs with deterministic IDs before publishing chunks of up to 100 queue messages concurrently. Retryable message-level publish failures get up to two short-backoff retries; other publish errors surface so the run can be resumed. If job creation is interrupted, resuming the run fills in missing jobs without resetting existing ones. There is one queue and one worker route; no dispatcher or continuation messages. Each queue message covers one sender country, one provider and one currency pair, including all configured amounts for both Send and Convert where supported. Each message processes one request at a time using a shared provider slot; Vercel allows up to 50 queue messages in flight to keep provider slots utilized. Workers reuse configuration and concurrency slots across requests, and mark a run as running on its first successfully claimed job. Requests retain their 25-second timeout; workers have a 300-second limit and stop starting requests after 180 seconds. Unfinished country/provider/pair jobs retry, skipping completed requests. The trigger retains its 300-second limit, but does not wait for provider requests.

Concurrency is limited across all worker instances using MongoDB leases: Wise and Revolut allow 10 concurrent requests each, and Remitly allows 5. Per-provider limits are configured in the `PROVIDER_CONCURRENCY` map in `lib/db/quote-job-store.js`; keep the same limits across deployments sharing a database. Provider slots are renewed every 30 seconds while a message is processing. Job and provider-slot leases expire after 180 seconds, allowing recovery after a worker is killed.

Timeouts, network failures, HTTP 408/429 and HTTP 5xx responses retry with 10/20/40-second delays, up to four provider attempts. Other provider failures are recorded immediately. Provider results are saved on the job before snapshot storage; storage retries reuse the same saved result. Every provider request has its own `quote_jobs` document, status, attempts, timestamps and error details. Snapshots use a fixed ID derived from the job ID. Each run atomically records completed job IDs alongside its counter changes, so replaying an interrupted completion cannot count a job twice. The job becomes terminal only after snapshot storage and run updates succeed. These writes can become visible separately during recovery; they do not require a transaction. A failed or retrying provider never prevents another provider from saving its results. Duplicate delivery cannot duplicate snapshots or counts. All-time totals combine the legacy snapshot counter with the new per-run counts; snapshots counted on a run are excluded from legacy counter initialization. Provider timings in run summaries describe final outcomes, including queue gaps between requests; individual attempt counts and last retry errors are retained in `quote_jobs`.

The admin run page refreshes every ten seconds while visible, including when it is waiting for a new run. It shows separate active (queued, running, retrying) and recently completed (succeeded, failed) job lists, with provider/run filters and pagination through the full job history. `progress.completed` includes successful and failed terminal provider jobs; `progress.failed` is the failed subset, and `progress.pending` includes queued, running and retrying jobs. Snapshot counts advance immediately when each provider job finishes. Comparison pages assemble read-only market views from independently saved provider snapshots; they never wait for all providers to complete. Legacy combined snapshots remain readable. Historical comparisons group provider results from the same run, while quote rows retain their own fetch timestamps. At most 200 failure details are included in run summaries, with the full count in `totals.failures` and individual results retained in `quote_jobs`.

Worker infrastructure and storage errors retry until message retention expires (24 hours by default). Publishing attempts every batch before reporting any failures; failed publication is recovered using the resume endpoint. If publishing fails, the trigger returns HTTP 503 with the saved `runId` when available. Use the run's resume endpoint after correcting the problem; the same endpoint recovers pending jobs after retention expiry. Repeatedly calling the start endpoint creates separate refresh runs. Completed runs are immutable; resume does not re-fetch their failed providers.

Trigger a database update or fetch quotes without saving with the secret set in your shell environment:

```sh
curl --header "Authorization: Bearer $CRON_SECRET" https://your-app.example/api/cron/update-quotes
curl --header "Authorization: Bearer $CRON_SECRET" https://your-app.example/api/quotes/live
```

Poll or resume using the ID returned by the trigger:

```sh
curl --header "Authorization: Bearer $CRON_SECRET" "https://your-app.example/api/cron/runs/$RUN_ID"
curl --request POST --header "Authorization: Bearer $CRON_SECRET" "https://your-app.example/api/cron/runs/$RUN_ID"
```

Chart ranges include Last 24 hours and Last 7 days with UTC hourly points (multiple quotes within an hour are averaged per provider). The 30/60/90/180-day ranges show daily arithmetic mean markup per provider. Missing intervals remain gaps; table quotes remain individual snapshots.

## Navigation

The site navigation links to `/dashboard` (market overview), `/convert` (saved conversion charts and tables) and `/send` (saved bank-transfer comparisons). `/` redirects to `/dashboard`, preserving filter query parameters.

## Send comparisons

`/send` reuses the Convert filters, Graph/Table views, quote-date selection and hourly/daily chart aggregation. It reads only `send_snapshots` in MongoDB. `/api/send` and `/api/send/meta` provide read-only saved results and metadata. Add `days` to `/api/send` to return saved history for that range. No live provider requests are made when either page loads.

The bearer-protected `/api/cron/update-quotes` queues updates for both Convert and Send. Its HTTP 202 response confirms acceptance, not completion; inspect `statusUrl` for results and explicit provider errors. There is no automatic Vercel schedule.

Send uses Wise `gateway/v1/price` with `BALANCE` funding and `BANK_TRANSFER` payout. Revolut uses `api/remittance/routes`, selecting `BANK` and the API's plan fees. Remitly uses the public `graphql-public` endpoint's `MarketingCalculatorEstimate` operation for its bank-deposit estimate; it is available only in Send. Source amounts use major source-currency units. Revolut received amounts deduct the API total fee from the source-currency budget before applying the quoted rate. No conversion-plan fee estimates are reused for transfers.

Recipient countries are explicit in `lib/config/send-countries.js`: EUR→ES, AED→AE, AUD→AU, CAD→CA, USD→US, PLN→PL, RON→RO, CHF→CH, ZAR→ZA, INR→IN, PHP→PH, BDT→BD, PKR→PK, JPY→JP. The country is shown on Send. Unsupported currency/country mappings return an error instead of using an unrelated route. Intermediary-bank fees are not included in the comparison.

## Sending country

Both pages have a Profile country selector: United Kingdom and Ireland. A separate Source currency selector allows a currency pair independent of the profile country; Target currency choices are limited to configured pairs. The same configured numeric amount ladder applies in the selected source currency. Navigation preserves the selected country; filters, fee comparisons and CSV files use the selected source currency.

Requests and snapshots carry `senderCountry` and `sourceCurrency`. Wise receives `profileCountry`; Revolut receives `country` for conversion and `senderCountry` for remittance. History and latest queries filter by profile country and source currency. Existing snapshots without a country remain UK-only. Revolut paid-plan estimates are provided for GBP and EUR source currencies; other currencies use provider-returned plans only. GBP/EUR Plus estimates apply the 0.5% allowance and weekend assumptions; subscriptions are excluded. API-returned plans take precedence. Send continues using remittance API fees.

The protected update endpoint refreshes United Kingdom and Ireland profiles only. Add `?senderCountry=IE` or `?senderCountry=GB` to update one country. Spain updates are disabled, including explicit `?senderCountry=ES` requests. Spain is not a supported profile in the dropdown or read-only endpoints. No live quote fetching occurs when viewing the pages.

Quote `sourceAmount`, `feeGbp` and related amount fields use the snapshot's `sourceCurrency`; always use that field to interpret amounts. Older saved snapshots with `costGbp` are returned as `sourceAmount`. Existing `gbpAmount` query parameters remain supported; ingestion also accepts `amount`.

## Code organization

- `app/`: Next.js routes, page entry points and layouts.
- `components/layout/`: navigation and page headings.
- `components/quotes/`: quote pages, filters, tables and notes.
- `components/charts/`: markup chart presentation.
- `components/ui/`: reusable UI primitives.
- `lib/api/`: shared API handlers and metadata responses.
- `lib/config/`: supported currencies, amounts and countries.
- `lib/db/`: MongoDB access, snapshot stores and write queue.
- `lib/providers/`: Wise, Revolut and Remitly fetching and Revolut plan calculations.
- `lib/quotes/`: filters, fee comparisons, snapshots and update summaries.
- `lib/charts/`: history aggregation and CSV exports.
- `lib/utils/`: formatting and CSS class helpers.
- `test/`: automated tests.

### Finding provider code

Provider code is grouped by mode, with the same three files in each folder:

```text
lib/providers/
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

The provider files return quotes; they do not manage queues or write to MongoDB. `lib/quotes/update-conversion.js` and `update-send.js` select providers, apply exclusions and optionally save results. `quote-request.js` in the same folder parses incoming request filters.

For background execution, follow `app/api/cron/update-quotes/route.js` → `lib/quotes/quote-queue.js` → `quote-worker.js`. `lib/db/quote-job-store.js` records job progress and saves results. Provider update analytics, including previous runs and queue job status, are in `app/admin/cron-runs/page.js` and `components/admin/cron-runs-analytics.js`.

### Quote exclusions

Optional Global Config key `FX_QUOTE_EXCLUSIONS` excludes exact provider requests before fetching. Each entry must specify all four fields:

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

When the key is absent, exclusions default to `[]` (all requests enabled). There are no built-in exclusions. The rule above is an example; only explicitly configured rules are applied. Providers are `Wise`, `Revolut` and `Remitly`; Remitly rules apply to Send only. Other provider rules apply wherever that provider is available. Rules apply to all sender countries. Other amounts and pairs continue running. Excluded requests produce no provider errors or timing entries. Cron jobs excluded for every applicable provider are not scheduled.
