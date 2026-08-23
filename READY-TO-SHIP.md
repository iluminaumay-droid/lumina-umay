# 🚢 READY TO SHIP — Lumina Umay

Ordered path from current state to a fully functional, live booking service.
Owners: **[YOU]** = needs your login/click · **[ME]** = Claude does it · **[CLAUDIA]** = her one interaction.
Estimated total: ~60–75 minutes of active work.

---

## Phase 0 — Design system finalized ✅ (done 2026-08-23)

- [x] V3 "Ivory Sanctuary": ivory/ink/gold palette, no AI-slop tells
- [x] Libre Caslon Text + Archivo typography (no default AI fonts)
- [x] Services as editorial index list; plain-text nav with gold underline
- [x] Zero emojis on site (SVG line-art only); zero phone numbers in UI
- [x] Emails rebranded to match; **phone number added to customer confirmation email only**
- Follow-up (optional, needs Claudia): one real atmospheric photo for the home hero

## Phase 1 — Supabase key rotation 🔐 [YOU → ME] (~10 min)

Security item — do this first, it is independent of everything else.

1. [YOU] Supabase dashboard → Settings → API → **Rotate** `service_role` key
2. [ME] Put new key into `.env` (`SUPABASE_SERVICE_ROLE_KEY=`)
3. [ME] Boot server, confirm clean start against rotated key
4. [YOU] Same new key goes to Vercel in Phase 4

## Phase 2 — Mercado Pago credentials 💳 [YOU → ME] (~15 min)

1. [YOU] developers.mercadopago.com → Tu aplicación → Credenciales
   - Copy **Access Token** (start with TEST)
2. [YOU] Webhooks → notification URL `https://<your-domain>/api/webhooks/mercadopago`,
   event *Pagos* → copy **Clave secreta**
3. [ME] Wire both into `.env` (`MP_ACCESS_TOKEN=`, `MP_WEBHOOK_SECRET=`)
4. ⚠️ Webhook URL needs the FINAL public domain — if not decided yet, use the
   Vercel URL for now and update at launch

## Phase 3 — Google Calendar OAuth 📅 [YOU + CLAUDIA] (~20 min, one-time)

1. [YOU] console.cloud.google.com → project `lumina-umay` → enable Calendar API
2. [YOU] OAuth consent screen (External, add test user `iluminaumay@gmail.com`)
3. [YOU] Create OAuth client ID (Web app, redirect `http://localhost:3333/oauth2callback`)
4. [ME→YOU] Run `! node scripts/google-auth-setup.mjs` here so output lands in chat
5. [CLAUDIA] Browser opens → sign in `iluminaumay@gmail.com` → **Allow** (her only step)
6. [ME] Paste printed `GOOGLE_REFRESH_TOKEN=` into `.env`

From then on her calendar IS the availability engine (busy = blocked, ~1 min sync).

## Phase 4 — Sync env vars to Vercel ☁️ [YOU → ME] (~10 min)

1. [YOU] Vercel → Project → Settings → Environment Variables — add/update:
   `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `SUPABASE_*`, `GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN`,
   `GOOGLE_CALENDAR_ID`, `EMAIL_PROVIDER=smtp`, `SMTP_USER/PASS`, `EMAIL_FROM`,
   `CLAUDIA_NOTIFICATION_EMAIL`
2. [ME] Trigger redeploy; watch logs come up healthy

## Phase 5 — Full dress rehearsal 🎭 [ME driving, YOU watching inboxes] (~10 min)

`npm run dev` locally, then I drive the real UI end-to-end with the MP test card
(`5031 7557 3453 0604`, any future expiry/CVV, name `APRO`):

- [ ] Slot picker loads real slots from Claudia's calendar busy-times
- [ ] Selecting a slot soft-locks it; lock banner appears; slot vanishes for others
- [ ] Payment redirects to MP checkout; approval webhook accepted (server log)
- [ ] Slot flips to BOOKED and disappears from availability
- [ ] Customer email arrives → **contains the contact phone (+52 870 171 3372)** ← new business rule
- [ ] Claudia notification arrives with full client details
- [ ] Calendar event appears with client details + Meet link
- [ ] Async reading flow (1-carta) also verified with second test payment
- [ ] Site still shows ZERO phone numbers anywhere (verify after emails land)

## Phase 6 — Launch-day switches 🚀 [YOU → ME]

1. [YOU] Flip MP Access Token from TEST to **producción** in `.env` + Vercel
2. [YOU/ME] Confirm webhook URL points at the final domain (not localhost/ngrok)
3. [ME] Redeploy → one REAL small live payment smoke test → refund/cancel as needed
4. [YOU] Decide final custom domain + HTTPS

## Post-launch backlog (not urgent)

- [ ] Replace `contacto@luminaumay.com` placeholder in email footers with the real monitored inbox (currently `iluminaumay@gmail.com`) or register the domain mailbox
- [ ] Migrate email sender to Resend for branded `notificaciones@luminaumay.com`
- [ ] Decide long-term host (Render single-process vs Vercel+Supabase) — see PROJECT.md concurrency note
- [ ] Rotate the Gmail app password used during testing
- [ ] Optional: git-history scrub of the old Supabase key (rotation already neutralized it)
