# getCylinder+

getCylinder+ is an LPG cylinder booking and delivery platform. Customers book at the published price, track their captain, provide an OTP at delivery, and pay through Razorpay. Captains claim deliveries from their branch and confirm handover. Admins manage branches and pricing, review orders and accounts, and review business metrics, forecasts and reports in getCylinder Intelligence. The customer delivery assistant uses published guidance and authenticated customer records for booking, payment and delivery questions.

Admins can reconcile and enable branch inventory, review stock movements and compare current stock with forecast demand. Customers can download receipts for verified captured payments and follow persistent support tickets. See the [Phase 6 acceptance report](docs/phase6-product-optimization.md) and [product screenshots](docs/screenshots/phase6/README.md).

## Architecture

- **Frontend** — React, Vite, React Router, Inter, Lucide, Recharts, Razorpay Checkout, and Socket.IO Client.
- **Backend** — Express, MongoDB through Mongoose, bcrypt passwords, JWT sessions, and authenticated Socket.IO rooms.
- **Integrations** — Google Maps handles branch routing, geocoding, address suggestions and server-rendered delivery maps. Razorpay handles checkout and payment capture. Gemini uses audience-scoped retrieval and bounded read-only tools. The server calculates business metrics, forecasts, anomalies and exports.

Bookings are server-confirmed and progress through captain assignment, departure, arrival, handover verification and delivered or cancelled states. The existing status and payment fields remain compatible. See the [delivery state machine and API reference](docs/phase3-logistics.md).

### Admin setup and upgrade

Use the [local account and Maps setup guide](docs/local-account-setup.md) to provision or recover an admin, register or recover a captain, and configure the registration address lookup.

Sign in as an admin and create a branch and a cylinder price before onboarding customers and captains. Keep existing MongoDB collections. New delivery-assignment and checkout fields are optional for historical orders. Older customer and captain sessions with unambiguous account IDs can continue through expiry. Admin sessions issued before role-scoped authentication require a fresh login. Rotate the signing secret when deploying the upgrade to invalidate old sessions across all roles if those sessions may have been exposed.

For an inventory-managed branch, go to `/admins/inventory`, enter and reconcile the physical opening count, configure a low-stock threshold and complete any outstanding unmanaged deliveries. Use **Enable enforcement** to activate reservations. Existing branches can continue accepting bookings until enforcement is enabled.

## API reference

Protected routes accept a bearer token or the login-issued HTTP-only cookie. Legacy GET endpoints that update data require a bearer token. The frontend uses the POST endpoints for those updates.

| Area | Routes |
| --- | --- |
| Customer accounts | `POST /users/register`, `POST /users/login`, `GET /users/profile`, `POST /users/logout`, `DELETE /users/delete` |
| Customer orders | `GET /users/price`, `GET /users/orders`, `GET /users/orders/current`, `POST /users/orders`, `GET /users/get-otp`, `POST /users/orders/:orderId/cancel` |
| Captain accounts | `GET /captains/get-branches`, `POST /captains/register`, `POST /captains/login`, `GET /captains/profile`, `POST /captains/logout`, `PATCH /captains/availability` |
| Captain deliveries | `GET /captains/assigned-orders`, `GET /captains/orders/:orderId`, `POST /captains/orders/:orderId/claim`, `POST /captains/verifyOtp`, `GET /captains/history` |
| Admin | `POST /admins/login`, `GET /admins/profile`, `POST /admins/logout`, `GET /admins/users`, `GET /admins/captains`, `GET /admins/orders`, `GET /admins/branches`, `POST /admins/branches`, `GET /admins/price`, `POST /admins/setPrice` |
| Analytics | [Intelligence endpoints](docs/phase5-business-intelligence.md#security-indexes-and-api) under `/admins/intelligence`. Legacy endpoints include `GET /admins/metrics`, `GET /admins/getBusinessInsights`, and `POST /admins/askAnalytics`. |
| Customer assistant and knowledge admin | [Complete endpoints](docs/phase4-ai-assistant.md#persistence-authorization-and-api) for `/users/assistant` and `/admins/knowledge` |
| Maps | `GET /maps/get-coordinates`, `GET /maps/get-distance-time`, `GET /maps/get-suggestions`, `GET /maps/get-address-from-coordinate`, `POST /maps/tracking-image` |
| Inventory and support | `/admins/inventory`, `/admins/inventory/:branch`, `/admins/inventory/:branch/movements`, `/users/support`, and `/admins/support` |
| Receipts and monitoring | `GET /{users,admins}/orders/:orderId/receipt` and `/receipt/details`, `GET /admins/operations/metrics` |
| Payments | `POST /users/create-order`, `POST /users/verify`, `POST /payments/webhook` |

- Customer and captain registrations accept `firstName`, `lastName`, `email`, `password`, `address`, and `contactNumber`. Captain registration also accepts `branch` and the configured `signupCode`.
- Booking accepts an optional `shippingAddress`, which defaults to the profile address. The API sets the price and branch. The customer can request the six-digit OTP with an optional `orderId` or use the order screen.
- OTP verification takes `orderId` and `otp`. Checkout creation accepts `orderId` and returns the Razorpay order ID, amount in paise, currency, and Checkout key ID. Payment verification accepts Razorpay’s `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature` fields.
- Branch creation takes `branchName`, `branchAddress`, and `contactNumber`. Price updates take `price` in INR with up to two decimal places. Analytics questions use the `question` field.
- Socket.IO authenticates with `auth.token`. The assigned captain sends `location_update_from_captain_for_server` with `orderId` and `locationData: { lat, lng }`. The server sends `order_made`, `otp_verified`, `reached`, `payment_completed`, and the legacy location event `locaton_update_from_captain_throught_server` to the authorized rooms.
