# getCylinder+ rebuild

## Phase 1 · reliability and security

- Fixed the admin password bypass and password hash exposure. Introduced role-scoped JWTs, session revocation and protected admin provisioning.
- Moved branch and price selection into the booking API. Protected captain assignment, cancellation, OTP and captured payment with ownership and state checks. Added webhook recovery and authenticated Socket.IO rooms.
- Corrected paid revenue aggregation and connected Gemini to aggregate order data. Preserved legacy customer and captain records and API contracts.
- Added the MongoDB HTTP and Socket.IO integration suite. Documented configuration and updated dependency lockfiles.

## Phase 2 · product interface

- Rebuilt the public site and shared customer, captain and admin authentication. Public contact options come from deployment configuration. The original delivery image is served as a local WebP.
- Introduced role layouts, persistent light and dark modes, Inter, Lucide, reusable forms and controls, accessible dialogs, pagination, status badges and accessible chart descriptions.
- Built a customer overview, order history, account controls, session alerts, tracking, a delivery timeline and Razorpay checkout recovery.
- Built mobile-first captain delivery queues, availability, active routing, OTP, payment status and recorded completion history.
- Built an admin overview with actual order, revenue, status and branch charts, date filters and record tables. Branch and price management have a dedicated page. AI Intelligence uses existing Gemini endpoints and shows source metrics and rule-based links to records.
- Kept API behavior backward compatible and added captain availability and history, admin read endpoints for operational data, and ownership-checked tracking images.
- Removed vendored dependency files from Git's index and kept local dependencies and lockfiles.

## Architecture and design

| Area | Implementation |
| --- | --- |
| Public site and sign-in | React Router entries in `App.jsx`, `Welcome.jsx` and `AuthPage.jsx` |
| Portals | `PortalLayout.jsx`, role guards, lazy-loaded features, shared fetch and Socket.IO lifecycle |
| Visual system | Emerald `#059669`, slate `#0F172A`, Inter Variable, Lucide icons, Recharts, restrained CSS motion and keyboard focus in `frontend/src/ui/` |
| Delivery state | Existing MongoDB status fields, interpreted centrally by `domain/orders.js`. The delivery timeline is backed by atomic MongoDB events and uses recorded timestamps. |
| Tracking | The browser receives authorized location events. Express provides a credential-free Google map image to the browser, with a Google Maps link for full navigation. |
| Analytics | Dashboard charts use stored orders with IST date boundaries. Gemini receives the aggregate evidence described on AI Intelligence. |

The built-in imagegen tool generated [delivery-hero.webp](frontend/public/delivery-hero.webp). Prompt used for the final image:

> Use case: photorealistic-natural. Asset type: editorial hero photo for getCylinder+, an Indian LPG delivery service. A professional Indian delivery captain in an unbranded muted emerald work jacket gently rolls one upright dark green household LPG cylinder on a small hand trolley toward a modern Indian home's entry. Hands on trolley, safe upright handling, cylinder clearly recognizable with valve guard. Cream plaster, warm timber door, quiet plants, a shaded residential doorway, soft morning light. Premium natural commercial photography, real texture and a restrained sage, green and warm cream palette. Wide horizontal crop about 3:2, show the person and entire cylinder, centered slightly to the right, enough context for a close crop, no text, no logos, no collage, no graphics.

## Functionality inventory

- Public entry points, customer and captain registration, role login, protected profiles, logout and customer account deletion.
- Current pricing, nearest branch assignment, customer booking, cancellation, order history and delivery code display.
- Captain branch availability, acceptance and resumption of assigned deliveries, live location sharing, Google navigation, OTP, checkout status and captain-owned historical completions.
- Razorpay creation and verification, signed captured-payment webhook, payment success and real-time notifications.
- Admin customer, captain and order records; address autocomplete; branch creation; price changes; paid revenue and fulfillment analytics; Gemini insights and questions.
- Existing MongoDB collections, API routes, JWT protection, Razorpay and Socket.IO event names are supported. Historical deliveries without an assigned captain remain visible to admin and customer while excluded from individual captain history.

## Verification and evidence

Run the API and browser suites with the setup in [README.md](README.md). The browser suite covers the public, customer, captain and admin routes, role redirects, deep-link refresh, booking, cancellation, location sharing, payment recovery and viewport sizes from 360 to 1440 pixels. Preview images document the fixture-based verification in [docs/screenshots](docs/screenshots/README.md).

## Known limitations

- Google Maps, Razorpay and Gemini live-provider verification requires configured provider accounts. The browser and API suites exercise their integration boundaries with fixtures.
- The map displays refreshed route snapshots. Full pan and zoom are available via Google Maps. Google Maps Static API must be enabled on the server credential, with Directions API enabled when a route overlay is needed.
- Persistent alerts appear when the user reconnects.
- Admin pages use bounded MongoDB queries; older integrations can still use the original list endpoints. Forecasts in Gemini responses are estimates. The browser test does not replace a formal accessibility review.

## Phase 3 - real-time logistics

- Centralized delivery milestones, actor permissions, idempotent transitions and persistent order history. Kept legacy delivery and payment fields compatible.
- Added expiring captain location snapshots, reconnect recovery and Google-based estimated arrival ranges. Kept the existing secure payment and handover workflows.
- Introduced a persistent inbox with unread count, mark-read actions and a deduplicated worker over embedded outbox events.
- Added customer reorder and one-time rating, cancellation reasons, captain workflow controls, admin server pagination and operational/audit views.
- Extended MongoDB and Chrome verification. See the [transition and API reference](docs/phase3-logistics.md), [staging verification](docs/staging-verification.md) and [screenshots](docs/screenshots/phase3/README.md).

## Phase 4 - customer support assistant

- Replaced the preview with a customer assistant for English, Hindi and Hinglish. Customers can reopen, rename or delete MongoDB-backed conversations and submit feedback.
- Published a versioned catalog with Gemini embeddings, MongoDB text search, Reciprocal Rank Fusion, and local or Atlas vector retrieval. The admin knowledge page manages drafts, safety review, publication, indexing and archive.
- Added Gemini function calling over a bounded set of read-only, owner-scoped customer tools. The server validates citations and constructs responses and portal links from collected evidence.
- Extended API and Chrome verification with a 54-case evaluation and four chat screenshots. Live Gemini, Atlas, Google Maps and Razorpay test-mode verification remains a staging task. See the [architecture and acceptance details](docs/phase4-ai-assistant.md) and [staging verification](docs/staging-verification.md).

## Phase 5 - getCylinder Intelligence

- Added a deterministic business metrics layer with paid-revenue precision, date and branch filters, comparative periods, customer cohort measures, operational performance, and data coverage.
- Added admin knowledge retrieval and a separately scoped Business Copilot with typed tools, persistent conversations, numeric claim validation, and evidence citations.
- Added statistically backtested demand forecasting, weekday-aware anomaly detection, measured insights, advisory recommendations, and versioned PDF and CSV reports.
- Verified the customer, captain and admin portals with isolated tests. See the [Intelligence architecture and acceptance report](docs/phase5-business-intelligence.md) and [staging provider verification](docs/staging-verification.md).

## Phase 6 - inventory, receipts, support and reliability

- Added optional branch stock management with an auditable movement ledger, idempotent booking reservations, departure and cancellation handling, and durable recovery on standalone MongoDB.
- Added captured-payment receipts and persistent support tickets with scoped access and inbox alerts. Customer assistant escalation opens an editable ticket form.
- Extended Intelligence with read-only inventory evidence. Added paired retrieval evaluation, noisy rolling-origin forecast backtests, isolated MongoDB profiling and load scripts, and aggregate telemetry.
- See the [implementation and acceptance report](docs/phase6-product-optimization.md) and [product screenshots](docs/screenshots/phase6/README.md).
