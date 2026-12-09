import crypto from 'crypto';
import { db } from '../db/database.js';
import { config } from '../config.js';

/**
 * Promo Code Engine
 *
 * Three owner-defined codes, enforced exclusively server-side:
 *
 *   WELCOME            — any reading free for the first N users (default 50),
 *                        one redemption per IP address to blunt casual abuse.
 *   RICHARDTEST2004    — unlimited free bookings for live testing.
 *   CLAUDIAREMOVE7207  — NOT a payment discount: the owner key that unlocks
 *                        removing specific time slots directly on the site
 *                        (see POST /api/slots/:id/remove).
 *
 * A 100%-discount order never reaches Mercado Pago: checkout marks the order
 * APPROVED and fulfills it inline. Redemptions are recorded in the
 * promo_redemptions table; WELCOME's cap + per-IP guard are evaluated inside
 * that insert's transaction so concurrent redemptions cannot exceed the cap.
 */

export type PromoKind = 'free' | 'admin';

export interface PromoResolution {
  code: string;
  kind: PromoKind;
}

export interface PromoCheckResult {
  valid: boolean;
  kind: PromoKind | null;
  /** Spanish UX copy for the client hint line. */
  message: string;
  /** WELCOME only: redemptions still available before the cap. */
  remaining?: number;
}

/** Error thrown by consumeRedemption when the code can no longer be used. */
export class PromoUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromoUnavailableError';
  }
}

function normalizeCode(raw: string): string {
  return String(raw || '').trim().toUpperCase();
}

/** Constant-time comparison for secret-shaped codes (admin key). */
export function isAdminCode(raw: string): boolean {
  if (!config.adminSlotCode || !config.adminSlotCode.trim()) {
    return false;
  }
  const provided = Buffer.from(normalizeCode(raw));
  const expected = Buffer.from(normalizeCode(config.adminSlotCode));
  // Hash both sides to comparable fixed lengths so timingSafeEqual never throws.
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * SHA-256 of client IP + salt. Raw IPs are never stored (privacy); the salt
 * prevents trivially recomputing hashes from a leaked table.
 */
export function hashIp(ip: string): string {
  return crypto.createHash('sha256').update(`${config.promoIpSalt}:${ip}`).digest('hex');
}

/** Best-effort client IP extraction (Vercel sets x-forwarded-for in production). */
export function getClientIp(req: { headers?: Record<string, unknown>; socket?: { remoteAddress?: string } }): string {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  if (Array.isArray(fwd) && fwd.length > 0) {
    return String(fwd[0]).trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function welcomeRedeemedTotal(): number {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM promo_redemptions WHERE code = ?`).get('WELCOME') as { c: number };
  return row.c;
}

function welcomeRedeemedByIp(ipHash: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS c FROM promo_redemptions WHERE code = ? AND ip_hash = ?`)
    .get('WELCOME', ipHash) as { c: number };
  return row.c;
}

/**
 * Resolve a raw code to its kind without touching redemption state.
 * Returns null for unknown codes; admin codes resolve but are not discounts.
 * Free-booking codes honor the PROMO_CODES_OFF=1 kill switch (e.g. once the
 * test code has leaked or the welcome campaign ends); the owner key always works.
 */
export function resolvePromo(raw: string): PromoResolution | null {
  const code = normalizeCode(raw);
  if (!code) return null;
  if (code === 'WELCOME') {
    return config.promoCodesEnabled && config.welcomePromoEnabled
      ? { code, kind: 'free' }
      : null;
  }
  if (config.promoCodesEnabled && config.promoFreeCodes.includes(code)) {
    return { code, kind: 'free' };
  }
  if (isAdminCode(code)) {
    return { code, kind: 'admin' };
  }
  return null;
}

/** Read-only preview for the /api/promo/validate endpoint (no writes). */
export function checkPromo(raw: string): PromoCheckResult {
  const resolved = resolvePromo(raw);
  if (!resolved) {
    return { valid: false, kind: null, message: 'Código no válido.' };
  }

  if (resolved.kind === 'admin') {
    return { valid: true, kind: 'admin', message: 'Modo administración activado para gestionar horarios.' };
  }

  if (resolved.code !== 'WELCOME') {
    return { valid: true, kind: 'free', message: 'Código promocional activo: tu consulta será sin costo.' };
  }

  // WELCOME
  const redeemed = welcomeRedeemedTotal();
  const remaining = Math.max(0, config.welcomeMaxRedemptions - redeemed);
  if (remaining <= 0) {
    return { valid: false, kind: 'free', message: 'El código de bienvenida alcanzó su límite de usos.', remaining: 0 };
  }
  return {
    valid: true,
    kind: 'free',
    message: `Código de bienvenida activo: tu consulta será sin costo.`,
    remaining,
  };
}

/**
 * Transactional redemption guard. MUST run inside the checkout transaction:
 * verifies WELCOME's global cap and per-IP limit at write time, then records
 * the use. Free codes other than WELCOME are unlimited and only recorded for
 * auditing. Throws PromoUnavailableError when the race lost.
 */
export function consumeRedemption(code: string, ipHash: string, orderId: string): void {
  if (code === 'WELCOME') {
    if (welcomeRedeemedTotal() >= config.welcomeMaxRedemptions) {
      throw new PromoUnavailableError('El código de bienvenida alcanzó su límite de usos.');
    }
    if (welcomeRedeemedByIp(ipHash) >= 1) {
      throw new PromoUnavailableError('Este código de bienvenida ya fue utilizado desde tu conexión.');
    }
  }
  db.prepare(
    `INSERT INTO promo_redemptions (code, order_id, ip_hash) VALUES (?, ?, ?)`
  ).run(code, orderId, ipHash);
}
