# getCylinder Intelligence

The admin workspace is available at `/admins/analyze`. It provides a date- and branch-filtered executive overview, Business Copilot, insight history, forecasting, anomaly detection, and report generation. Customer support continues at `/users/assistant`. The admin knowledge publisher remains at `/admins/knowledge`.

## Local setup

Use Node.js 22.13 or newer and MongoDB 8. Run commands from the repository root. Create each application's `.env` from its example. Set a server-only `GEMINI_API_KEY`, a database URI, the JWT secret, and the existing Maps and Razorpay settings for workflows that need those providers.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend run ai:ingest
npm.cmd --prefix backend run bi:ingest
```

Run the backend and frontend in separate terminals.

```powershell
npm.cmd --prefix backend run dev
npm.cmd --prefix frontend run dev
```

Use `http://localhost:5173/admins/login` and the [admin provisioning procedure](../README.md#admin-setup-and-upgrade). The optional `bi:update-knowledge` command explicitly applies revised checked-in admin content. The existing `ai:reindex` command reindexes active versions for both audiences after a model, dimension or chunking change.

## Architecture and data

The [query service](../backend/services/intelligence/queries.js) runs fixed MongoDB pipelines for bookings, payments, delivery and customers. The [metrics service](../backend/services/intelligence/metrics.js) converts aggregate results into named metrics with units, timestamps, date windows, filters, samples, coverage and limitations. The executive overview, Copilot, insight engine and reports read the same metrics. The earlier operational dashboard and legacy aggregate routes retain their response shapes and use the shared per-order currency conversion.

Queries match indexed dates and authorized branch filters before aggregation. Booking cohorts use creation dates, payment flow uses signed capture time with explicit legacy fallback, completion uses event time with optional legacy paid time, and rating metrics use submission time. Open-work metrics describe the current state of the selected booking cohort. The drill-down still follows existing authenticated order and branch screens. The API returns bounded branch and captain tables. It marks sparse measurements and does not rank captain durations with fewer than five timestamps.

### Metric inventory

All currency calculations use integer paise after rounding each recorded amount. A percentage-point change applies to rates. Relative comparisons with zero, absent, or non-equivalent baselines return unavailable.

| Family | Metrics and definitions |
| --- | --- |
| Collections | Paid revenue and paid order count use the paid state. Verified captures require a recorded capture timestamp and payment reference. Average paid value divides valid paise by paid amounts available. Outstanding counts and amounts reflect verified handovers with unpaid status in the booking cohort. |
| Payment outcomes | The outcome rate uses verified paid orders divided by distinct orders with an observed signed failure or verified capture in the period. The failure count uses retained signed failure events and can overlap later success. Per-attempt success and refund totals need additional records. |
| Bookings | Orders booked, confirmed, active, delivered and cancelled. The fulfillment and cancellation rates use the full booking cohort. Confirmation uses a recorded milestone or compatible explicit stage. Branch and status breakdowns and recorded cancellation reasons use this cohort. |
| Delivery | Completed orders use completion dates, with a recorded paid timestamp available as a legacy proxy. Booking-to-assignment uses assignment dates. Assignment-to-delivery and total fulfillment durations exclude missing or reversed timestamps. Median, P90 and P95 are approximate and require respectively 5, 30 and 50 samples. Historical ETA accuracy is unavailable because route estimates expire. |
| Customers | Current accounts use today's persisted records. New accounts use account creation. Active customers have a booking in the selected period. Returning customers have an earlier authorized booking. Returning rate divides returning by active customers. Prior cohort repeat booking rate divides prior-period bookers who booked again by prior-period bookers. Average bookings per customer divides by distinct recorded customer IDs. |
| Satisfaction | Mean valid submitted rating and response count. Written feedback stays outside analytics and reports. |
| Workload and demand | Unassigned and aging pending bookings, current open captain assignments, recorded completions, branch throughput, and one booked cylinder per recorded order. Demand includes bookings later cancelled, independently of delivered volume. |

The default business time zone is Asia/Kolkata. Presets include today, yesterday, the last seven or thirty complete days, calendar week/month to date, and earlier calendar weeks/months. Custom dates accept at most 366 calendar days. An explicit comparison requires an earlier equal-length window. For a partial current day, the server clips the earlier period to the same elapsed portion when equivalent. Month-to-date comparisons become non-comparable when the earlier month cannot cover the equivalent dates. The API includes exclusive timestamp cutoffs as well as calendar dates.

## Retrieval and Copilot

The [admin catalog](../backend/knowledge/admin-catalog.json) contains 14 curated internal documents. The initial publisher creates 14 active chunks in an empty catalog. The fixture CLI generated 14 embeddings on first ingestion and zero on repeat ingestion or reindexing the unchanged catalog. It shares the Phase 4 document versioning, chunking, source validation, embedding, index and publication workflow. The customer search verifies active customer versions. Business search verifies active admin versions. Both restrict their MongoDB text and local/Atlas vector queries by audience before Gemini sees content. Draft, archived, obsolete and poisoned documents fail the eligibility checks.

Retrieval combines independent weighted text and cosine rankings with Reciprocal Rank Fusion and deduplication. The admin adapter reduces the returned window when semantic evidence is concentrated and retains up to the configured default when only keyword evidence is available. The Phase 4 customer ranking behavior is preserved. See the results section for top-two and top-five comparisons. No model reranker is required for the current small catalog.

Copilot sends a small prompt, aggregate metric values and selected authorized excerpts to the shared Gemini REST adapter. It accepts bounded function calls and strict tool schemas. Known live intents require matching evidence. It validates a structured plan against evidence retrieved that turn, verifies any model-proposed numeric claim exactly against its referenced metric in server units, rechecks knowledge publication, and builds all numbers, links, charts and factual wording on the server. Gemini can select evidence and explanatory emphasis. Invalid numeric claims and citations trigger a deterministic evidence fallback when business data is available. Follow-ups use recent redacted questions and fresh calculations. Administrative mutations, arbitrary database filters, credentials, private records and model-generated URLs are outside the tool interface. [Gemini function calling](https://ai.google.dev/gemini-api/docs/function-calling) · [Gemini models](https://ai.google.dev/gemini-api/docs/models)

| Tool | Evidence |
| --- | --- |
| `getBusinessOverview` | Core revenue, order, fulfillment and queue measures. |
| `getRevenueAnalytics` | Paid revenue, captured order count, average paid value and trends. |
| `getOrderAnalytics` | Bookings, status counts, fulfillment and trend. |
| `getBranchPerformance` | Selected authorized branches and their aggregate performance. |
| `getCaptainPerformance` | Anonymous workload, completed assignments and duration with sample controls. |
| `getCancellationAnalytics` | Rates, comparative cohorts and recorded reason counts. |
| `getDeliveryPerformance` | Assignment, fulfillment, percentiles and ETA coverage. |
| `getCustomerAnalytics` | Acquisition, customer activity, repeat bookings and cohort retention. |
| `getPaymentAnalytics` | Verified captures, outstanding amounts, failures and outcome rate. |
| `getRatingAnalytics` | Average submitted rating and response count. |
| `compareBusinessPeriods` | Like-for-like metric comparisons and earlier dates. |
| `getDemandHistory` | Covered and unknown booked-demand observations. |
| `forecastDemand` | Computed 7-, 14- or 30-day forecast, validation and supported intervals. |
| `detectBusinessAnomalies` | Observed deviations against recorded earlier baselines. |
| `searchBusinessKnowledge` | Bounded published internal excerpts. |
| `getMetricDefinition` | Versioned calculation definitions and known coverage limits. |

## Demand forecasts and anomaly detection

The forecast considers the last 210 calendar days up to the selected complete-day cutoff. Days between observations are treated as covered unless an operator supplies a verified coverage start. Without an explicit coverage start, leading and trailing gaps stay unknown. The model trains on the contiguous covered suffix and requires at least 28, 42 or 90 days for the 7-, 14- and 30-day horizons. Today is excluded. A historical cutoff produces a forecast anchored to that cutoff.

Candidate methods are persistence, weekly seasonal persistence, a seven-day moving average, fixed-parameter simple exponential smoothing and damped Holt trend. Model selection minimizes rolling-origin MAE, breaking ties with RMSE. The first 58% of the ordered series provides selection origins. The next segment up to 81% calibrates uncertainty. Final chronological observations provide reported MAE, RMSE, WAPE and MASE. Each origin fits only preceding observations. WAPE and MASE become unavailable with invalid scaling denominators. Point predictions are nonnegative. Empirical 80% residual bands need at least 20 calibration errors at a forecast lead, and held-out coverage is reported only when measurable. The bands are empirical and depend on future demand resembling calibration conditions. [Rolling-origin evaluation](https://otexts.robjhyndman.com/fpp3/tscv.html)

Anomalies cover complete-day order volume, paid revenue and cancellation rate. The baseline uses at least six comparable earlier weekdays when possible, or 14 to 21 earlier daily observations. The detector uses the median and scaled median absolute deviation with a minimum absolute shift to handle constant series. Cancellation-rate flags require at least ten recorded bookings for the day. Each flag carries observed and expected values, its method, sample and dates. A flag indicates a deviation to investigate.

## Insights, recommendations and reports

The deterministic insight engine reviews revenue, cancellations, fulfillment time, aging unassigned bookings, payment failure events, booking demand, ratings and cross-branch differences. Configurable sample and significance thresholds gate the findings. Gemini can prioritize observed findings and choose a report emphasis. The server supplies separately identified advisory recommendations, their evidence, assumptions, qualitative benefits and allowed links. No recommendation changes operational data.

Reports cover daily, weekly, monthly, branch, delivery, cancellations, forecasting and custom ranges. The preview and exports read the immutable saved metrics. Selected types include the forecast. The stored result retains its time, coverage, filters, aggregate evidence and commentary source. A provider failure produces a labeled deterministic summary. PDFKit creates PDFs on the server using application-authored text and vector charts. CSV includes underlying metrics and applicable forecast intervals. Export sanitization neutralizes formula-like cells and excludes customer or captain identity details. [PDFKit documentation](https://pdfkit.org/docs/getting_started.html)

## Security, indexes and API

- `IntelligenceConversation` stores admin conversations separately from customer support. Owner and current branch scope must match on read, rename, stop, retry, feedback and deletion. Conversations use the Phase 4 UUID, single-flight lease and 90-day idle retention. The provider sees at most four shortened redacted prior questions.
- Existing admin accounts retain all-branch Intelligence access. An operator can explicitly set `intelligenceBranches` on an admin record to an array of permitted branch ObjectIds. An empty array grants no branch. This optional setting scopes Intelligence and legacy analytics endpoints. Existing operational permissions remain managed by the existing admin role. A revised scope invalidates old snapshots and chat access. New sessions load the latest operator grants from MongoDB.
- `IntelligenceArtifact` stores owner, scope, request UUID, filters, state, lease and evidence snapshots. Synchronous generation uses bounded leases, safe replays, scoped downloads/deletions, and a 180-day TTL. Unfinished runs can retry. Report generation has an hourly account quota.
- Added order indexes for branch, capture date, completion date, assignment date, rating date and payment events. The existing booking and customer-order indexes support cohorts. Knowledge uses the shared text and Atlas index configurations. Artifact indexes cover ownership, scope, duplication and chronological history.
- Aggregations have query deadlines. The metrics process caches aggregate snapshots for up to 25 seconds with validated date and authorization keys. Refresh bypasses the cache and responses show calculation time. AI, analytics, cache, forecast and reporting telemetry logs no conversation text. Active/expired leases and quotas work on standalone MongoDB.
- Google credentials, payment credentials, password hashes, raw OTPs, tokens, locations, addresses and customer chat history stay outside business evidence. Explicit authored sources and a plain React text renderer protect retrieved content and generated output.

The base path is `/admins/intelligence`. Requests require an authenticated admin.

| Method | Path under base | Contract |
| --- | --- | --- |
| GET | `/options` | Authorized branches, report types, presets and metric definitions. |
| GET | `/overview` | `preset`, `from`, `through`, `compareFrom`, `compareThrough`, `branch`, optional `refresh=1`. |
| GET | `/forecast` | Period/branch filters and `horizon=7\|14\|30`. |
| GET | `/anomalies` | Period/branch filters and optional metric `bookings`, `revenue`, or `cancellation`. |
| GET | `/observability` | Aggregate latency, outcome, cache, activity, token and scoped feedback counts. |
| GET / POST | `/insights`, `/reports` | Paginated history or generate using a UUIDv4 `requestId`, `selection`, optional report `type` and `horizon`. |
| GET / DELETE | `/insights/:id`, `/reports/:id` | Scoped run read or delete. |
| GET | `/reports/:id/download/:format` | Authorized PDF or CSV from the retained report. |
| GET / POST | `/conversations` | List or create an admin conversation. |
| GET / PATCH / DELETE | `/conversations/:id` | Read, rename or delete. |
| POST | `/conversations/:id/messages` | `input`, UUIDv4 `requestId`, optional validated `selection`. |
| POST | `/conversations/:id/messages/:turn/stop`, `/retry` | Stop a pending response or retry a stopped or failed response. |
| PATCH | `/conversations/:id/messages/:turn/feedback` | Record `up` or `down`. |

### Settings

| Variable | Default |
| --- | --- |
| `GEMINI_BUSINESS_MODEL` | `gemini-3.5-flash-lite`. The legacy `GEMINI_MODEL` is accepted as fallback. |
| `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL`, `AI_EMBEDDING_DIMENSIONS` | Shared secret, `gemini-embedding-001`, and 768 dimensions. |
| `AI_VECTOR_BACKEND`, `AI_ATLAS_VECTOR_INDEX` | `local` with the shared optional Atlas index `assistant_vector`. |
| `BI_TIME_ZONE` | `Asia/Kolkata`. |
| `BI_COVERAGE_FROM` | Empty. Set a verified complete-coverage start date only when independently known. |
| `BI_AGING_HOURS`, `BI_INSIGHT_MIN_SAMPLE`, `BI_INSIGHT_CHANGE_PERCENT` | 24 hours, 10 records, 20% change for applicable observations. |
| `BI_ANOMALY_THRESHOLD` | 3.5 robust deviation units. |

## Verification

```powershell
$env:TEST_MONGO_URI = 'mongodb://127.0.0.1:27017'
npm.cmd --prefix backend test
npm.cmd --prefix backend run ai:evaluate
npm.cmd --prefix backend run bi:evaluate
npm.cmd --prefix backend run bi:evaluate -- --retrieval-only
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run test:browser
npm.cmd --prefix backend audit
npm.cmd --prefix frontend audit
```

The [70 admin cases](../backend/knowledge/admin-evaluation.json) label tool selection, exact expected numbers, policy sources, comparisons, inadequate records, restricted questions, access boundaries and bad Gemini outputs. Forecast fixtures include stable, rising, weekly, sparse, missing, outlier and sudden-change series. All fixture records and provider responses stay isolated from production workflows. For the separate live suite, set a staging-only `AI_EVAL_MONGO_URI` and `GEMINI_API_KEY` and run `npm.cmd --prefix backend run bi:evaluate -- --live --sample`. With Atlas choose `AI_VECTOR_BACKEND=atlas` and grant rights to create and verify a temporary vector index in the scratch database.

### Measured results

| Dataset | Cases | Labeled retrieval | Recall@5 | Precision@5 | MRR | Precision@2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Customer assistant | 54 | 35 | 1.0000 | 0.2114 | 0.9857 | 0.5286 |
| Admin Intelligence | 70 | 14 | 1.0000 | 0.2000 | 1.0000 | 0.5000 |

The admin dynamic result window had mean precision of 0.5357 when scored over documents actually returned. Keyword-only admin Recall@5 was 0.9286 and MRR was 0.8929. The controlled semantic adapter had Recall@5 of 1.0000 and MRR of 1.0000. Fixed-depth precision divides by the full K even when one document is labeled relevant or fewer than K are returned. Truncating the recorded rankings to two kept fixture recall at 1.0000 in both datasets. The dataset is small and the embeddings are controlled, so this does not justify changing customer production defaults. The admin response window uses bounded dynamic selection and field evaluation remains pending.

The admin fixture run passed exact numeric checks, tool selection, citations, access-related abstention and rejection of invented numeric values and IDs. It had no labeled misses or failed cases. A local run measured 4 ms median and 30 ms p95 with provider fixtures. These are fixture measurements.

| Chronological forecast fixture | Selected model | Held-out MAE | RMSE | WAPE | Observed interval coverage |
| --- | --- | ---: | ---: | ---: | ---: |
| Stable demand | Persistence | 0.000 | 0.000 | 0.00% | 100.0% |
| Rising demand | Damped Holt | 0.149 | 0.186 | 0.43% | 95.1% |
| Weekly seasonality | Seasonal persistence | 0.000 | 0.000 | 0.00% | 100.0% |
| Weekly zero-demand days | Seasonal persistence | 0.000 | 0.000 | 0.00% | 100.0% |
| Held-out outlier | Persistence | 2.946 | 12.730 | 27.49% | 94.6% |
| Held-out abrupt change | Persistence | 1.375 | 3.889 | 9.24% | 87.5% |
| Trailing unknowns or short records | Insufficient history | ? | ? | ? | ? |

Each successful row summarizes 224 rolling lead-level observations on the held-out chronological slice. MASE is unavailable if any evaluated training scale is zero. The labeled seasonal anomaly fixture detected its injected deviation and produced no false positives in that series. These fixtures measure mechanics and behavior under known scenarios. Demand planning still needs representative, live business history for an operational accuracy claim.

All 29 backend tests passed across five phases, including MongoDB compatibility, role and branch scope, private conversation ownership, verified payment figures, rate limits, cache isolation, persistence and report downloads. Chrome exercises the customer, captain and admin journeys with both themes and mobile widths down to 360 px. It downloads both PDF and CSV reports. The frontend lint and production build pass, and both dependency audits report zero known vulnerabilities. [Screenshot index](screenshots/phase5/README.md)

### Limitations and Phase 6 handoff

- Real Gemini generation and embeddings, hosted Atlas searches, live Google Maps and Razorpay test-mode checkout/webhook recovery still require appropriate staging credentials. Fixture performance estimates describe only the isolated tests.
- Short cohorts and unknown prior records constrain duration percentiles, retention, forecast intervals, and comparisons. Payment attempt success, refunds, ETA accuracy, operating costs and stock are limited by the current schema. Use forecasts for delivery demand planning.
- The chat uses validated complete responses. The short public/customer cache, isolated business cache and read-only tools require no extra services. A multi-instance production deployment needs ingress rate controls and the existing shared Socket.IO recommendation.
- For Phase 6, start with staging provider verification and production-shaped query profiling. A verified data coverage ledger, immutable estimate history, full payment attempt records and inventory data would support deeper operational measurements if those become product requirements.

### Files and screenshots

Implementation lives in [intelligence services](../backend/services/intelligence), [intelligence routes](../backend/routes/intelligence.routes.js), [artifact schema](../backend/models/intelligence.model.js), [shared retrieval and conversation services](../backend/services/assistant), [business fixtures and tests](../backend/test-support/intelligence-fixture.cjs), [intelligence.test.js](../backend/test/intelligence.test.js), [evaluation CLI](../backend/scripts/intelligence-evaluate.js) and [admin workspace](../frontend/src/features/intelligence). Backend wiring, indexes, environment settings and the PDFKit dependency are in [app.js](../backend/app.js), [server.js](../backend/server.js), [order.model.js](../backend/models/order.model.js), [assistant.models.js](../backend/models/assistant.models.js), [admin.model.js](../backend/models/admin.model.js), [package.json](../backend/package.json), and [.env.example](../backend/.env.example). The shared UI changes are in [Assistant.jsx](../frontend/src/features/assistant/Assistant.jsx), [AdminAnalyze.jsx](../frontend/src/components/AdminAnalyze.jsx), [AdminHome.jsx](../frontend/src/pages/AdminHome.jsx), and [PortalLayout.jsx](../frontend/src/layouts/PortalLayout.jsx). Chrome flows and captures are defined in [portal-smoke.cjs](../frontend/tests/portal-smoke.cjs). Shared admin entry points are in [admin.routes.js](../backend/routes/admin.routes.js), [admin.controller.js](../backend/controllers/admin.controller.js), [analytics.service.js](../backend/services/analytics.service.js), and [operational-metrics.service.js](../backend/services/operational-metrics.service.js). Dependency changes are recorded in [package-lock.json](../backend/package-lock.json).
