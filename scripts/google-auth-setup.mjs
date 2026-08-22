#!/usr/bin/env node
/**
 * Google Calendar OAuth setup for Claudia (one-time).
 *
 * Prerequisites (done once in Google Cloud Console — see SETUP-TOMORROW.md):
 *   1. Project created + Calendar API enabled
 *   2. OAuth consent screen configured (External, test user = iluminaumay@gmail.com)
 *   3. OAuth Client ID (Web application) with redirect URI:
 *        http://localhost:3333/oauth2callback
 *   4. .env contains GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
 *
 * Run:
 *   node scripts/google-auth-setup.mjs
 *
 * Then: open the printed URL in the browser, sign in as iluminaumay@gmail.com,
 * click Allow. This script captures the code, exchanges it for a refresh
 * token, and prints the exact lines to paste into .env (and Vercel env vars).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// --- Minimal .env loader (no deps) ---
function loadEnv() {
  const p = path.join(ROOT, '.env');
  if (!fs.existsSync(p)) return {};
  const out = {};
  for (const line of fs.readFileSync(p, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const env = { ...loadEnv() };
const clientId = env.GOOGLE_CLIENT_ID;
const clientSecret = env.GOOGLE_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  console.error('❌ GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing from .env.');
  console.error('   Follow SETUP-TOMORROW.md §2 first, then re-run this script.');
  process.exit(1);
}

const REDIRECT_PORT = 3333;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/oauth2callback`;
const SCOPE = 'https://www.googleapis.com/auth/calendar';

const authUrl =
  'https://accounts.google.com/o/oauth2/v2/auth' +
  `?client_id=${encodeURIComponent(clientId)}` +
  `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
  '&response_type=code' +
  `&scope=${encodeURIComponent(SCOPE)}` +
  '&access_type=offline' +
  '&prompt=consent';

console.log('\n🔑 Google Calendar authorization for Lumina Umay\n');
console.log('Opening this URL in your browser (sign in as iluminaumay@gmail.com):\n');
console.log(authUrl + '\n');

// Try to open the browser automatically (best effort).
const openCmd = process.platform === 'win32' ? `start "" "${authUrl}"` : process.platform === 'darwin' ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
import('node:child_process').then(({ exec }) => exec(openCmd, () => {}));

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, REDIRECT_URI);
  if (reqUrl.pathname !== '/oauth2callback') {
    res.writeHead(404).end();
    return;
  }

  const code = reqUrl.searchParams.get('code');
  const error = reqUrl.searchParams.get('error');

  if (error || !code) {
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>❌ Autorización fallida</h1><p>Puedes cerrar esta pestaña.</p>');
    console.error('❌ OAuth error:', error || 'no code received');
    process.exit(1);
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      throw new Error(`Token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
    }

    const tokens = await tokenRes.json();

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>✅ ¡Listo! Autorización completada.</h1><p>Puedes cerrar esta pestaña.</p>');

    console.log('✅ Authorization complete!\n');
    console.log('Paste these lines into .env (and into Vercel → Settings → Environment Variables):\n');
    console.log(`GOOGLE_CALENDAR_ID=iluminaumay@gmail.com`);
    console.log(`GOOGLE_CLIENT_ID=${clientId}`);
    console.log(`GOOGLE_CLIENT_SECRET=${clientSecret}`);
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);

    if (!tokens.refresh_token) {
      console.log('⚠️  No refresh_token returned. Re-run this script (it forces prompt=consent).');
    }

    server.close();
    process.exit(0);
  } catch (err) {
    console.error('❌ Token exchange failed:', err.message);
    res.writeHead(500).end('Token exchange failed — see terminal.');
    process.exit(1);
  }
});

server.listen(REDIRECT_PORT, () => {
  console.log(`⏳ Waiting for Google's redirect on http://localhost:${REDIRECT_PORT}/oauth2callback ...\n`);
});
