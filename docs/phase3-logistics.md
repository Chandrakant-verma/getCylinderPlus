# Phase 3 delivery and operations reference

## Delivery state machine

| From | To | Authorized initiator and evidence |
| --- | --- | --- |
| New booking | `ORDER_PLACED` then `ORDER_CONFIRMED` | Customer. The server resolves the delivery branch, applies its current cylinder price and stores both events with the booking. |
| Placed or confirmed | `CAPTAIN_ASSIGNED` | Available captain in the order's branch. Assignment uses a compare-and-set on the previously unassigned order. |
| Assigned | `OUT_FOR_DELIVERY` | Assigned captain. The portal uses a separate start action. Existing clients that omit `deferStart` from claim start and assign in one atomic update. |
| Out for delivery | `ARRIVING_SOON` | Assigned captain can mark this manually. The server can also mark it after a routed estimate of at most 8 minutes and a remaining driving distance of at most 2 km. |
| Out for delivery or arriving soon | `HANDOVER_VERIFIED` | Assigned captain with the customer's valid OTP. Legacy pending orders can continue through the prior branch-authorized OTP flow. |
| Handover verified | `DELIVERED` | Razorpay capture verified server-side against the stored order reference, amount and INR currency. Only this transition sets `paymentStatus` to `paid`. |
| Placed, confirmed, assigned, out for delivery or arriving soon | `CANCELLED` | Customer who owns the unpaid order. New clients can supply a customer-facing reason. |

`DELIVERED` and `CANCELLED` are terminal. Reassignment, customer-unavailable cancellations and post-handover cancellations have no workflow under the current business rules. Replayed starts, arrival updates, assignments and cancellations preserve history. Repeated OTP verification keeps the existing conflict response and creates no duplicate event. Repeated verified payment callbacks return success for the same payment and create no duplicate payment record or event.

Existing `deliveryStatus` values are unchanged. The new milestone supplies details within `pending`, and handover still maps to `reached`. Historical timelines use stored booking and paid-completion timestamps when those fields exist. The current legacy status is displayed without an inferred timestamp. A reorder creates a distinct booking using current pricing and branch eligibility.

## Persistence, audit and notification delivery

- Order rows carry optional `deliveryStage`, `assignedAt`, `startedAt`, `deliveredAt`, `cancellation`, `rating`, `tracking`, `bookingRequestKey` and embedded `events`. The existing unique active-booking guard remains in place. A partial unique index deduplicates booking keys per customer. Order indexes cover user, branch, captain, time and payment lookups.
- A transition and its history event commit in one MongoDB document write. A pricing change and its audit event commit in the same cylinder document. Admin audit reads expose the actor, entity reference, time and safe action details. OTPs, tokens, customer addresses and payment identifiers are excluded from event messages and audit payloads.
- The notification worker handles pending events in bounded batches. It uses a deterministic notification ID derived from event, recipient role, recipient ID and notification type. It only clears the event's pending flag after writing the inbox records. If a worker stops partway, the next pass can retry, including after a restart or alongside another worker.
- Notifications store the recipient, type, title, message, optional order ID, creation time and read time. Role/recipient/time and role/recipient/read indexes support cursor paging and unread counts. The browser refreshes from MongoDB on reconnect and periodically. Live socket updates are routed to the authenticated account room. Toasts are limited to one per 4.5 seconds.
- Customer booking, confirmation, assignment, departure, arrival, handover, cancellation, failed payment and captured payment generate relevant inbox updates. Assigned captains receive assignment, handover, completion and cancellation updates. Admin inboxes receive cancellations and price changes.
- This design uses no multi-document transactions, change streams or replica-set-only features. A standalone MongoDB deployment is supported. Multiple API instances need a shared Socket.IO adapter for immediate cross-instance delivery and ingress controls for aggregate rate limits. The durable inbox still recovers through the API.

## Tracking and ETA

The browser starts a geolocation watch only for a started delivery assigned to the signed-in captain while the socket is connected. Authenticated user rooms are selected on the server from the order record. The API and socket validate role, assignment, branch and delivery phase. Coordinates are limited to valid latitude and longitude ranges. Browser sample time is not trusted as the server timestamp. The server allows at most one stored point per order per 8 seconds, with an additional per-socket throttle.

Only the most recent location and ETA are stored, while the delivery remains active. A fix is live for 20 seconds, recent up to 60 seconds, then stale. A disconnected viewer sees a recent or stale last known point. The API hides the point after 15 minutes and a worker unsets expired tracking fields within the next cleanup interval. Handover, cancellation and completion clear the tracking fields. A retained point can be read only by the customer and the assigned captain, never from admin records.

ETA uses the assigned captain's location and the order's destination on Google driving routes. Traffic duration takes precedence when returned, with normal driving duration as fallback. Estimates recalculate no more frequently than every 60 seconds and normally after at least 200 metres of movement or 3 minutes of estimate age. After a failed first estimate, retries wait at least 2 minutes. The range widens by at least 3 minutes or 20% on each side before rounding outward to 5-minute increments. An estimate expires after 3 minutes or at its upper bound, and stale locations suppress it. Times display in IST as estimates. Server route errors leave the manual captain action available.

## Phase 3 endpoints and socket events

| Endpoint | Use |
| --- | --- |
| `GET /users/orders/page` | Customer's paginated orders with status, date and order search. |
| `GET /{users,captains,admins}/orders/:orderId/history` | Authorized order milestones, actual times and related safe details. |
| `GET /{users,captains}/orders/:orderId/tracking` | Last authorized location, freshness and current ETA range. |
| `POST /captains/orders/:orderId/start`, `POST /captains/orders/:orderId/arriving` | Assigned captain advances a delivery. Claim optionally takes `deferStart: true`. |
| `GET /captains/assigned-orders/page`, `GET /captains/history/page` | Bounded available, assigned and completed deliveries. Queue pages are controlled independently by `activePage` and `availablePage`. |
| `POST /users/orders/:orderId/reorder`, `POST /users/orders/:orderId/rating` | Rebook in a new order or submit one 1–5 rating with optional feedback of at most 400 characters. Booking and reordering support an optional UUID `Idempotency-Key` header. |
| `POST /users/orders/:orderId/cancel` | Existing endpoint with an optional `reason` of `changed_mind`, `delivery_delay`, `incorrect_details` or `other`. |
| `GET /notifications`, `GET /notifications/unread-count` | Role-scoped inbox with optional `limit` and opaque `before` cursor, plus unread count. |
| `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | Idempotent inbox read updates. |
| `GET /admins/{orders,users,captains,branches}/page` | Bounded pages of admin records. Supported query parameters include `page`, `pageSize`, `search`, `sort`, `branch`, `status`, `payment`, `from` and `through` as applicable. Dates are calendar dates in IST. |
| `GET /admins/dashboard`, `GET /admins/audit` | Date-filtered aggregates independent of record pagination and read-only audit history. |
| `POST /payments/webhook` | Existing signed capture and newly handled signed `payment.failed` notifications. A failed event never changes delivery or payment state. |

`delivery:updated` sends an order ID and milestone to the customer and assigned captain. `tracking:updated` sends the role-authorized tracking snapshot. `notification:changed` carries a safe newly inserted notification or signals a read-state refresh. Phase 1 event names remain supported. The server does not accept arbitrary room joins.

## Operational measures

All measures use actual order records. The dashboard date filter uses booking date for fulfillment counts and payment date for paid revenue, with booking date as a compatibility fallback for paid legacy records.

| Metric | Definition |
| --- | --- |
| Booking to assignment | Assignment time minus booking time, in minutes. |
| Assignment to delivery | Confirmed delivery time minus assignment time, in minutes. |
| Total fulfillment | Confirmed delivery time minus booking time, in minutes. |
| Start to delivery | Confirmed delivery time minus actual delivery start, in minutes. |
| Cancellation rate | Cancelled bookings divided by all bookings in the selected date cohort. Reason counts distinguish unspecified legacy reasons. |
| Captain completion rate | Delivered assignments divided by delivered and cancelled assignments for a captain. Open assignments and orders lacking a captain are excluded. |
| Branch performance | Bookings, deliveries, cancellations, paid revenue, mean fulfillment time and sample size by branch. |
| Rating aggregate | Mean and count of recorded delivery ratings in the booking cohort. Feedback remains scoped to the owner. |

Durations exclude absent, invalid or reversed timestamps and report available sample counts. A legacy delivered and paid record can use its recorded paid time as completion evidence. These metrics describe outcomes and do not establish causation.

## Query and operational boundaries

Existing Phase 1 and Phase 2 list routes keep their response contracts. The redesigned management views use bounded pages of up to 50 records. Sorting uses a stable ID tie-breaker. Indexed branch/date/status filters cover normal pages. Literal substring and short order ID searches can scan matching candidates, so narrow dates and branches for large datasets. Offset paging is capped at 1,000 pages. Dashboard trend, branch and captain tables use bounded top results while counts reflect the whole cohort.

See [staging verification](staging-verification.md), [screenshots](screenshots/phase3/README.md), and [run and test instructions](../README.md).
