# Phase 6 screenshots

Captured in Chrome against an isolated MongoDB database and deterministic provider fixtures. Desktop captures are 1440 pixels wide and mobile captures are 390 pixels wide.

| Workflow | Desktop light | Desktop dark | Mobile dark |
| --- | --- | --- | --- |
| Inventory management | [Light](inventory-desktop-light.png) | [Dark](inventory-desktop-dark.png) | [Mobile](inventory-mobile-dark.png) |
| Verified payment receipt | [Light](payment-receipt-desktop-light.png) | [Dark](payment-receipt-desktop-dark.png) | [Mobile](payment-receipt-mobile-dark.png) |
| Customer support ticket | [Light](support-ticket-desktop-light.png) | [Dark](support-ticket-desktop-dark.png) | [Mobile](support-ticket-mobile-dark.png) |
| Inventory intelligence | [Light](inventory-intelligence-desktop-light.png) | [Dark](inventory-intelligence-desktop-dark.png) | [Mobile](inventory-intelligence-mobile-dark.png) |

Use `CAPTURE_SCREENSHOTS=1` and `ONLY_PHASE6=1` to reproduce these captures through the [browser smoke suite](../../../frontend/tests/portal-smoke.cjs).
