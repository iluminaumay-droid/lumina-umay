/**
 * Gmail delivery probe — run from the project root:
 *
 *   node scripts/probe-email.cjs [recipient]
 *
 * Sends ONE real email through the SMTP credentials in .env and reports the
 * raw server verdict. Use it to answer "is the mailbox healthy right now?":
 *   ACCEPTED 250 ...  → Gmail took the message; watch the recipient's inbox
 *                       (and spam) for arrival latency.
 *   REJECTED 550 5.4.5 → daily sending quota exhausted; wait for the rolling
 *                        24h window or migrate EMAIL_PROVIDER off Gmail.
 *   REJECTED 421/4.7.x → burst throttling; slow down and retry later.
 *
 * Never prints credentials. Defaults the recipient to SMTP_USER itself.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const nodemailer = require('nodemailer');

(async () => {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    console.log('SKIP — SMTP_USER/SMTP_PASS not set in .env; nothing to probe.');
    process.exit(0);
  }

  const to = process.argv[2] || user;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: { user, pass },
  });

  const t0 = Date.now();
  try {
    const info = await transporter.sendMail({
      from: process.env.EMAIL_FROM || `Lumina Umay <${user}>`,
      to,
      subject: '[Prueba interna] Sonda de entrega — Lumina Umay',
      text:
        `Sonda enviada ${new Date().toISOString()}.\n` +
        'Si este mensaje llega con horas de retraso, Gmail esta estrangulando la cuenta ' +
        '(cola de envio). Si nunca llega, revisa la respuesta del servidor en la terminal.',
    });
    console.log(`ACCEPTED in ${Date.now() - t0}ms — ${info.response}`);
    console.log(`Watch ${to} (inbox AND spam) and note how long arrival takes.`);
  } catch (err) {
    console.log(`REJECTED after ${Date.now() - t0}ms — code=${err.code || 'n/a'} response=${err.response || err.message}`);
  }
})();
