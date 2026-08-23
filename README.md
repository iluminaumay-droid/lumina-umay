# Lumina Umay — Tarot Booking & Payment System

Mobile-first booking platform for tarot readings: Mercado Pago checkout,
Google-Calendar-driven availability, and automated Spanish email notifications.

- **Backend**: Node.js + Express + TypeScript, SQLite (WAL) with soft-lock
  concurrency, HMAC-verified webhooks, Supabase cloud mirror for serverless.
- **Frontend**: vanilla JS/CSS app (`src/client`) with the Ivory Sanctuary
  brand (ivory `#f7f2e8`, ink green `#22302b`, gold `#8a6a14`), Libre Caslon
  Text + Archivo. See `DESIGN.md`.

## Quick start

```bash
npm install
cp .env.example .env      # then fill in credentials (see SETUP-TOMORROW.md)
npm run db:seed           # optional fallback slot seeding
npm run dev               # http://localhost:3000
```

## How booking works

1. Client browses slots — the **availability engine** derives them live from
   Claudia's Google Calendar (working-hour templates − busy events − existing
   holds, with a buffer around every event).
2. Locking a slot takes a 15-minute atomic soft lock (HTTP 409 on conflicts).
3. Checkout creates a Mercado Pago preference; prices are enforced server-side.
4. Payment confirmation arrives by webhook, verified twice (HMAC signature +
   direct MP API query). Only then does the slot book permanently and emails go out.
5. Emails: full consultation context → Claudia; receipt / 24h-SLA or call
   appointment summary → customer. Duplicate webhooks never re-send (idempotency).

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server with watch/reload |
| `npm run build && npm start` | Production build & serve |
| `npm test` | Unit tests (vitest) |
| `node tests/e2e/run-all.js` | Full 57-test opaque-box E2E suite |
| `npx vitest run tests/adversarial/` | Tier-5 adversarial/stress suite |
| `node scripts/google-auth-setup.mjs` | One-time Claudia calendar authorization |
| `npx tsx demo-email.ts` | Preview both email templates in the terminal |

## Documentation

- [`SETUP-TOMORROW.md`](./SETUP-TOMORROW.md) — go-live checklist (MP, Google Calendar, Vercel)
- [`PROJECT.md`](./PROJECT.md) — architecture, milestones, interface contracts
- [`TEST_INFRA.md`](./TEST_INFRA.md) / [`TEST_READY.md`](./TEST_READY.md) — E2E suite details

## Deployment notes

Vercel config included (`vercel.json`, `api/index.ts`). On serverless, SQLite is
ephemeral (`/tmp`) and is hydrated from Supabase per cold start — set the
Supabase env vars. A Render single-process deployment avoids multi-instance
concurrency caveats entirely (`render.yaml` provided).
