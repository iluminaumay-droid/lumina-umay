# Lumina Umay — Launch Playbook (Single Source of Truth)

This playbook connects the full-stack application in this repository with the operational launch checklist for Claudia, Richard, and Robin.

---

## 1. What Is Ready in Code

- **Full-stack mobile-first web app** (`src/client/` + `src/server/`):
  - **5 service tiers** with server-enforced pricing in MXN:
    - `consulta_rapida` — **Pregunta Rápida ($50 MXN)** — 1 direct question, audio answer via WhatsApp within 24h (also deep-linkable via `/?tier=consulta_rapida` for ads).
    - `1_carta` — **Lectura de 1 Carta ($150 MXN)** — Yes/No reading via WhatsApp audio within 24h.
    - `3_cartas` — **Lectura de 3 Cartas ($350 MXN)** — General spread via WhatsApp audio within 24h.
    - `5_cartas` — **Lectura de 5 Cartas ($500 MXN)** — Deep reading via WhatsApp audio within 24h.
    - `llamada` — **Sesión por Llamada ($450 MXN)** — 30-minute live 1-on-1 call with real-time slot soft-locking and Google Calendar conflict checks.
  - **Real Mercado Pago Checkout Pro + Webhook Verification**: Confirmation never fires before payment; `webhook.routes.ts` verifies HMAC `x-signature`, re-queries Mercado Pago `/v1/payments/:id`, verifies `transaction_amount >= order.amount_mxn` and `MXN` currency, and fulfills atomically.
  - **$450 Live Call Upsell**: Built into both the async confirmation modal (`#btn-upsell-call`) and the customer confirmation email.
  - **Legal Compliance**: Short reflection/non-medical-legal-financial disclaimer on forms, emails, and footer, plus an interactive **Aviso de Privacidad** modal (`#privacy-modal`).
  - **Security Hardening**: No promo marquee banner; promo/test/admin codes and `/api/calendar/feed.ics` are disabled in production unless explicitly set in environment variables.

---

## 2. Hosting Setup (Single-Process: Render or Railway)

`render.yaml` is preconfigured for single-process Node 22 hosting (`npm install && npm run build` → `npm start`).

### Required Environment Variables in Render / Railway

| Variable | Value / Notes |
|---|---|
| `NODE_VERSION` | `22` |
| `NODE_ENV` | `production` |
| `MP_ACCESS_TOKEN` | Mercado Pago `TEST-...` (for rehearsal) or `APP_USR-...` (live) |
| `MP_WEBHOOK_SECRET` | Clave secreta from Mercado Pago → Tu aplicación → Webhooks (`https://<your-domain>/api/webhooks/mercadopago`, event: `Pagos`) |
| `EMAIL_PROVIDER` | `brevo` (recommended free 300/day) or `smtp` / `resend` |
| `EMAIL_FROM` | `Lumina Umay <iluminaumay@gmail.com>` (verified sender in Brevo) |
| `BREVO_API_KEY` | API key from Brevo → SMTP & API |
| `CLAUDIA_NOTIFICATION_EMAIL` | `claudiamjw187@gmail.com` |
| `SUPPORT_WHATSAPP` | `+52 870 171 3372` |
| `SUPPORT_EMAIL` | `iluminaumay@gmail.com` |
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | **Rotated** `service_role` key from Supabase → Settings → API |
| `AVAILABILITY_ENGINE` | `on` |
| `GOOGLE_CALENDAR_ID` | `iluminaumay@gmail.com` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REFRESH_TOKEN` | From `node scripts/google-auth-setup.mjs` (one-time Claudia click) |
| `ADMIN_SLOT_CODE` | Secret owner code for hiding/restoring slots on Sesión screen |
| `CALENDAR_FEED_TOKEN` | Random secret string for `/api/calendar/feed.ics?token=...` |
| `WELCOME_PROMO_ENABLED` | `0` (keep `0` unless running a welcome promo campaign) |
| `PROMO_FREE_CODES` | Leave empty in production (set temporarily only for live test codes) |
| `PROMO_IP_SALT` | Random 32+ char string if `WELCOME_PROMO_ENABLED=1` |

> **SQLite Persistence Note:** On Render Free Tier, local disk resets on sleep/redeploy — `src/server/index.ts` automatically hydrates SQLite from Supabase on startup (`hydrateFromSupabase`). If you upgrade to a paid Render disk mounted at `/var/data`, set `DB_PATH=/var/data/lumina_umay.sqlite`.

### Required Supabase SQL Migration (Run Once in Supabase SQL Editor)

If your Supabase project already has an `orders` table from earlier setup, run this so `$50 MXN` (`consulta_rapida`) orders and `promo_redemptions` sync cleanly:

```sql
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_tier_id_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_tier_id_check
  CHECK (tier_id IN ('consulta_rapida', '1_carta', '3_cartas', '5_cartas', 'call_session', 'llamada'));

CREATE TABLE IF NOT EXISTS promo_redemptions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT NOT NULL,
  order_id TEXT,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 3. End-to-End Smoke Test Checklist (Before Any Ad Spend)

1. **Mercado Pago Fee Check ($50 MXN)**: Check Mercado Pago Mexico's current per-transaction fee (`~3.49% + $4 MXN + IVA` or similar depending on payout delay) on a $50 MXN charge so Robin/Claudia know the exact net margin per entry reading.
2. **Test Payment (Sandbox)**: With `TEST-...` token, complete a `$50 MXN` booking and verify:
   - Order transitions from `pending` → `APPROVED` via webhook (not before).
   - Confirmation email arrives at customer inbox with Claudia's WhatsApp (`+52 870 171 3372`) and the `$450` call upsell.
   - Claudia receives the notification email with the client's name, WhatsApp number, birthdate, question, and ChatGPT prompt.
3. **Live $50 MXN Test & Mobile Check**:
   - Flip `MP_ACCESS_TOKEN` to production (`APP_USR-...`), redeploy.
   - Run a real `$50 MXN` order from **iPhone Safari** and **Android Chrome** (plus 1 friendly test client).
   - Verify the confirmation modal, email delivery, and Mercado Pago dashboard receipt.

---

## 4. Meta Ads & Organic Launch Notes

- **Direct Ad Landing URL for the $50 MXN Hook**: Point Meta ads straight to:
  - `https://<your-domain>/?tier=consulta_rapida`
  - The app automatically opens the **Lecturas de Tarot** form with **Pregunta Rápida ($50 MXN)** pre-selected.
- **Unit Economics Check (Robin)**: At $50 MXN gross (minus Mercado Pago fees), the entry reading is a paid tripwire that filters out freebie-seekers; the core profit comes from upselling clients into the **$450 MXN 30-min Live Call** or **$350 / $500 MXN** deeper readings.
- **Claudia Action Items (Non-Code)**:
  - Confirm WhatsApp Business on `+52 870 171 3372`.
  - Confirm Facebook Page + Instagram account setup.
  - Define exact deliverable rules for the $50 MXN reading (e.g., 1-2 minute WhatsApp voice note, 1 concrete question) and daily reading capacity.
  - Collect 5–10 initial readings from friends/contacts with permission to quote testimonials.
  - Check terms on her previous platform before migrating existing clients.

---

## 5. Order & Payment Tracking Sheet (Google Sheets)

Create a Google Sheet with these columns to track fulfillment alongside Mercado Pago notifications:

| Fecha | Orden ID | Cliente | WhatsApp | Servicio | Monto MXN | Estado Pago (MP) | Entregado | Notas |
|---|---|---|---|---|---|---|---|---|
| 2026-12-10 | `ord_...` | Sofía Pérez | +52 55... | Pregunta Rápida | 50 | Aprobado | Sí | Enviado audio 14:20 |

> **Rule:** Claudia always confirms the payment notification in Mercado Pago (or her `[Lumina Umay] Nueva Consulta Pagada` email) before recording and sending the reading.

---

## 6. Ready-to-Use WhatsApp Scripts (Mexican Spanish)

### A. Entrega de Lectura en Audio ($50 / $150 / $350 / $500)
> ¡Hola [Nombre]! Soy Claudia de Lumina Umay ✨ Muchas gracias por tu confianza. Aquí te envío el audio con tu lectura personalizada sobre tu consulta (#[Orden ID]). Escúchalo con calma en un momento tranquilo. Con luz y gratitud 🙏

### B. Seguimiento + Upsell a Llamada ($450 MXN) (enviar 24–48 hrs después)
> ¡Hola [Nombre]! Espero que el audio de tu lectura te haya dado mucha claridad 🌙 Si sientes que quedaron detalles por explorar o te gustaría que veamos tu situación más a fondo con preguntas ilimitadas en tiempo real, tengo espacios disponibles esta semana para una Sesión en Vivo de 30 minutos ($450 MXN). Puedes ver mis horarios disponibles aquí: https://<tu-dominio>/?tier=llamada ✨

### C. Invitación a Testimonio (solo si el cliente responde feliz)
> ¡Qué alegría saber que te resonó tanto! 💜 Como estoy abriendo este nuevo espacio de Lumina Umay, ¿me darías permiso de compartir tu comentario (con tus iniciales o primer nombre) para ayudar a otras personas que buscan guía? ¡Mil gracias!

### D. Re-contacto para Clientes Recurrentes (2–4 semanas después)
> ¡Hola [Nombre]! Te saluda Claudia de Lumina Umay ✨ Espero que estés muy bien. Quería saber cómo han evolucionado las cosas desde tu última lectura. Cuando sientas que necesitas una nueva guía o claridad para el siguiente paso, aquí estoy para ti: https://<tu-dominio> 🌙
