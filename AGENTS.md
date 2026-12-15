# Working on getCylinder+

## Architecture

- `frontend/` is a React and Vite app. React Router mounts the customer, captain and admin portals behind the Phase 1 role guards.
- `frontend/src/ui/` owns theme tokens and accessible primitives. Layouts provide navigation. Feature modules own order, delivery and analytics behavior. Use `domain/orders.js` to interpret order status.
- `frontend/src/api.js` owns authenticated requests and session storage. `hooks/useResource.js` owns abortable GET lifecycles. `contexts/SocketContext.jsx` owns the authenticated Socket.IO connection.
- `backend/` is Express and Mongoose. Routes validate input, controllers enforce role, ownership and state, and services own delivery transitions, durable notification processing, operational queries and provider integrations. `server.js` connects MongoDB before listening.

## Working conventions

- Keep feature behavior in feature modules and share components that have the same behavior. Use server data for business state and only use synthetic records inside isolated tests.
- Preserve routes, response shapes and MongoDB records used by existing clients. Add optional fields and compatible endpoints. Keep order transitions and embedded events atomic through the centralized delivery service. Keep notification retries deduplicated, and retain authorization and timestamp semantics in the [delivery reference](docs/phase3-logistics.md).
- Reuse the design tokens. Keep visible labels, accessible names, keyboard focus and reduced-motion behavior. Verify layouts at 360, 390, 768, 1024 and 1440 pixels.
- Use shared fetch handling and clean up Socket.IO listeners, geolocation watches, timers and abortable requests on unmount. Keep test screenshots free of production records and credentials.
- Keep customer support and admin Intelligence in separate authorization and conversation scopes. Share provider, publishing and retrieval primitives through their existing modules. Update [REBUILD.md](REBUILD.md) when a phase changes behavior or operating requirements.

## Phase 6 product workflows

- Use the delivery state machine for stock reservations and departure. Keep the branch balance, decision marker and pending movement in the same atomic MongoDB write. Use the worker and stable operation identifiers to recover across order and branch writes.
- Keep inventory enforcement opt-in. Reconcile the opening count before activation and let legacy unmanaged bookings complete. Preserve captured payment evidence and check owner or branch scope before rendering a receipt or support ticket.
- Run the development profiler against a bare local MongoDB URI and its disposable database. Record feature and test changes in the [Phase 6 acceptance report](docs/phase6-product-optimization.md).

## Security and providers

- Keep JWT signing material, the Google Maps credential, Gemini credentials and Razorpay private credentials in backend configuration. Razorpay Checkout receives the public key ID through the existing checkout API.
- Check role and ownership server-side. The customer owns booking and payment actions. Only an assigned captain may broadcast location during an active delivery. Store a single expiring fix. Clear it after handover or cancellation. Complete a payment only after the signed order, amount, currency and captured state are confirmed.
- Use Gemini for AI features. The customer assistant reads published customer knowledge and bounded owner-scoped facts. Admin Intelligence reads its own knowledge and authorized aggregate evidence. Use server-calculated metrics and chronological holdouts for business claims, forecasts and reports. Review the [customer assistant reference](docs/phase4-ai-assistant.md) and [Intelligence reference](docs/phase5-business-intelligence.md).
- Keep administrator provisioning in the backend CLI. Keep `.env` files and installed dependency directories out of Git. Commit package manifests and lockfiles.

## Verification

Use Node.js 22.13 or newer, MongoDB, and Chrome for the browser suite. Run from the repository root.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
$env:TEST_MONGO_URI = 'mongodb://127.0.0.1:27017'
npm.cmd --prefix backend test
npm.cmd --prefix backend run ai:evaluate
npm.cmd --prefix backend run bi:evaluate
npm.cmd --prefix backend run product:evaluate
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run test:browser
```

Both suites use unique MongoDB databases and deterministic provider fixtures. Set `CAPTURE_SCREENSHOTS=1` when intentionally updating browser screenshots. Add `ONLY_PHASE4=1` for the customer assistant, `ONLY_PHASE5=1` for Intelligence or `ONLY_PHASE6=1` for the product workflows. Read [README.md](README.md) for provider and run configuration.
