# LUMINA UMAY — Design System v2 · "Ethereal Glass"

> One identity, applied everywhere: a nocturnal obsidian sanctuary with teal aurora
> light and champagne-gold accents. Mystical, but quiet and premium — never busy.

## 1. Color Tokens

| Token | Value | Use |
|---|---|---|
| `--bg-obsidian` | `#081414` | Page base |
| `--bg-surface` | `rgba(18,38,38,.72)` | Glass cards |
| `--lumina-teal` | `#4BBFBF` | Primary action / links / focus |
| `--lumina-teal-hover` | `#5cd0d0` | Primary hover |
| `--lumina-gold` | `#d4af37` | Sacred accent ONLY (badges, quotes, dividers) |
| `--lumina-gold-light` | `#e8d082` | Gradient end for gold text |
| `--text-primary` | `#fbf8f2` | Body text (AA on base ✓) |
| `--text-secondary` | `72% cream` | Supporting copy |
| `--border-subtle` | `white 8%` | Card hairlines |

**Rules:** gold is an accent, never body text and never large fills.
One aurora glow per viewport region, max 2 simultaneous glows visible.
All teal tints on dark must clear AA for their size (small text uses `--lumina-teal` only ≥14px/500).

## 2. Typography

- Display: **Cormorant Garamond** — hero, section titles, prices of ceremony. Light weights, generous letter-spacing on uppercase.
- UI: **Jost** — everything interactive & informational.
- Scale: hero `clamp(44px…76px)` → section `clamp(30px…46px)` → card title 26px → body 15px → caption 12–13px.
- Headings get `text-wrap: balance`. Prices & times get `font-variant-numeric: tabular-nums`.
- Gold gradient text reserved for exactly two places: hero subtitle italic + footer blessing.

## 3. Surface & Depth

- Cards: glass (`--bg-surface` + blur 20px) + **top inner highlight** `inset 0 1px rgba(255,255,255,.06)` + layered shadow.
- Featured card: gradient border (gold → transparent) via pseudo-element; others teal-tinted on hover only.
- Decorative `.card-glow` / `.service-box-glow` = radial aurora blooms behind cards (teal, blur, slow breathe). Purely decorative, `aria-hidden`.
- Page texture: ultra-subtle SVG grain overlay at ~3% opacity to kill flat-gradient banding.
- Radii: sm 10 · md 16 · lg 24 · pill ∞ (unchanged).

## 4. Motion

- Easing: `--ease-spring cubic-bezier(.16,1,.3,1)` everywhere; durations 150–300ms (hero entrance up to 700ms stagger).
- Animate **only** `transform` and `opacity` (+ blur/backdrop-filter where already present).
- Hero children enter with staggered rise+fade (60ms steps).
- Card frame idle float: 6s gentle y-drift. Service icon: slight lift on parent hover.
- FAQ chevron rotates (existing). Slot chip selection pops via scale.
- **Every animation sits under `@media (prefers-reduced-motion: reduce)` kill-switch**;
  JS smooth-scroll degrades to instant jump when reduced motion is set.

## 5. Interaction States

- `:focus-visible` global: 2px teal ring + 2px offset, on EVERY interactive element (nav items, tabs, chips, inputs, links, buttons).
- Hover = lift/brighten (never color-only). Active = `scale(.98)` press.
- Inputs: focus ring glow `0 0 0 3px teal 20%` + border teal (existing, kept consistent).
- Selected slot chip: teal fill + dark text + soft glow (kept), plus scale pulse.

## 6. Accessibility Invariants

1. Zoom never disabled (viewport meta clean).
2. Every click-target operable by keyboard (Enter/Space); slot chips are real buttons with `aria-pressed`.
3. Decorative glyphs/icons carry `aria-hidden="true"`.
4. Contrast ≥ AA; `color-scheme: dark`; `theme-color` matches true page base.
5. Images declare intrinsic dimensions (CLS-safe).

## 7. Don't

- No new fonts, frameworks, or libraries.
- No emoji upgrades to illustrations — current glyph system stays.
- No payment-flow behavior changes (Mercado Pago work is out of scope by design).
- No mixed aesthetics: this is the ONE identity for every screen.
