'use strict';

/**
 * imap-check.cjs — read-only Gmail IMAP forensics for Lumina Umay.
 *
 * Answers the question: did this account ever actually SEND the order emails?
 * Speaks minimal IMAP over implicit TLS (node core `tls` only, no npm installs)
 * against imap.gmail.com:993 using SMTP_USER / SMTP_PASS (app password) loaded
 * from the repo-root .env via dotenv.
 *
 * What it does (strictly read-only — no STORE / EXPUNGE / APPEND; BODY.PEEK so
 * even the \Seen flag is left untouched):
 *   1. LOGIN
 *   2. LIST "" "*"            -> discover mailboxes by \Sent / \All attributes
 *                                (folder display names may be localized)
 *   3. SELECT Sent (+ All Mail if present), UID SEARCH SINCE <yesterday>
 *   4. UID FETCH ... INTERNALDATE + headers (FROM TO SUBJECT DATE) for every hit
 *   5. Same for INBOX, capped to the newest N UIDs (bounce detection)
 *
 * Output: compact JSON on stdout + pretty JSON saved next to this script as
 * imap-check-last-run.json. Credentials are NEVER written anywhere.
 *
 * Exit codes: 0 ok · 1 error · 2 LOGIN rejected by server (IMAP disabled /
 *             bad scope) — server text included verbatim in that case.
 *
 * Usage: node scripts/imap-check.cjs
 */

const fs = require('fs');
const path = require('path');
const tls = require('tls');

const HOST = 'imap.gmail.com';
const PORT = 993;
const CMD_TIMEOUT_MS = 25000;          // hard per-command socket timeout
const MAX_INBOX_FETCH = 30;            // newest INBOX UIDs to fetch
const DAYS_BACK_FOR_SEARCH = 1;        // "SINCE yesterday"

// Sentinels wrapping inlined IMAP literals inside a reconstructed record line.
// Uses control chars so they can never collide with real header content.
const LIT_OPEN = '\x01LIT\x01';
const LIT_CLOSE = '\x01ENDLIT\x01';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ------------------------------------------------------------------ env ----

function loadCredentials() {
  const envPath = path.resolve(__dirname, '..', '.env');
  let raw = {};
  try {
    // Prefer real dotenv when it is installed (it is, in this repo).
    const dotenv = require('dotenv');
    const cfg = dotenv.config({ path: envPath });
    if (cfg && cfg.parsed) raw = cfg.parsed;
  } catch (_e) {
    // Fallback: tiny built-in .env parser with the semantics we need.
    const txt = fs.readFileSync(envPath, 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      raw[m[1]] = v;
    }
  }
  const user = process.env.SMTP_USER || raw.SMTP_USER;
  const pass = process.env.SMTP_PASS || raw.SMTP_PASS;
  if (!user || !pass) {
    fail({
      fatal: 'MISSING_CREDENTIALS',
      detail: 'SMTP_USER / SMTP_PASS not found in ' + envPath,
    }, 1);
  }
  return { user, pass };
}

function fail(obj, code) {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exit(code == null ? 1 : code);
}

// --------------------------------------------------------------- helpers ---

function maskEmail(email) {
  const at = String(email).indexOf('@');
  if (at <= 0) return '***';
  return email[0] + '***' + email.slice(at);
}

function quoteImap(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function imapSinceDate(daysBack) {
  const d = new Date(Date.now() - daysBack * 86400000);
  return String(d.getUTCDate()).padStart(2, '0') + '-' +
    MONTHS[d.getUTCMonth()] + '-' + d.getUTCFullYear();
}

/** Decode RFC 2047 encoded-words (=?utf-8?B?...?= / =?utf-8?Q?...?=). */
function decodeMimeWords(s) {
  let out = String(s || '');
  try {
    out = out.replace(/=\?[^?]+\?[bB]\?([^?]*)\?=/g, (_m, body) => {
      try { return Buffer.from(body, 'base64').toString('utf8'); }
      catch (_) { return _m; }
    });
    out = out.replace(/=\?[^?]+\?[qQ]\?([^?]*)\?=/g, (_m, body) => {
      try {
        const bytes = [];
        const unq = body.replace(/_/g, ' ');
        for (let i = 0; i < unq.length; i++) {
          if (unq[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unq.slice(i + 1, i + 3))) {
            bytes.push(parseInt(unq.slice(i + 1, i + 3), 16));
            i += 2;
          } else {
            bytes.push(unq.charCodeAt(i) & 0xff);
          }
        }
        return Buffer.from(bytes).toString('utf8');
      } catch (_) { return _m; }
    });
  } catch (_) { /* keep raw */ }
  return out.trim();
}

/** Parse a raw header block into a lowercased-key object (folds joined). */
function parseHeaders(block) {
  const out = {};
  let cur = null;
  for (const line of String(block || '').split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && cur != null) { out[cur] += ' ' + line.trim(); continue; }
    const m = line.match(/^([A-Za-z0-9-]+):\s?(.*)$/);
    if (m) { cur = m[1].toLowerCase(); out[cur] = m[2]; }
  }
  return out;
}

// ------------------------------------------------------------ imap client --

class ImapClient {
  constructor() {
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.recAccum = '';          // partial logical record spanning a literal
    this.seq = 0;
    this.pending = null;         // { tag, resolve, reject, timer, records }
    this.greetWaiter = null;
    this.connRejecter = null;
    this.closing = false;
    this.prelog = [];            // untagged records outside any command
  }

  connect() {
    return new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        reject(new Error('timeout waiting for TLS connection / greeting'));
        this._teardown();
      }, CMD_TIMEOUT_MS);

      this.greetWaiter = (rec) => { clearTimeout(guard); resolve(rec); };
      this.connRejecter = (e) => { clearTimeout(guard); reject(e); };

      this.sock = tls.connect({
        host: HOST,
        port: PORT,
        servername: HOST,
        rejectUnauthorized: true,
      }, () => { /* TLS handshake complete; greeting follows */ });

      this.sock.setNoDelay(true);
      this.sock.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        this._drain();
      });
      this.sock.on('error', (e) => this._fatal(e));
      this.sock.on('close', () => {
        if (!this.closing) this._fatal(new Error('connection closed by server'));
      });
    });
  }

  _teardown() {
    this.closing = true;
    try { if (this.sock) this.sock.destroy(); } catch (_) { /* ignore */ }
  }

  _fatal(e) {
    const p = this.pending;
    if (p) {
      clearTimeout(p.timer);
      this.pending = null;
      p.reject(e);
      return;
    }
    if (this.connRejecter) {
      const r = this.connRejecter;
      this.connRejecter = null;
      r(e);
    }
    // otherwise: stray event after clean shutdown — ignore
  }

  /**
   * Byte-accurate line reader that understands IMAP literals: a line ending
   * in {N} means exactly N raw bytes follow, then the logical record continues
   * on the same line. Literals are inlined between LIT_OPEN / LIT_CLOSE.
   */
  _drain() {
    for (;;) {
      const nl = this.buf.indexOf('\r\n');
      if (nl === -1) break;
      const lineStr = this.buf.slice(0, nl).toString('latin1');
      const litM = lineStr.match(/\{(\d+)\}$/);

      if (!litM) {
        this.buf = this.buf.slice(nl + 2);
        this._record(this.recAccum + lineStr);
        this.recAccum = '';
        continue;
      }

      const n = parseInt(litM[1], 10);
      const start = nl + 2;
      if (this.buf.length < start + n) break; // literal not fully arrived yet
      const lit = this.buf.slice(start, start + n).toString('utf8');
      this.recAccum += lineStr.slice(0, -litM[0].length) + LIT_OPEN + lit + LIT_CLOSE;
      this.buf = this.buf.slice(start + n);
      // loop continues scanning for the rest of this same logical record
    }
  }

  _record(rec) {
    if (!rec) return;

    if (this.greetWaiter) {
      const w = this.greetWaiter;
      this.greetWaiter = null;
      w(rec);
      return;
    }

    const p = this.pending;
    if (p && rec.startsWith(p.tag + ' ')) {
      const rest = rec.slice(p.tag.length).trim();
      const sp = rest.indexOf(' ');
      const status = (sp === -1 ? rest : rest.slice(0, sp)).toUpperCase();
      const text = sp === -1 ? '' : rest.slice(sp + 1);
      clearTimeout(p.timer);
      this.pending = null;
      if (status === 'OK') p.resolve({ records: p.records, text });
      else {
        const err = new Error(status + ': ' + text);
        err.status = status;
        err.text = text;
        p.reject(err);
      }
      return;
    }

    if (p) p.records.push(rec);
    else this.prelog.push(rec);
  }

  /** Send one tagged command, resolve on its tagged OK, reject on NO/BAD. */
  cmd(line) {
    return new Promise((resolve, reject) => {
      if (!this.sock || this.sock.destroyed) {
        reject(new Error('socket closed before command: ' + line.split(' ')[0]));
        return;
      }
      const tag = 'A' + (++this.seq);
      const p = { tag, records: [], resolve, reject, timer: null };
      p.timer = setTimeout(() => {
        if (this.pending === p) this.pending = null;
        this._teardown();
        // NB: only echo the command verb, never full arguments (may hold secrets)
        reject(new Error('timeout (' + CMD_TIMEOUT_MS + 'ms) waiting for tagged response to ' +
          tag + ' ' + line.split(' ')[0]));
      }, CMD_TIMEOUT_MS);
      this.pending = p;
      this.sock.write(tag + ' ' + line + '\r\n');
    });
  }

  async logout() {
    try { await this.cmd('LOGOUT'); } catch (_) { /* BYE race is fine */ }
    this._teardown();
  }
}

// ------------------------------------------------------------------ main ---

async function searchAndFetch(c, boxName, sinceDate, cap) {
  const sel = await c.cmd('SELECT ' + quoteImap(boxName));
  let exists = null;
  for (const r of sel.records) {
    const m = r.match(/^\* (\d+) EXISTS$/);
    if (m) exists = Number(m[1]);
  }

  const srch = await c.cmd('UID SEARCH SINCE ' + sinceDate);
  let uids = [];
  for (const r of srch.records) {
    const m = r.match(/^\* SEARCH(.*)$/i);
    if (m) uids = uids.concat(m[1].trim().split(/\s+/).filter(Boolean));
  }
  uids = uids.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  // de-dupe (multi-line SEARCH continuations can repeat)
  uids = [...new Set(uids)];

  const totalMatched = uids.length;
  let fetchSet = uids;
  if (cap && uids.length > cap) fetchSet = uids.slice(-cap); // newest N

  const messages = [];
  if (fetchSet.length) {
    const f = await c.cmd(
      'UID FETCH ' + fetchSet.join(',') +
      ' (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)])'
    );
    for (const r of f.records) {
      if (!/^\*\s+\d+\s+FETCH/i.test(r)) continue;
      const uidM = r.match(/\bUID (\d+)/i);
      const idM = r.match(/INTERNALDATE "([^"]+)"/i);
      const li = r.indexOf(LIT_OPEN);
      const ri = li !== -1 ? r.indexOf(LIT_CLOSE, li) : -1;
      const hdrBlock = (li !== -1 && ri !== -1) ? r.slice(li + LIT_OPEN.length, ri) : '';
      const h = parseHeaders(hdrBlock);
      messages.push({
        uid: uidM ? Number(uidM[1]) : null,
        internaldate: idM ? idM[1] : null,
        date_hdr: h.date || null,
        from: h.from ? decodeMimeWords(h.from) : null,
        to: h.to ? decodeMimeWords(h.to) : null,
        subject: h.subject ? decodeMimeWords(h.subject) : '(no subject)',
      });
    }
    messages.sort((a, b) => (a.uid || 0) - (b.uid || 0));
  }

  return {
    mailbox: boxName,
    exists_total: exists,
    matched_since: sinceDate,
    count_matched_since: totalMatched,
    count_fetched: messages.length,
    messages,
  };
}

async function main() {
  // Optional fast mode: `node imap-check.cjs --bounce-bodies`
  // Skips the full Sent sweep; logs into INBOX only and prints excerpts of the
  // newest few Delivery Status Notification bodies (which recipient failed, why).
  const BODIES_ONLY = process.argv.includes('--bounce-bodies');

  const { user, pass } = loadCredentials();

  const result = {
    tool: 'scripts/imap-check.cjs',
    generated_at_utc: new Date().toISOString(),
    account: maskEmail(user),
    since_search_date: imapSinceDate(DAYS_BACK_FOR_SEARCH),
    imap_enabled: true,
    stage: 'connect',
    mailboxes: [],
    folders_used: {},
    sent: null,
    inbox: null,
    all_mail_newest_sample: null,
    bounce_count_inbox: 0,
  };

  const c = new ImapClient();
  try {
    const greeting = await c.connect();
    result.stage = 'login';
    result.server_greeting = greeting.replace(/^(\*\s+OK\s+Gimap ready for requests from ).*$/,
      '$1<ip redacted>');

    await c.cmd('LOGIN ' + quoteImap(user) + ' ' + quoteImap(pass));

    result.stage = 'list';
    const list = await c.cmd('LIST "" "*"');
    const boxes = [];
    for (const r of list.records) {
      const m = r.match(/^\* LIST \(([^)]*)\)\s+(?:"((?:[^"\\]|\\.)*)"|NIL)\s+(.+)$/);
      if (!m) continue;
      let name = m[3];
      if (name.startsWith('"')) name = name.slice(1, -1).replace(/\\(["\\])/g, '$1');
      boxes.push({ name, attrs: m[1].split(/\s+/).filter(Boolean) });
    }
    result.mailboxes = boxes.map((b) => ({ name: b.name, attrs: b.attrs }));

    const sentBox = boxes.find((b) => b.attrs.some((a) => /^\\Sent$/i.test(a))) ||
                    boxes.find((b) => b.attrs.some((a) => /\\Sent/i.test(a)));
    const allBox = boxes.find((b) => b.attrs.some((a) => /\\All/i.test(a)));
    const inboxBox = boxes.find((b) => b.name.toUpperCase() === 'INBOX');

    if (sentBox && !BODIES_ONLY) {
      result.folders_used.sent = sentBox.name;
      result.stage = 'select/fetch sent';
      result.sent = await searchAndFetch(c, sentBox.name, result.since_search_date, 0);
    } else {
      result.folders_used.sent = null;
      result.sent_error = 'no \\Sent-attributed mailbox found in LIST output';
    }

    if (inboxBox) {
      result.folders_used.inbox = inboxBox.name;
      result.stage = 'select/fetch inbox';
      result.inbox = await searchAndFetch(c, inboxBox.name, result.since_search_date, MAX_INBOX_FETCH);
      result.bounce_count_inbox = result.inbox.messages.filter((m) =>
        /mailer-daemon|mail delivery subsystem|delivery status notification|postmaster@/i
          .test((m.from || '') + ' ' + (m.subject || ''))).length;
    } else {
      result.folders_used.inbox = null;
      result.inbox_error = 'INBOX not found in LIST output';
    }

    if (allBox && !BODIES_ONLY) {
      result.folders_used.all_mail = allBox.name;
      result.stage = 'select/fetch all-mail';
      const am = await searchAndFetch(c, allBox.name, result.since_search_date, MAX_INBOX_FETCH);
      result.all_mail_matched_since_count = am.count_matched_since;
      result.all_mail_newest_sample = am.messages.slice(-5).map((m) => ({
        internaldate: m.internaldate,
        from: m.from,
        subject: m.subject,
      }));
    }

    if (BODIES_ONLY && result.inbox) {
      result.stage = 'fetch bounce bodies';
      const bounceUids = result.inbox.messages
        .filter((m) => /mailer-daemon|delivery status notification/i.test((m.from || '') + ' ' + (m.subject || '')))
        .slice(-3)
        .map((m) => m.uid);
      const bodies = [];
      for (const uid of bounceUids) {
        try {
          const f = await c.cmd('UID FETCH ' + uid + ' (BODY.PEEK[TEXT])');
          const rec = f.records.find((x) => /^\*\s+\d+\s+FETCH/i.test(x));
          if (!rec) continue;
          const li = rec.indexOf(LIT_OPEN);
          const ri = li !== -1 ? rec.indexOf(LIT_CLOSE, li) : -1;
          if (li === -1 || ri === -1) continue;
          const txt = rec.slice(li + LIT_OPEN.length, ri)
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          bodies.push({ uid, excerpt: txt.slice(0, 800) });
        } catch (e2) {
          bodies.push({ uid, error: e2.message });
        }
      }
      result.bounce_bodies = bodies;
    }

    result.stage = 'logout';
    await c.logout();
    result.ok = true;
  } catch (e) {
    const text = (e && e.text) || '';
    if (e && e.status === 'NO' &&
        /AUTHENTICATIONFAILED|WebLogin required|INVALID-CREDENTIALS|PASSWORD/i.test(text)) {
      fail({
        fatal: 'LOGIN_REJECTED',
        imap_enabled: false,
        stage: result.stage,
        server_text: text,
        meaning: 'IMAP access disabled for this app password / scope — Gmail-side read impossible.',
      }, 2);
    }
    result.ok = false;
    result.error = (e && e.message) || String(e);
    result.error_status = e && e.status;
    fail(result, 1);
  }

  fs.writeFileSync(path.join(__dirname, 'imap-check-last-run.json'),
    JSON.stringify(result, null, 2), 'utf8');

  // Compact single-line JSON keeps stdout under tool truncation limits when
  // there are hundreds of messages; the pretty copy is always in the file.
  console.log(JSON.stringify(result));
}

main().catch((e) => fail({ fatal: 'UNCAUGHT', message: (e && e.message) || String(e) }, 1));
