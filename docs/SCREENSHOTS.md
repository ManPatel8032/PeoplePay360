# Product screenshot gallery

The README gallery is captured from the real React application and Express API. It uses the isolated synthetic dataset from `backend/test/preview.mjs`, with `SEED_DATE=2026-11-04`. No images are mockups or generated substitutes for the product.

## Regenerate

```bash
npm ci
npx playwright install chromium
npm run screenshots
```

The script builds the frontend, starts a temporary PGlite preview on `127.0.0.1:4183`, runs the Admin and Employee journeys in headless Chromium and saves PNG files to `docs/screenshots/`. It shuts down its own server when finished. It never connects to `.env`'s configured database or reuses your active browser session.

The suite checks visible content, page/API errors, separate role navigation, session restoration, employee-only payslip rows, shared-account controls and a real PDF download. It switches from Admin to Employee in the same browser context. Screenshot hashes must be unique; `manifest.json` records each view, role, route and SHA-256 hash.

Desktop captures use 1600 × 1000 viewports with full-page screenshots; the mobile profile uses 390 × 844. The browser clock and dataset are fixed to 4 November 2026. Screenshots are documentation artifacts, not evidence of a public deployment or a substitute for manual accessibility/visual review.

Use `npm run test:ui` for the same browser checks without rewriting the committed gallery. Failures and traces go to the ignored `artifacts/browser-tests/` directory.
