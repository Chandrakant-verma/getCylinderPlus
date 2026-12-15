# Phase 6 acceptance report

Phase 6 adds optional branch inventory, captured-payment receipts, persistent customer support, read-only inventory intelligence, and repeatable reliability and performance checks. MongoDB standalone remains supported. The existing customer, captain, and admin portal workflows, Google Maps, Razorpay, Socket.IO, and Gemini integrations remain in use. See the [screenshot gallery](screenshots/phase6/README.md).

## Inventory schema and consistency

`BranchInventory` is keyed by branch ID. It stores physical and reserved sellable cylinder counts, threshold, optional capacity, reconciliation time, initialization and enforcement flags, low-stock state, timestamps, and a version. Available equals physical minus reserved. Counts are integral and nonnegative, reservations cannot exceed physical stock, and configured capacity constrains physical stock. The current catalog offers a single cylinder product. Damage can be recorded as a reasoned correction to sellable stock. Separate categories would require operational data and product rules.

A version-checked single-document write updates balances, the booking decision marker where applicable, and the pending movement together. The ledger materializer writes the movement under a stable ID, publishes any low-stock inbox entries, and then removes the pending copy. An interrupted publish can repeat safely. Admin ledger requests read the pending balances first and merge them with persisted movements by ID. The descending `(at, _id)` cursor handles tied timestamps. Notification and Copilot links resolve their authorized branch even when it falls outside the current inventory list page. [MongoDB single-document atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/)

| Movement | Effect |
| --- | --- |
| Opening stock | Sets the first physical count and records reconciliation time. |
| Receipt | Adds physically received sellable units. |
| Reservation | Holds one available unit for a managed booking. |
| Release | Removes a hold on cancellation before departure, or compensates an abandoned reservation during recovery. |
| Dispatch | Deducts one physical unit and releases the matching hold at recorded departure. |
| Return | Restores a physically returned unit after a dispatched order was cancelled. |
| Correction | Adds or removes sellable stock with a required reason. |
| Reconciliation | Sets physical stock to a counted quantity and updates the reconciliation time. |
| Settings, enable, disable | Audit stock controls without changing balances. |

Each movement records its stable ID, branch, type, quantity, before and after balances, role, actor when applicable, reason for manual changes, order reference when applicable, and server timestamp. Manual controls require a UUID and validated inputs. A physical return is deduplicated by order. The ledger has read and append paths. It has no ordinary edit or delete endpoint.

### Booking and recovery

1. Booking inserts an internal `preparing` order under the existing active-booking uniqueness constraint and a user-scoped request key. Customer, captain and admin views hide incomplete drafts.
2. The branch atomically records a reserve, deny or bypass decision. A managed order becomes confirmed only after its durable reservation. A denied order remains internal and expires after recovery. Unmanaged orders follow the existing dispatch rules without historical stock entries.
3. A departure or pre-departure cancellation atomically records pending inventory work alongside its order transition. Stock settlement uses a deterministic movement key and clears the pending flag after success. Handover guards against unsettled managed dispatch. Paid and delivered transitions leave stock quantities alone. Post-departure cancellation requires a physical return or reconciliation to restore units.
4. Recovery checks incomplete orders and stock decisions and retries settlement. Customer request replays reuse the recorded order outcome. An interrupted process can leave stock temporarily reserved or a confirmed order temporarily awaiting settlement. The persisted markers carry recovery across a process or database restart.
5. A branch starts unmanaged. An admin records opening stock, completes unmanaged active orders, and explicitly enables enforcement. Turning enforcement off requires outstanding holds and booking decisions to be cleared. The low-stock alert fires once on transition to at-or-below threshold and can fire again after available stock recovers.

Stock writes for one branch queue inside an API process to avoid repeatedly competing on the same document. The version check and write remain authoritative across workers and processes. A branch queue can hold 128 outstanding writes. Embedded movement and decision queues have bounded sizes, and the API can return a retryable 503 if those bounds or database deadlines are reached. Retry a booking or manual movement with its original request key.

## Receipts and support

The receipt API checks owner access or existing administrator branch scope. It uses verified captured INR amount, currency, time, safe payment reference, and an allowlisted method. A paid historical order can qualify with a persisted verification event and capture references. Its amount comes from stored order pricing. Documents use a stable `GC-<order ID>` reference and include quantity, verification status, and available authorized customer and branch details. The PDF identifies itself as a payment receipt. Tax and statutory registration information require verified supplier records. Customer order history and authorized admin order details link to the receipt.

Support tickets store category, subject, description, optional authorized order, branch, status, priority, and a bounded 40-entry thread. Customers see their own tickets. Admin replies follow assigned branch scope, and the customer can close resolved tickets. The embedded outbox delivers deduplicated inbox entries under the same role and branch rules. Text is length-limited and rendered as plain text. The customer assistant opens an editable form for relevant unresolved or unavailable answers. Ticket creation requires customer submission. Emergency guidance stays on the verified LPG safety path.

## Inventory Intelligence

| Read-only tool | Evidence |
| --- | --- |
| `getInventoryOverview` | Authorized, initialized branch totals, including physical, reserved and available stock and coverage. |
| `getBranchInventory` | Current physical, reserved and available stock for the selected branch. |
| `getInventoryMovements` | Up to 30 recent scoped movements by type, quantity and date. |
| `getStockCoverage` | Available stock relative to the forecast demand rate. |
| `getDemandSupplyComparison` | The 7-, 14- or 30-day forecast, adjusted demand and potential stock gap when reconciled coverage is complete. |

Planning requires initialized, enforced branch coverage and a forecast starting today. Available quantities already exclude active holds. Today's recorded bookings reduce the remainder of today's forecast so existing holds are not charged again. The tools use typed inputs and server-calculated evidence. Current balances read from MongoDB, and movement evidence omits operational notes, staff identifiers and order references. Supplier arrivals, lead times and safety-stock targets are unavailable. The estimates support demand planning without a purchasing recommendation.

## Retrieval and Gemini reliability

Earlier Phase 4 and Phase 5 fixtures typically labeled one document per query. With fixed precision@5, locating exactly one labeled item yields 20%. Complete labels remain difficult for multi-document questions. The paired benchmark compares the same published candidate lists and labels. It uses four development cases and 26 held-out cases across both audiences, with graded weights, distractors, realistic paraphrases, multi-source labels and five unanswerable held-out questions. Precision uses a fixed denominator of five, while nDCG weights expected evidence. The old RRF ranking is kept as a paired baseline.

The context filter retains the first two matches. It trims weak tail passages only when there is a strong semantic leader, agrees with RRF, and the query lacks coordinating or temporal terms that indicate multiple concepts. It leaves ranking, lexical and semantic candidates, and published-authority checks intact. Development checks exposed a missed handover lifecycle reference until temporal queries retained their full context. The standalone fixture benchmark is a regression check over deliberately seeded vectors, so its ranking quality does not estimate Atlas or live Gemini retrieval.

| Held-out fixture | Labeled / total | Recall@5 | Precision@5 | MRR | nDCG@5 | Mean context characters | Retrieval p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Customer | 11 / 13 | 100% to 100% | 29.09% to 29.09% | .955 to .955 | .896 to .896 | 1,291 to 1,115 | 19 ms |
| Admin | 10 / 13 | 80% to 80% | 22% to 22% | 1.000 to 1.000 | .929 to .929 | 901 to 901 | 17 ms |

The customer context dropped by 13.6% on this sample. Admin holdout recall missed some evidence on four multi-source queries about captured revenue, branch delays, returns, and demand planning. Four selected fixture answer checks passed expected abstention or emergency status and citation checks. They counted 53 fixture tokens for the customer checks and zero for the deterministic admin checks. These are fixture counts. Live answer quality, actual token consumption and Atlas latency remain pending. The preceding full customer and admin evaluation suites cover additional answer, citation, tool and authorization cases.

Gemini uses one bounded retry for explicit transient HTTP responses, jitter or a short accepted Retry-After, and a single request deadline across attempts. Client cancellation interrupts waits. Existing conversation ownership, bounded token and tool budgets, durable quotas and single-flight handling still apply. The Copilot advertises and permits a short list of tools per question. Provider failure returns availability information and safe application actions, with no provider switch.

## Forecast robustness

The benchmark uses seeded noise and 210 chronological periods per series across steady, weekly seasonal, intermittent, abrupt, trending, missing, zero-demand, and different branch patterns. It evaluates a 7-, 14- and 30-day horizon at up to 40 rolling origins. The CLI reports each of the 27 evaluations, including selected model, naive baseline on matched windows, MAE, RMSE, WAPE, and interval coverage when supported. Missing series can be marked insufficient instead of filling in unknown demand. These metrics describe synthetic series, and model selection remains deterministic.

| Series | Horizon | Origins | Selected model | MAE | RMSE | WAPE | Interval coverage | Naive MAE / RMSE |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Noisy | 30 | 40 | `movingAverage7` | 5.19 | 5.82 | 21.1% | 95.6% | 6.50 / 7.96 |
| Weekly seasonality | 14 | 40 | `seasonalNaive` | 2.70 | 3.38 | 18.2% | 90.6% | 10.19 / 13.18 |
| Intermittent | 30 | 40 | `movingAverage7` | 6.70 | 7.67 | 117.2% | 88.9% | 7.13 / 10.39 |
| Abrupt change | 30 | 40 | `movingAverage7` | 4.83 | 7.73 | 17.8% | 63.5% | 3.16 / 5.92 |
| Sustained trend | 30 | 40 | `dampedHolt` | 3.05 | 3.71 | 9.1% | 93.2% | 3.74 / 4.54 |
| Missing data | 7, 14, 30 | 0 | Insufficient history | | | | | |
| Long zero demand | 30 | 40 | `movingAverage7` | 0.00 | 0.00 | Undefined | 100.0% | 0.00 / 0.00 |
| Small branch | 30 | 40 | `movingAverage7` | 1.19 | 1.55 | 39.7% | 86.9% | 1.68 / 2.15 |
| Large branch | 30 | 40 | `seasonalNaive` | 10.28 | 12.72 | 21.3% | 89.2% | 19.59 / 24.18 |

The last-observation baseline beat the model on the abrupt-change series at all three horizons. Intermittent demand also had high proportional error.

## MongoDB performance

The isolated profiler generates configurable data sizes for orders, customers, captains, branches, notifications, movements, conversations, and knowledge chunks. The default workload uses 1,500 historical customers, 220 captains, 16 branches, 15,000 notifications, 10,000 movements, 4,500 conversations and 600 chunks, plus separate load actors. The 10,000-order run uses HTTP and Socket.IO. A second dataset increases historical orders to 100,000 for explain plans. The benchmark seeds only uniquely named scratch databases on a bare loopback MongoDB URI after explicit opt-in.

Each cell shows database time in milliseconds, documents and keys examined, and results returned. All plans had zero collection scans and blocking sorts. Zero milliseconds means the operation finished below the timer's resolution.

| Explain query | 10,000 orders, ms / docs / keys / results | 100,000 orders, ms / docs / keys / results |
| --- | ---: | ---: |
| Admin branch page | 5 / 25 / 25 / 25 | 5 / 25 / 25 / 25 |
| Customer order history | 3 / 7 / 7 / 7 | 4 / 25 / 25 / 25 |
| Indexed paid revenue input | 7 / 70 / 70 / 1 | 11 / 695 / 695 / 1 |
| Unread notification index | 4 / 536 / 536 / 536 | 7 / 536 / 536 / 536 |
| Account prefix lookup | 0 / 25 / 25 / 25 | 0 / 25 / 25 / 25 |
| Literal legacy order search | 2 / 7 / 7 / 7 | 2 / 25 / 25 / 25 |
| Global substring search miss | 54 / 10,000 / 10,000 / 0 | 583 / 100,000 / 100,000 / 0 |
| Captain branch directory | 0 / 14 / 14 / 14 | 0 / 14 / 14 / 14 |
| Knowledge keyword search | 0 / 12 / 12 / 12 | 0 / 12 / 12 / 12 |
| Conversation page | 0 / 20 / 20 / 20 | 0 / 20 / 20 / 20 |
| Ledger seek page | 0 / 20 / 20 / 20 | 0 / 20 / 20 / 20 |

The ledger uses `(branch, at, _id)`. Order recovery adds a pending partial index and an ordered draft lookup. Established indexes still support branch and customer pages, revenue windows, inbox and conversation queries. Legacy substring search can examine many candidates, especially on a global miss. It retains the existing semantics and bounded pages. The paged record APIs and audit aggregation use a 6.5-second database execution ceiling. Load checks distinguish the simple page explain from the full API request with counts and totals.

## Frontend performance and cache scope

The production entry used 323.58 kB JavaScript before Phase 6. It now uses 263.43 kB (84.86 kB gzip), down 18.6% uncompressed and 17.8% from 103.26 kB gzip. The 421.92 kB chart vendor chunk remains lazy. The public route skips the portal layout, sign-in, and Socket.IO code until needed. Inventory, support and receipt routes have independent chunks. Record search waits briefly between keystrokes and aborts replaced GET requests. Portal smoke checks include responsive widths at 360, 390, 768, 1024, and 1440 pixels. Bundle sizes come from Vite builds. The Chrome run verified route transitions. Navigation timing under network throttling remains unmeasured.

The knowledge cache remains bounded to 80 entries for 120 seconds. The key includes audience, query, eligible published chunk IDs and retrieval configuration. Publication is checked before lookup and degraded results stay uncached. Persisted vectors are reused by content hash, model and dimension. Private current orders and stock read from MongoDB. The aggregate snapshot cache is bounded to 70 entries for 25 seconds by authorization fingerprint, branch, period, comparison and time zone. It rechecks branch access before a hit, reports freshness and calculation time, deduplicates in-flight loads and drops failed entries. Cache misses and process restarts use the same database reads. A shared Socket.IO adapter and ingress-wide rate limits would be needed before deploying multiple instances, so this phase adds no shared cache dependency.

## Load and recovery verification

The profiler starts the application on a loopback port and runs bursts of 10, 25, 50 and 100 users. It covers login, managed booking, concurrent captain claim, order history, unread notifications, admin records, scoped analytics, assistant quota and single-flight, authenticated Socket.IO connections and duplicate signed capture webhooks. It reports throughput, P50/P95/P99, response histogram, 5xx or transport errors, Node CPU time and RSS. The history and aggregate requests deliberately repeat authorized credentials to exercise cache and quota behavior. The profiler drains stock movements between waves. The application and browser integration suites exercise background processing. Quota 429s, stock 409s and claim conflicts are expected application outcomes. This local benchmark covers one Windows workstation with Node 24.5.0, MongoDB 8.0.16, an Intel Core i5-1240P, 16 logical CPUs and 16 GB RAM.

| Operation at 100 concurrent requests | Requests/s | P50 / P95 / P99 ms | HTTP or connection results |
| --- | ---: | ---: | --- |
| Login (one IP) | 949 | 88 / 91 / 92 | 100 x 429 |
| Booking and reservation | 45 | 2099 / 2204 / 2221 | 60 x 201, 40 x 409 |
| Concurrent captain claim | 153 | 630 / 650 / 652 | 1 x 200, 99 x 409 |
| Order history | 149 | 638 / 662 / 663 | 100 x 200 |
| Unread notifications | 206 | 451 / 471 / 472 | 100 x 200 |
| Admin records | 107 | 883 / 916 / 922 | 100 x 200 |
| Scoped analytics | 205 | 445 / 476 / 478 | 20 x 200, 80 x 429 |
| Assistant quota and single-flight | 117 | 815 / 841 / 849 | 1 x 201, 19 x 409, 80 x 429 |
| Authenticated Socket.IO connection | 162 | 505 / 555 / 562 | 100 x 200 |
| Signed capture webhook replay | 180 | 536 / 543 / 550 | 100 x 204 |

| Same-branch booking concurrency | P95 before branch queue | P95 after branch queue | 503 responses before / after |
| ---: | ---: | ---: | ---: |
| 10 | 985 ms | 354 ms | 0 / 0 |
| 25 | 2,637 ms | 571 ms | 0 / 0 |
| 50 | 4,353 ms | 1,075 ms | 8 / 0 |
| 100 | 10,636 ms | 2,204 ms | 54 / 0 |

The first run shared the workstation with other verification processes, so the timing difference includes environmental variance. Stock and assignment invariants held in both runs. The final run had zero unexpected server or transport errors. The 100-request booking burst used 2,141 ms of process CPU time, including the in-process client. Node RSS reached about 308 MiB. Higher-concurrency login waves encountered the existing IP quota.

Recovery tests exercise application restart, database interruption, incomplete reservation and departure writes, notification retries, Gemini timeouts and cancellation, duplicate captures, and reconnecting a Socket.IO client. Integration assertions cover ownership, branch scope, cache authorization, inventory invariants, historical payment amounts and the original delivery flow. These checks exercise standalone behavior and do not establish production capacity.

## Security and observability

Role and owner checks protect new object reads and writes. Admin inventory, receipts and tickets follow branch scope. Payment capture authenticates the signed provider payload, checks order and amount, and writes the order status and capture metadata once. Manual reasons and ticket replies use bounded text and literal search. Pagination and tool inputs enforce limits. PDFs are generated in process under stable filenames. Support and inventory tools use authorized queries and safe response fields. Tool execution remains restricted to typed, read-only handlers.

Use `GET /live` for process liveness and `GET /ready` for a MongoDB ping. `GET /health` remains compatible. `GET /admins/operations/metrics` exposes per-process HTTP route, MongoDB command, provider, Gemini usage and retries, stock conflict and recovery, outbox and Socket.IO counters. HTTP responses carry a server-generated `X-Request-ID`. The error and optional slow-request logs record route templates, timings and error classes. Configure `DB_TELEMETRY` for MongoDB command timings and `API_LOG_SLOW_MS` for slow-request output. Avoid request bodies, raw queries and provider payloads when forwarding telemetry. Rising inventory recovery failures warrant checking MongoDB readiness and worker output, then reviewing the affected branch's ledger and reconciliation state before applying a manual correction.

## Verification and provider status

- Backend integration passed 36 tests with zero failures, including the previous phases. The canonical backend entry point started and returned MongoDB readiness on an isolated database.
- Customer, admin and paired product evaluation commands passed with isolated fixtures.
- Chrome smoke passed the public site and all three portals, including customer receipt download, admin stock activation, customer-created tickets with admin replies, and inventory Copilot evidence across supported viewports. Twelve product screenshots were captured.
- Frontend lint and production build passed. Both npm dependency audits reported zero known advisories.

Google Maps rendering and ETA, Razorpay test-mode Checkout, webhook delivery and interrupted checkout, Gemini generation and embeddings, and hosted Atlas Vector Search await staging configuration. The automated suites use isolated provider fixtures. The provider references confirm the configured model IDs. See [staging provider verification](staging-verification.md) for exact missing settings, live commands and the payment and routing checklist. [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite), [Gemini embeddings](https://ai.google.dev/gemini-api/docs/embeddings)

## Files changed

| Directory | Phase 6 files |
| --- | --- |
| `backend/` | `.env.example`, `app.js`, `package.json`, `server.js`, `socket.js` |
| `backend/controllers/` | `admin.controller.js`, `captain.controller.js`, `delivery-history.controller.js`, `user.controller.js` |
| `backend/db/` | `db.js` |
| `backend/knowledge/` | `admin-catalog.json`, `product-catalog.json`, `product-evaluation.json` |
| `backend/models/` | `inventory.models.js`, `notification.model.js`, `order.model.js`, `support.model.js` |
| `backend/routes/` | `admin.routes.js`, `inventory.routes.js`, `support.routes.js`, `user.routes.js` |
| `backend/scripts/` | `assistant-knowledge.js`, `evaluate-product.js`, `profile-product.js` |
| `backend/services/` | `analytics.service.js`, `booking-recovery.js`, `delivery.service.js`, `inventory.js`, `maps.service.js`, `notifications.service.js`, `operational-metrics.service.js`, `order-visibility.js`, `razorpay.service.js`, `receipt.js`, `record-query.service.js`, `support.js`, `telemetry.js` |
| `backend/services/assistant/` | `gemini.js`, `grounding.js`, `retrieval.js`, `settings.js`, `tools.js` |
| `backend/services/intelligence/` | `copilot.js`, `definitions.js`, `evidence.js`, `forecast.js`, `inventory-tools.js`, `queries.js`, `tools.js` |
| `backend/test/` | `intelligence.test.js`, `product.test.js` |
| `backend/test-support/` | `assistant-fixture.cjs`, `intelligence-fixture.cjs` |
| `frontend/src/` | `App.jsx` |
| `frontend/src/contexts/` | `SocketContext.jsx` |
| `frontend/src/features/admin/` | `Records.jsx` |
| `frontend/src/features/assistant/` | `Assistant.jsx` |
| `frontend/src/features/customer/` | `OrderHistory.jsx`, `receipt.css`, `Receipt.jsx` |
| `frontend/src/features/intelligence/` | `Workspace.jsx` |
| `frontend/src/features/inventory/` | `inventory.css`, `Inventory.jsx` |
| `frontend/src/features/` | `NotificationCenter.jsx` |
| `frontend/src/features/support/` | `support.css`, `Support.jsx` |
| `frontend/src/hooks/` | `useDebouncedValue.js`, `usePagedRecords.js` |
| `frontend/src/layouts/` | `PortalLayout.jsx` |
| `frontend/src/pages/` | `UserHome.jsx` |
| `frontend/tests/` | `portal-smoke.cjs` |
| Repository root | `AGENTS.md`, `README.md`, `REBUILD.md` |
| `docs/` | `staging-verification.md`, `phase6-product-optimization.md`, updated screenshot index, and the [Phase 6 gallery](screenshots/phase6/README.md) |

## Run and reproduce

Use Node.js 22.13 or newer, a running MongoDB instance, and backend and frontend environment files based on the examples. From the repository root in PowerShell, install both sets of dependencies.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
```

With the staging or local Gemini key configured, publish the two knowledge catalogs. Start each dev command in its own terminal.

```powershell
npm.cmd --prefix backend run ai:ingest
npm.cmd --prefix backend run bi:ingest
npm.cmd --prefix backend run dev
npm.cmd --prefix frontend run dev
```

```powershell
$env:TEST_MONGO_URI = 'mongodb://127.0.0.1:27017'
npm.cmd --prefix backend test
npm.cmd --prefix backend run ai:evaluate
npm.cmd --prefix backend run bi:evaluate
npm.cmd --prefix backend run product:evaluate
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run test:browser
npm.cmd --prefix backend audit
npm.cmd --prefix frontend audit
```

```powershell
$env:PRODUCT_ISOLATED_PROFILE = '1'
$env:PRODUCT_TEST_MONGO_URI = 'mongodb://127.0.0.1:27017'
npm.cmd --prefix backend run product:profile -- --orders=10000
npm.cmd --prefix backend run product:profile -- --orders=100000 --profile-only
```

The profiler removes its scratch database by default. Add `--keep` to retain the generated dataset and use `--cleanup=<printed getcylinder_profile_ database name>` with the same isolated environment to delete it. Size options include `--customers`, `--captains`, `--branches`, `--notifications`, `--movements`, `--conversations`, and `--chunks`.

## Known limitations and Phase 7 recommendations

- **Receipt typography.** The PDF uses built-in Helvetica. The HTML receipt shows Unicode names and branch labels. PDFs may need a multilingual embedded font for unsupported scripts.
- **Provider acceptance.** Complete the staging checks with an isolated Atlas workspace and authorized provider keys. Record actual latency, token counts, retrieval misses, Maps and ETA behavior, and the captured test-mode payment recovery evidence.
- **Operational scale.** Run a deployment-shaped soak test with realistic search terms, many branches, separate clients and machine-level resource metrics. Test multiple instances and Socket.IO delivery with an appropriate shared adapter before horizontal scaling.
- **Inventory planning.** Continue collecting reconciliation and checkout evidence and validate demand backtests against authorized historical observations. Lead times, incoming stock and safety-stock records are prerequisites for procurement recommendations.
- **Deployment.** Add reproducible container images, automated CI checks and deployment gates, secret management and rotation, backups and restore drills, alert routing, and a portfolio walkthrough. Phase 7 remains pending review.
