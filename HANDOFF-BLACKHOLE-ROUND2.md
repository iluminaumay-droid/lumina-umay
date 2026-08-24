# HANDOFF — Lumina Umay · Round 3 (2026-08-23)

**Read this whole file before touching anything.** Owner: Claudia (non-technical).
Main goal she keeps restating: **"make this site pretty and functional."**

## 0. Orientation

| Thing | Value |
|---|---|
| Project root | `C:\LUMINAPROJECT` |
| Client | `src\client` — vanilla HTML/CSS/JS (**no** React/Tailwind/TS on the client) |
| Server | Node/Express/TypeScript + `node:sqlite`, serves client statically |
| Dev server | Start with `npx tsx src/server/index.ts` (port 3000). **NEVER kill a server you didn't start** — check `netstat -ano | findstr :3000` first. |
| Design system | `DESIGN.md` v3.5 **"Obsidian Sanctuary"** — dark obsidian/parchment/gold/ruby. The 2026-08-23 ivory→dark conversion is COMPLETE (commit `64c4bc6`). Don't reintroduce light surfaces. |

## 1. What shipped in Round 3

Commits `64c4bc6` + `b57b90c` (34+ files):

1. **Obsidian Sanctuary v3.5 complete** — theme-color/status-bar meta fixed,
   `--ink-muted` recalibrated to AA on dark (#7d8883), all ivory-era comments
   and DESIGN.md remnants synced.
2. **45→30 minute sweep finished everywhere** (client, server types, email
   fixtures, test seeds). Slots are 30 min end-to-end; availability engine
   prunes legacy rows automatically within ~60 s of deploy.
3. **Promo codes** (`src/server/services/promo.service.ts`, enforced server-side):
   - `WELCOME` — any reading free for first 50 bookings (`WELCOME_MAX_REDEMPTIONS`),
     one per IP (salted SHA-256 hash; X-Forwarded-For is spoofable — accepted risk).
     Redemptions mirror to Supabase and hydrate at boot so caps survive cold starts.
   - `RICHARDTEST2004` — unlimited free bookings for live testing.
   - `CLAUDIAREMOVE7207` — owner key (`ADMIN_SLOT_CODE`), NOT a discount: typed
     into either promo field it unlocks owner mode on the Sesión screen
     (dashed-red chips with ✕; tap = remove from public availability via
     `POST /api/slots/:id/remove`; sets status 'cancelled', which blocks the
     availability engine from regenerating it; BOOKED slots are refused).
   - Free orders never touch Mercado Pago: approved + fulfilled inline,
     amount stays at list price (CHECK constraint), code stored in `notes`
     as `promo:CODE`. Emails branch on that marker ("código aplicado", not
     "total pagado").
   - Kill switch: env `PROMO_CODES_OFF=1` disables WELCOME/RICHARDTEST2004
     (admin key always works).
4. **Hero perf guardrails verified** (from Round 2, intact): `maxFps:30` cap +
   idle throttle (~15 fps after 30 s idle) + baseMs adaptive resolution scaler +
   reduced-motion still-frame + IntersectionObserver pause + context-loss recovery.
5. **Wooden payment buttons** (`.submit-pay-btn`) verified visually — do not flatten.
6. **E2E failures root-caused & closed**: the old "7 live-E2E failures" were
   cross-test-file `global.fetch` poisoning (email tests assigned a bare
   `vi.fn()` to global fetch; `vi.restoreAllMocks()` left an empty stub).
   Fixed in the working tree and committed; suite is green.

## 2. Verification status (2026-08-23 evening)

- `npx vitest run` → **16 files / 256 tests, ALL PASSING**, incl. new
  `tests/unit/promo.service.test.ts` (10 tests). `npx tsc --noEmit` clean.
- Live API smoke (isolated DB + console email): 9/9 checks passed — 252 slots
  all exactly 30-min windows, promo matrix correct, free checkout returns
  `free:true` with no MP redirect, per-IP guard fires, admin remove works,
  emails logged not sent.
- Adversarial fleet findings were fixed in `b57b90c` (submit-time promo codes,
  durable cap persistence, lock release on failed free orders, honest $0 copy,
  calendar writes gated behind `availabilityEnabled`).

## 3. Test pins — DO NOT BREAK

- DOM ids: `#submit-btn`, `#call-submit-btn`, wizard ids `wizard-panel-1/2/3`,
  `day-strip`, `slots-grid`/`slots-container`. New ids added: `promo-input-*`,
  `promo-hint-*`, `call-btn-price-label`, `sesion-price-chip`,
  `async-modal-title`, `call-modal-title`.
- CSS custom props `--paper/--ink/--gold` asserted by static tests.
- Price strings `$150/$350/$500/$450` asserted.
- No `/on\w+=/i` inline handlers, no `javascript:` URLs, no `innerHTML=` with
  order data (XSS pin).
- Unknown `/api/*` must stay JSON 404; `/api/health` shape pinned.

## 4. Known limitations / next steps

- **Deploy**: commits are LOCAL ONLY until pushed. Production = Vercel building
  from GitHub — push + redeploy for any of this to go live.
- Supabase needs a `promo_redemptions` table (code TEXT, order_id TEXT,
  ip_hash TEXT, created_at TIMESTAMPTZ) or redemption mirroring logs warnings;
  hydration then makes the WELCOME cap global across instances.
- X-Forwarded-For spoofing can multiply WELCOME uses across IPs; fine for a
  50-use campaign, add rate limiting if it's ever abused.
- Email copy for OVERBOOKED orders still says payment language in edge cases
  (webhook path pre-existing); low priority.
- Rollback levers: promo system = revert `64c4bc6`/`b57b90c` server files or
  set `PROMO_CODES_OFF=1`; hero perf = see Round 2 notes in git history.

## 5. House rules

- Vanilla stack only — no frameworks, no build step on the client, no new deps.
- Match existing comment style in blackhole.js (dense, explanatory "why").
- If you break something, prefer reverting your step over layering a fix.
