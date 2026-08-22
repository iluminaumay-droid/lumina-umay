# 🌅 Setup Morning — Lumina Umay Go-Live Checklist

Everything needed to take the system from "works locally" to "ready for real customers".
Estimated time: ~45–60 minutes. Do the sections in order.

---

## 1. Mercado Pago (~15 min)

1. Sign in at **https://developers.mercadopago.com** with the business MP account
2. **Tu aplicación → Credenciales**
   - Copy the **Access Token** (start with the *test/producción* one you prefer)
   - Paste into `.env` → `MP_ACCESS_TOKEN=`
3. **Tu aplicación → Webhooks**
   - Set notification URL: `https://<your-domain>/api/webhooks/mercadopago`
   - Event to receive: *Pagos* (payments)
   - Copy the **Clave secreta** → paste into `.env` → `MP_WEBHOOK_SECRET=`
4. Test locally afterwards:
   ```
   npm run dev
   ```
   Book a call slot in the browser; MP sandbox/test cards can simulate an approval
   (test card `5031 7557 3453 0604`, any future expiry, any CVV, name `APRO`).

## 2. Google Calendar for Claudia (~20 min, one-time)

Claudia's only step is clicking **"Allow"** once at the end. Everything else is setup.

**Google Cloud Console (https://console.cloud.google.com):**

1. Create a project, e.g. `lumina-umay`
2. **APIs & Services → Library** → enable **Google Calendar API**
3. **APIs & Services → OAuth consent screen**
   - User type: **External** → fill app name/support email
   - Add test user: **iluminaumay@gmail.com**
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Type: **Web application**
   - Authorized redirect URI: `http://localhost:3333/oauth2callback`
   - Copy the Client ID and Client Secret into `.env`:
     ```
     GOOGLE_CLIENT_ID=...
     GOOGLE_CLIENT_SECRET=...
     ```

**Authorize Claudia (her one click):**

5. Run:
   ```
   node scripts/google-auth-setup.mjs
   ```
   The browser opens → sign in as **iluminaumay@gmail.com** → **Allow**
6. The script prints `GOOGLE_REFRESH_TOKEN=...` — paste it into `.env`

**From that moment:**

- Anything Claudia puts in her calendar blocks that time on the website automatically
- Anything she deletes frees it again (site reflects changes within ~1 minute)
- Paid call sessions appear on her calendar with all client details + Meet link
- Fine-tune working hours in `.env`: `SLOT_TEMPLATES`, `WORKDAYS`, buffer, lead time

## 3. Supabase key rotation (~10 min) ⚠️ security follow-up

The service-role key was previously hardcoded in `config.ts` (now removed from code,
but still valid). Rotate it:

1. Supabase dashboard → project → **Settings → API**
2. Click **Rotate** on the `service_role` secret key
3. Put the NEW key in `.env` → `SUPABASE_SERVICE_ROLE_KEY=` (and Vercel env vars)
4. Old copies anywhere else are now dead ✓

## 4. Sync environment variables to Vercel (~10 min)

Vercel Dashboard → Project → Settings → Environment Variables — add/update:

```
MP_ACCESS_TOKEN            MP_WEBHOOK_SECRET
EMAIL_PROVIDER=smtp        SMTP_USER / SMTP_PASS / EMAIL_FROM
CLAUDIA_NOTIFICATION_EMAIL SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
GOOGLE_CALENDAR_ID         GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN
```

Then **Redeploy** so the new env vars take effect.

## 5. Full dress rehearsal (~10 min)

1. `npm run dev`
2. In the site: pick a call slot → fill form → pay with MP **test** card (`APRO`)
3. Verify each link of the chain:
   - [ ] Slot becomes BOOKED and disappears from availability
   - [ ] Webhook accepted (server log shows approval processing)
   - [ ] Customer email arrives at the address typed in the form
   - [ ] Notification arrives at iluminaumay@gmail.com
   - [ ] Event appears in Claudia's Google Calendar with client details + Meet link
4. Also verify calendar filtering: add a busy event over a bookable slot in
   Google Calendar → wait ~1 min → reload site → slot gone ✓

---

## After go-live (not urgent)

- Migrate email sender to Resend for branded `notificaciones@luminaumay.com`
- Decide long-term host (Render single-process vs Vercel+Supabase) — see note on
  serverless concurrency in PROJECT.md
- Rotate the Gmail app password used during testing
