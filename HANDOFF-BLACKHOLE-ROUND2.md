# HANDOFF — Lumina Umay · Black-Hole Hero Round 2

**Read this whole file before touching anything.** It is written for a fresh
session with zero context. Owner: Claudia (non-technical). Main goal she keeps
restating: **"make this site pretty and functional."** Don't rabbit-hole.

---

## 0. Orientation

| Thing | Value |
|---|---|
| Project root | `C:\LUMINAPROJECT` |
| Client | `src\client` — vanilla HTML/CSS/JS (**no** React/Tailwind/TS on the client) |
| Server | Node/Express/TypeScript + SQLite, serves client statically |
| Dev server | Often already running on **port 3000**, serving files from disk — edits go live on refresh. **NEVER kill it.** |
| Last commits | `7dc8c50` (booking wizard) → `b4a9b7a` (black-hole hero round 1) |
| This handoff covers | Round 2: hero perf optimization, wooden payment button, ivory-scheme review — all currently **UNCOMMITTED** in the working tree |

Design system lives in `DESIGN.md`. Section 8 documents the two owner-approved
exceptions to the ivory rules (the hero, the wooden buttons) — read it so you
don't "fix" them back.

## 1. What was done in Round 2 (all verified visually unless noted)

### 1a. Wooden payment buttons — DONE
- `.submit-pay-btn` in `styles.css`: carved wooden block (tan material gradient
  + CSS grain on a `::before` pseudo-element that survives innerHTML swaps,
  dark-brown `#5c4033` bold text, pill radius, inset highlight shadows,
  resting tilt gated behind `prefers-reduced-motion: no-preference`,
  flatten-on-hover, press compose transform, disabled desaturation).
- Both CTAs use a Feather cart icon (`stroke="currentColor"`); texts:
  `Continuar al Pago Seguro • $150 MXN` (#submit-btn, price label injected)
  and `Apartar y Pagar • $450 MXN` (#call-submit-btn). No "add to cart" text
  remains anywhere.
- Screenshots: `C:\Users\mrric\v2-btn-lectura.png`, `v2-btn-sesion.png`.

### 1b. Ivory scheme review — KEPT, with documented exceptions
The ivory body still works against the dark hero because the hero reads as one
framed picture (gold hairline `.hero-section::after`) rather than a theme.
Navbars were **de-glassed**: solid `var(--paper)`, backdrop-filter removed.
`DESIGN.md` gained **§8 Owner-approved exceptions** — hero + wooden buttons.
Do not re-glass anything; do not add more dark surfaces.

### 1c. Hero GPU/battery optimization — DONE
- **Frame cap**: `maxFps: 30` in both `layoutFor` branches of `app.js`
  (`initCosmicHero`). Verified by instrumenting `draw()`: ~28.5 renders/sec
  vs ~85 uncapped ⇒ **~66% GPU reduction**, visually smooth.
- The cap skips whole rAF ticks; `dt` is measured between RENDERED frames only
  (skip path returns before touching `lastFrame`), so the gas simulation speed
  is identical at any cap — only sampling rate drops. Don't "simplify" this.
- Existing safety nets intact: `prefers-reduced-motion` still-frame,
  IntersectionObserver pause offscreen, context-loss recovery, software-
  renderer fallback, gradient fallback via `data-webgl` attribute.

### 1d. Adaptive-resolution scaler REWRITE ("baseMs") — implemented, see §3 for verification status
Location: `src/client/blackhole.js`, tick() window block (~lines 990–1075),
declarations (~line 733), `set()` and `onRestored()` resets near the end.

Why it exists: under a 30 fps cap a healthy synced GPU lands on whole-vsync
multiples (34.72 ms @144 Hz, 36.36 @165, 40.0 @75), so naive "frame too slow"
classification misfires. Two earlier estimator designs failed adversarial
review: (1) nominal-budget thresholds made step-up unreachable on high-refresh
panels; (2) a learned-vsync estimator got poisoned by slow GPUs' 2-vsync frames
and stepped UP at ~20 fps. The baseMs design eliminates the estimator class by
construction.

The design (current code):
- `emaMs`: EMA of rendered-frame gaps (α=0.1, clamp 250 ms so resume spikes
  can't dominate but sustained slowness still registers).
- Every 650 ms window (after ≥10-frame warmup; inert when `software`,
  `reduced`, or `paused`):
  - `baseMs` = device's own best sustained cadence. Adopted downward instantly;
    drifts up +0.25 ms/window otherwise. First qualifying window seeds it.
  - ABSOLUTE test vs cap interval (33.33 ms capped / 16.7 uncapped):
    miss > ×1.45, hit ≤ ×1.30 (tolerance spans one extra vsync period).
  - RELATIVE test vs self: relMiss if `emaMs > baseMs*1.35`; relative hit if
    `emaMs ≤ baseMs*1.12`.
  - missStreak≥3 (+4 s cooldown) → dynScale −0.1 (floor 0.7);
    hitStreak≥12 (+8 s cooldown) → +0.05 (cap 1.0). Any step drops `baseMs=0`
    and calls `resize(); settle(4);`.
- `baseMs` also reset in `onRestored()` and in `set()` when resolution changes.

## 2. Known open issue: 7 live-E2E failures

`tests/adversarial/m4-slot-static-live-challenger.test.ts`, section 5
"Live Server E2E": 7 tests fail with
`TypeError: Cannot read properties of undefined (reading 'status')` at
`const res = await fetch(...)`. The test boots its OWN server via
`app.listen(0,'127.0.0.1')` (dynamic port), so port 3000 is not involved.

Assessment: almost certainly unrelated to Round 2 (all changes were
static-client files; this suite passed 25/25 earlier in the session before an
unrelated run broke). An agent was dispatched to root-cause it — outcome:

> **[VERIFICATION RESULTS SECTION — see end of file]**

## 3. Verification status of the baseMs rewrite

A verification fleet ran: (a) empirical Node simulation of the exact tick()
logic across refresh rates 60–240 Hz incl. slow-GPU, degradation, recovery,
uncapped, jitter, flap-census, resume-spike scenarios; (b) two independent
adversarial code reviews; (c) every finding re-verified by a skeptic agent
that had to reproduce the causal chain with numbers to confirm it.

> **[VERIFICATION RESULTS SECTION — see end of file]**

## 4. Test pins — DO NOT BREAK

- DOM ids: `#submit-btn`, `#call-submit-btn`, wizard ids `wizard-panel-1/2/3`,
  `day-strip`, `slots-grid` / `slots-container`.
- CSS custom props: `--paper`, `--ink`, `--gold` (and friends) are asserted.
- Price strings `$150/$350/$500/$450` appear in static-test assertions.
- `index.html` must contain NO `/on\w+=/i` inline handlers and no `javascript:` URLs.
- Never kill whatever listens on port 3000.

## 5. Rollback levers (each independent)

1. Remove the cap: delete `maxFps: 30` from both `layoutFor` branches in `app.js`.
2. Freeze adaptive scaling: delete the per-window classification block inside
   tick() — `dynScale` then stays 1 forever (static resolution, still capped).
3. Full revert of Round 2 client work:
   `git checkout b4a9b7a -- src/client`

## 6. Follow-up ideas (optional, owner hasn't asked)

- Idle decay to 15 fps after ~60 s without pointer input (battery).
- `<meta name="theme-color">` dark to blend mobile browser chrome with the hero.
- **Commit the working tree** once §2/§3 results are green — owner has asked
  for commit+push after every previous milestone, but decide with them.

## 7. House rules

- Vanilla stack only — no frameworks, no build step on the client, no new deps.
- Match existing comment style in blackhole.js (dense, explanatory "why").
- If you break something, prefer reverting your step over layering a fix.
