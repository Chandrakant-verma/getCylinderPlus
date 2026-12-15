# Phase 4 customer assistant

The customer assistant lives at `/users/assistant`. It answers from published support knowledge and the signed-in customer's current records. Admins manage the catalog at `/admins/knowledge`. The existing admin analytics uses its own authorization and aggregate data path.

## Run and publish

Install Node.js 22.13 or newer, start MongoDB, and create the two environment files from the examples. Set `DB_CONNECT`, `JWT_SECRET`, and the server-only `GEMINI_API_KEY` for your development environment. The existing [provider configuration](../README.md#run-locally) covers Maps, payments and booking.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend run ai:ingest
```

Use separate terminals for the two processes.

```powershell
npm.cmd --prefix backend run dev
npm.cmd --prefix frontend run dev
```

Open `http://localhost:5173`, sign in as a customer, and use **Delivery assistant**. The first successful ingestion of [the bundled catalog](../backend/knowledge/catalog.json) publishes **15 versions and 15 active chunks** for a newly initialized catalog. The fixture CLI run generated 15 vectors initially, zero on repeating ingestion, and zero when reindexing the unchanged catalog. The tracked knowledge covers registration, booking, delivery milestones, tracking, cancellation, checkout, OTP handling, reorder, alerts, ratings, accounts, support, and LPG guidance. The catalog has English source text and Hindi and Hinglish translations for each bundled entry. LPG safety entries carry official source references and a review date. [Government of India consumer guidance](https://www.pmuy.gov.in/docs/Consumer_Guidance.pdf) · [PMUY LPG Safety Pledge](https://www.pmuy.gov.in/Safety_Pledge.aspx)

- `npm.cmd --prefix backend run ai:ingest` initializes missing catalog entries and retries unfinished initial publication. It skips previously published slugs so an admin edit or archive persists.
- `npm.cmd --prefix backend run ai:update-knowledge` applies the checked-in catalog content explicitly. Use this after reviewing catalog changes. Use the admin screen for individual versions.
- `npm.cmd --prefix backend run ai:reindex` checks published versions after an embedding model, dimension, or chunk configuration change. Already indexed chunks with matching content and configuration are reused.
- `npm.cmd --prefix backend run ai:index-config` prints the Atlas collection name and deployment-specific index JSON. Create that index in your Atlas database and wait until it is queryable before taking traffic.
- `npm.cmd --prefix backend run ai:metrics` summarizes the previous seven days of outcomes, latency, token counts, citations and feedback. It does not print customer messages.

## Request and retrieval pipeline

1. The authenticated customer API validates the turn, checks ownership, claims a MongoDB conversation lease, and applies per-account quotas. It redacts private inputs before storage or provider calls. The application retains a server-only order reference for explicit lookups and a conversation-scoped pointer for follow-ups.
2. The emergency path returns the pinned conservative LPG directions immediately. It runs without Gemini or the search index. The chat also links directly to official emergency guidance. Direct requests for secrets and obvious injection patterns can also stop before provider use.
3. Knowledge ingestion normalizes Markdown and metadata, checks approved source references, rejects instruction patterns and user-supplied links, and chunks by headings. Long sections use an estimated 380-token budget with 65 tokens of overlap by default. Short FAQs stay whole. A SHA-256 hash identifies the normalized document, and a separate embedding hash makes unchanged vectors reusable across versions. Indexing stages chunks and switches a single active-version pointer after the chunk set is complete. A persisted indexing lease permits recovery after a stopped worker. Reads verify that the version belongs to the active customer catalog and is unarchived.
4. The query goes to Gemini embeddings. In parallel, MongoDB performs weighted text search over titles, headings, translated terms and body text. Local retrieval computes cosine similarity over at most 700 persisted vectors. Atlas retrieval uses `$vectorSearch` with cosine similarity. Both filter by active chunk IDs, audience, publication, model and dimensionality. An embedding or vector failure leaves keyword search available when eligible evidence exists. Query embeddings are generated as needed. A two-minute in-process cache can reuse results for short public questions, keyed by the current active chunk set.
5. The retrieval service rejects candidates below their channel thresholds, merges keyword and semantic rankings with Reciprocal Rank Fusion, and removes identical or strongly overlapping chunks. The default candidate counts are 12 per channel and five fused results. Scores from the two channels stay in their own scales. A published-version check runs again before returning selected citations. The fixture benchmark compares semantic, lexical, and hybrid retrieval. Live evaluation is the next place to evaluate a reranker.
6. Gemini can choose from a fixed set of read-only tools in up to two function-calling rounds. The server supplies authenticated identity, validates explicit references and arguments, applies bounded queries, and returns sanitized fields. A current-delivery overview adds persisted milestones and an ETA when available. Mixed questions use policy and owned order evidence. An absent record, an ambiguous order reference, and a failed lookup produce distinct outcomes.
7. Gemini returns a structured answer plan with evidence IDs, status and optional follow-up keys. The server checks those IDs against evidence collected during the turn, verifies live evidence where required, and renders the actual excerpts or localized facts with citations. This evidence-first rendering is intentional. It limits phrasing flexibility and keeps business claims, links and timestamps under server control. The model never supplies customer-facing URLs, free-form factual claims, confidence percentages, or success messages for mutations.

### Configuration

| Environment variables | Default and purpose |
| --- | --- |
| `GEMINI_API_KEY` | Required server credential for generation and embeddings. |
| `GEMINI_ASSISTANT_MODEL` | `gemini-3.5-flash-lite` for customer planning and function calling. |
| `GEMINI_EMBEDDING_MODEL`, `AI_EMBEDDING_DIMENSIONS` | `gemini-embedding-001`, 768 dimensions. The provider validates and normalizes returned vectors. Reindex after changes. The adapter also supports the instructed text format for Gemini Embedding 2. |
| `AI_VECTOR_BACKEND`, `AI_ATLAS_VECTOR_INDEX` | `local` and `assistant_vector`. Choose `atlas` on Atlas with the generated vector index. |
| `AI_CHUNK_TOKENS`, `AI_CHUNK_OVERLAP` | 380 and 65 approximate tokens. Chunking uses a bounded estimate. |
| `AI_LOCAL_VECTOR_LIMIT` | 700 active vectors in standalone MongoDB. A catalog over the limit degrades to lexical search. |
| `AI_SEMANTIC_CANDIDATES`, `AI_LEXICAL_CANDIDATES`, `AI_RETRIEVAL_LIMIT` | 12, 12 and 5. |
| `AI_SEMANTIC_MIN_SCORE`, `AI_LEXICAL_MIN_SCORE` | 0.48 cosine and 0.50 MongoDB text score. |
| `AI_CONTEXT_CHARS`, `AI_OUTPUT_TOKENS` | 14,000 serialized request characters for prompt, context and tool definitions, and 768 output tokens per generation call. |

The integration uses the Gemini REST API with the credential in the `x-goog-api-key` header. The provider docs cover model support, structured output, function calling and model-specific embedding parameters. [Gemini models](https://ai.google.dev/gemini-api/docs/models) · [Embeddings](https://ai.google.dev/gemini-api/docs/embeddings) · [Function calling](https://ai.google.dev/gemini-api/docs/function-calling) · [Structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)

For Atlas, use the exact named index and dimensions printed by the command. The index must include filter fields for `_id`, `audience`, `publication`, `embeddingModel`, and `dimensions`. The active ID set comes from MongoDB and prevents old versions from matching even if old chunks remain stored. Build and verify a replacement index before routing queries to a new dimensionality. Standalone MongoDB does not need Atlas or a replica set. [MongoDB Atlas Vector Search](https://www.mongodb.com/docs/vector-search/)

### Customer tools

| Tool | Data disclosed |
| --- | --- |
| `getCurrentCylinderPrice` | Current published INR price and whether booking coverage exists for the account. |
| `getMyActiveOrder` | Active order's safe reference, stage, amount and cancellation eligibility. |
| `listMyOrders` | Up to five owned references, stages and booking dates per page. Four records by default and eight pages maximum. |
| `getMyOrderDetails` | Order summary for an owned order. |
| `getMyDeliveryTimeline` | Up to six customer-visible persisted milestones and timestamps. |
| `getMyDeliveryETA` | Route-derived estimate window, calculation time and freshness. Stale or absent estimates yield an explicit unavailable message. |
| `getMyPaymentStatus` | Server-recorded payment status, amount, and confirmed-payment time when present. |
| `getMyCancellationDetails` | Cancellation eligibility or recorded reason and time. |
| `getMyDeliveryCaptain` | Assignment status and stage. |
| `searchKnowledgeBase` | Owned-request evidence IDs for currently published customer knowledge matching a short search query. |

Allowed order selectors are active, latest, or previous, and an explicitly typed owned reference. Existing order screens complete any booking, cancellation, payment or rating. The assistant can link to booking, tracking, history, checkout, notifications and profile.

## Persistence, authorization and API

| Collection | Purpose |
| --- | --- |
| `assistantknowledgeheads` | Active catalog pointer and per-document version sequence. |
| `assistantknowledgeversions` | Immutable content per version, review provenance, publication and indexing metadata. |
| `assistantknowledgechunks` | Heading, source, hashes and persistent vectors, plus a weighted text index. |
| `assistantconversations` | Owned conversations, message pairs, status, citation results, feedback and generation leases. |
| `assistantruns` | Content-free model, outcome, retrieval, token and latency metrics. Expire after 30 days. |
| `assistantquotas` | Concurrent-safe fixed-window counters with TTL. |

Conversation pairs retain user text after redaction and the returned answer, contract metadata and client-supplied turn UUID. A conversation holds up to 40 turns and expires after 90 days without customer activity. Users can list, reopen, rename, delete, stop, retry, copy or give feedback on completed answers. A repeated UUID replays the existing result. An interrupted request can be stopped or recovered after the lease expires. Deleting an owned conversation removes it, and account deletion removes its conversations. Current live facts are retrieved fresh even on a follow-up. The existing order and customer data schemas need no migration.

| Method | Customer path under `/users/assistant` | Payload or behavior |
| --- | --- | --- |
| GET / POST | `/conversations` | List with `?page=` or create with an optional `title`. |
| GET / PATCH / DELETE | `/conversations/:id` | Read, rename with `title`, or delete an owned conversation. |
| POST | `/conversations/:id/messages` | `input` and UUIDv4 `requestId`. Pending duplicates receive HTTP 202. |
| POST | `/conversations/:id/messages/:turn/stop` | Stop a pending response. |
| POST | `/conversations/:id/messages/:turn/retry` | Re-run a stopped or failed turn using the same UUID. |
| PATCH | `/conversations/:id/messages/:turn/feedback` | `value` of `up` or `down` for a completed turn. |

| Method | Admin path under `/admins/knowledge` | Payload or behavior |
| --- | --- | --- |
| GET | `/metadata` | Approved sources, categories and audiences. |
| GET / POST | `/` | Search and paginate versions or save validated content as a draft. |
| GET | `/:id` | Review saved content, provenance and indexing status. |
| POST | `/:id/publish` | Publish or verify/rebuild embeddings. A new safety version requires a review date and `reviewApproved: true`. |
| POST | `/:id/archive` | Remove the version from the customer catalog. |

### Privacy and cost controls

- Each conversation, message, feedback and live order lookup is scoped to the authenticated owner. The admin route has its own role guard. Search rechecks audience and publication state. Tools use fixed queries and reject arbitrary filters, unapproved references, URLs, code and unknown names.
- Text normalization removes control characters and masks known profile details, common access tokens, OTP-like values, email addresses, phone-like numbers, URLs and order identifiers. The response renderer uses React text, numbered evidence markers and validated links. The system prompt separates instructions from evidence. The app stores no hidden reasoning or raw provider errors and logs no raw chats by default.
- Requests have a 35-second assistant deadline. Tools have a three-second cap, or nine seconds for knowledge search, and generation has a two-round and five-call tool budget. At most four short, redacted previous questions enter the prompt. Account limits are six generation attempts per minute, 60 per day and 20 conversation creations per hour.
- Stopping or deleting aborts a request on the serving instance, and an atomic lease prevents a late write across instances. A locally cached result can hold only eligible public knowledge. Express's existing origin and authenticated request controls continue to apply.
- Admin authoring accepts pasted text and allowlisted source designations. URL fetches, file uploads and model-driven publishing are outside the ingestion contract. Database metrics separate this assistant's activity from admin analytics.

## Evaluation and acceptance

```powershell
$env:TEST_MONGO_URI = 'mongodb://127.0.0.1:27017'
npm.cmd --prefix backend run ai:evaluate
npm.cmd --prefix backend run ai:evaluate -- --retrieval-only
npm.cmd --prefix backend test
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run test:browser
npm.cmd --prefix backend audit
npm.cmd --prefix frontend audit
```

The [54 labeled cases](../backend/knowledge/evaluation.json) include English, Hindi and Hinglish; keyword and semantic support questions; live price, payment, delivery and ETA; mixed and follow-up queries; ambiguity and missing data; direct and indirect injection; cross-account requests; and LPG emergencies. The evaluator searches a real isolated MongoDB database, with repeatable concept vectors and a deterministic Gemini response fixture. The retrieval benchmark uses 35 cases with expected document IDs. Recall and precision use up to five distinct returned document IDs, and mean reciprocal rank uses the first relevant result. Precision@5 retains a denominator of five for every case. Many questions have only one labeled relevant document.

API assertions verify known order values, stale and fresh ETAs, unauthorized order and conversation access, published versions, schema and citation rejection, duplicate handling, stop, rate limits and feedback. Chrome verifies customer, captain and admin flows, including booking, handover, payments, notifications, admin analytics, chat history, keyboard interaction, feedback, live navigation and the admin knowledge page. [Desktop and mobile screenshots](screenshots/phase4/README.md)

The isolated fixture run measured the following ranking results across 35 labeled retrieval cases.

| Retrieval | Recall@5 | Precision@5 | MRR |
| --- | ---: | ---: | ---: |
| Keyword | 0.8714 | 0.1829 | 0.7352 |
| Semantic | 0.9429 | 0.2000 | 0.9286 |
| Hybrid | 1.0000 | 0.2114 | 0.9857 |

The 54-case fixture run matched the expected response status, selected an expected tool where one was labeled, and passed citation and abstention checks. No fixture evaluation cases missed their labeled outcome. The local run measured 24 ms median and 40 ms p95 for the combined evaluation steps. The API suite passed 21 tests, the Chrome suite passed all three portal journeys, frontend lint and production build passed, and both npm audits reported zero known advisories. These are local fixture measurements.

The fixture evaluation and live evaluation are separate. For a representative staging run set `AI_EVAL_MONGO_URI` to a dedicated staging database cluster and configure a staging `GEMINI_API_KEY`, then run `npm.cmd --prefix backend run ai:evaluate -- --live --sample`. The script seeds and removes a uniquely named scratch database. On Atlas, set `AI_VECTOR_BACKEND=atlas` and grant the staging account permissions to create and read search indexes in that isolated database. Use the [staging checklist](staging-verification.md) for Gemini, Atlas, Maps and Razorpay.

### Known limitations and Phase 5 handoff

- Live Gemini generation, embeddings, Atlas Vector Search, Maps and Razorpay test-mode checkout and webhooks require staging credentials. Local fixtures verify integration contracts and access control. Live rankings, translation quality, latency and provider cost are still unmeasured.
- Responses appear after validation in full turns. The UI supports polling and Stop. It does not stream partial responses. Quote-first answers can be less conversational, especially when a long document contains several related rules. Language selection is script- and keyword-based. Localized excerpts are available for the bundled catalog.
- Atlas index build and ingestion are operator responsibilities. The local adapter scans a bounded active dataset. Archived vectors remain stored for deduplication and version provenance. The provider-side retention policy depends on the configured Google account and should be reviewed before production use.
- For Phase 5, retain separate customer and admin tool registries and indexes or audience guards at query time. Evaluate live multilingual retrieval and add labeled business forecasting and numerical consistency checks before exposing admin recommendations or reports. Reuse provider settings, evidence validation, and safe metrics where their contracts fit.

### Files

- Backend modules and data in [assistant services](../backend/services/assistant), [assistant models](../backend/models/assistant.models.js), [customer routes](../backend/routes/assistant.routes.js), [knowledge routes](../backend/routes/knowledge.routes.js), and [knowledge files](../backend/knowledge).
- Backend wiring and operations in [app.js](../backend/app.js), [server.js](../backend/server.js), [user.controller.js](../backend/controllers/user.controller.js), [package.json](../backend/package.json), [environment example](../backend/.env.example), and [scripts](../backend/scripts).
- Frontend in [Assistant.jsx](../frontend/src/features/assistant/Assistant.jsx), [assistant.css](../frontend/src/features/assistant/assistant.css), [Knowledge.jsx](../frontend/src/features/admin/Knowledge.jsx), [App.jsx](../frontend/src/App.jsx), [PortalLayout.jsx](../frontend/src/layouts/PortalLayout.jsx), [UserHome.jsx](../frontend/src/pages/UserHome.jsx), [OrderHistory.jsx](../frontend/src/features/customer/OrderHistory.jsx), and [styles.css](../frontend/src/ui/styles.css).
- Verification in [assistant.test.js](../backend/test/assistant.test.js), [assistant-fixture.cjs](../backend/test-support/assistant-fixture.cjs), and [portal-smoke.cjs](../frontend/tests/portal-smoke.cjs).
- Documentation in this file, [README.md](../README.md), [AGENTS.md](../AGENTS.md), [REBUILD.md](../REBUILD.md), [staging verification](staging-verification.md), and the [Phase 4 screenshots](screenshots/phase4/README.md).
