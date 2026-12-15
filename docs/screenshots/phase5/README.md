# getCylinder Intelligence screenshots

These Chrome captures use the isolated browser test database and deterministic Gemini fixtures.

| View | Desktop light | Desktop dark | Mobile light | Mobile dark |
| --- | --- | --- | --- | --- |
| Executive overview | [Light](overview-desktop-light.png) | [Dark](overview-desktop-dark.png) | [Light](overview-mobile-light.png) | [Dark](overview-mobile-dark.png) |
| Ask AI | [Light](ask-ai-desktop-light.png) | [Dark](ask-ai-desktop-dark.png) | [Light](ask-ai-mobile-light.png) | [Dark](ask-ai-mobile-dark.png) |
| Forecasting | [Light](forecasting-desktop-light.png) | [Dark](forecasting-desktop-dark.png) | — | — |
| Anomalies | [Light](anomalies-desktop-light.png) | [Dark](anomalies-desktop-dark.png) | — | — |
| Reports | [Light](reports-desktop-light.png) | [Dark](reports-desktop-dark.png) | — | — |

Desktop width is 1440 pixels. Mobile width is 390 pixels. From the repository root, set `CAPTURE_SCREENSHOTS=1` and `ONLY_PHASE5=1`, then run `npm.cmd --prefix frontend run test:browser` to refresh these captures.
