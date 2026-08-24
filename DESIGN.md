# LUMINA UMAY — Design System v3.5 · "Obsidian Sanctuary"

> One unified identity: deep obsidian night, luminous parchment typography, antique-gold engraved
> ornamentation, celestial ruby for the live-session accent. Editorial print aesthetic in deep cosmic tones.
> Mysticism comes from line-art, relativistic physics, and typography.

## 0. Anti-Trope Rules

- **No glassmorphism** — no backdrop-blur panels, no translucent surfaces.
- **No garish neon / aurora blobs.**
- **No emojis anywhere** — icons are thin-stroke inline SVGs (`stroke-width 1.4–1.8`, `currentColor`); `✦` is permitted as a typographic ornament only.
- **No phone numbers in the UI** — contact details are revealed exclusively in the post-payment confirmation email.

## 1. Color Tokens

| Token | Value | Use |
|---|---|---|
| `--paper` | `#090a0d` | Page base (obsidian night) |
| `--paper-raised` | `#12151b` | Cards & raised surfaces |
| `--paper-deep` | `#181c24` | Wells, segmented-control track |
| `--ink` | `#e4dfd7` | Body text, parchment controls |
| `--ink-strong` | `#fdfbf7` | Headings, active states |
| `--gold` | `#d4af37` | Luminous accent text, active chips, quotes |
| `--gold-ornament` | `#b8922e` | Decorative lines & SVG ornaments |
| `--wine` | `#d9655d` | Featured/live-session accent, required stars, error/destructive hints |
| `--wine-soft` | `#2c1616` | Live-session banner wash |

Rules: buttons are solid ink with paper text (never gradients). Gold text must
use `--gold`, never `--gold-ornament`. Wine marks everything "live/en vivo".

## 2. Typography

- Display serif: **Libre Caslon Text** (400 / 700 + italics) — hero, titles,
  prices, quotes. It ships ONLY weights 400 and 700: never declare 500/600 on
  serif text (browsers synthesize fake bold). Large display sizes use 400;
  smaller titles use 700.
- UI sans: **Archivo** (300–700) — controls, body, labels, buttons.
- Chosen deliberately against the AI-default pairings (Cormorant Garamond,
  Playfair Display, Jost/Poppins): Caslon carries antique-print DNA that fits
  the parchment identity without reading as generated.
- Hero title `clamp(46…82px)` uppercase, tracked; section titles `clamp(30…46px)`;
  `text-wrap: balance` on headings; `tabular-nums` on all prices/times.
- Subtitle & blessing are italic Caslon in solid `--gold` (no gradient text).

## 3. Surface & Structure

- One layer per section: content sits directly on paper — no card-in-card.
- Services render as an editorial **index list** — full-width rows separated by
  hairlines (menu style), not a card grid. The live-session row carries wine
  accents (price + action link).
- Cards where cards remain (forms, FAQ, profile): `--paper-raised`, hairline
  border `var(--line)` (`rgba(212,175,55,.14)`), radius lg 20, single soft shadow.
- Desktop nav is plain tracked-out text links with an animated gold underline;
  no pill container, no filled active pill.
- Asymmetric hero: left-aligned text block max-width 680px; large engraved
  crescent line-art (dashed orbit + diamond stars) floats right at ≥1260px.
- Page texture: 3% monochrome grain + a faint gold wash at top edge.
- Radii: sm 8 · md 14 · lg 20 · pill reserved for badges only.

## 4. Motion

- Easing `--ease-spring cubic-bezier(.16,1,.3,1)`; durations 150–300ms.
- Hero children rise+fade staggered (60ms steps); modal pops on open;
  FAQ chevron rotates; slot chips lift on hover and pop when selected.
- All animation wrapped in `prefers-reduced-motion: no-preference`; global
  kill-switch for reduce users; JS smooth-scroll degrades to instant.

## 5. Interaction States

- `:focus-visible`: 2px solid ink ring, 3px offset, on every button/link/role=button.
- Inputs: gold border focus + `0 0 0 3px rgba(212,175,55,.18)` ring.
- Hover = lift/border-deepen, never color-only. Active = scale(.98).
- Mobile feel (non-negotiable): form controls ≥16px so iOS never
  auto-zooms into a field; no nested scroll traps (`overscroll-behavior:
  contain`, slot grid unclamped on phones); tab bar honors
  `env(safe-area-inset-bottom)` (requires `viewport-fit=cover`);
  brand-tinted `-webkit-tap-highlight-color`; `100dvh` shells.
- The brand mark is `src/client/images/logo.svg` (obsidian medallion · gold
  orbit · radiant crescent cradling a star) — never reintroduce raster logos.

## 6. Accessibility Invariants

1. Zoom never disabled; keyboard-operable everything; real `<button>`s.
2. Decorative SVGs carry `aria-hidden="true"`.
3. AA contrast everywhere (gold small-text token is AA-calibrated).
4. Images declare intrinsic dimensions; `color-scheme: dark` (form controls,
   scrollbars and browser chrome render on the obsidian side).

## 7. Don't

- No new fonts, frameworks, libraries, stock photos, or emoji glyphs.
- No glassmorphism, no neon accents, no gradient headings, no extra surface
  colors beyond the tokens in §1.

## 8. Owner-approved signatures (2026-08)

Two deliberate departures from flat-token minimalism, signed off by the owner:

- **The hero** (`index.html` + `blackhole.js`): a full-bleed WebGL black-hole
  render on deep space. Darkness, glow, and motion ARE the point — the page's
  obsidian base exists to carry it. Performance guardrails: frame cap
  (`maxFps: 30`) with an idle throttle to ~15 fps after 30 s without input,
  adaptive resolution scaler (`baseMs` design), `prefers-reduced-motion`
  still-frame, IntersectionObserver pause when scrolled away.
- **The payment buttons** (`.submit-pay-btn` in `styles.css`): a carved
  wooden block — tan material gradient + CSS grain pseudo-element, dark-brown
  text — on the two conversion CTAs only. It is a textured *material*
  evoking a tarot-shop counter, not decorative gradient chrome.

Everything else stays on the §1 tokens: parchment type on obsidian, gold for
luminous accents, ruby only for live-session marks.
