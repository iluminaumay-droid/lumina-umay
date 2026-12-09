import { Router, Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { createPreferenceSchema } from '../validators/checkout.validator.js';
import { MercadoPagoService } from '../services/mercadopago.service.js';
import { SlotService } from '../services/slot.service.js';
import { EmailService } from '../services/email.service.js';
import { syncOrderToSupabase, syncSlotToSupabase, syncPromoRedemptionToSupabase } from '../db/supabase.js';
import { resolvePromo, consumeRedemption, PromoUnavailableError, getClientIp, hashIp } from '../services/promo.service.js';
import { Order, TIER_CONFIG } from '../types/checkout.types.js';

export const checkoutRouter = Router();
export const ordersRouter = Router();

function parseUtcToCdmx(utcIso: string): { date: string; time_start: string; time_end?: string } {
  const utcDate = new Date(utcIso);
  const cdmxDate = new Date(utcDate.getTime() - 6 * 60 * 60 * 1000);
  const date = cdmxDate.toISOString().slice(0, 10);
  const hours = String(cdmxDate.getUTCHours()).padStart(2, '0');
  const minutes = String(cdmxDate.getUTCMinutes()).padStart(2, '0');
  return {
    date,
    time_start: `${hours}:${minutes}`,
  };
}

/** CDMX clock for a start/end pair, mirroring webhook.routes' helper. */
function parseSlotRangeToCdmx(startIso: string, endIso?: string): { date: string; time_start: string; time_end: string } {
  const start = parseUtcToCdmx(startIso);
  const endSource =
    endIso || new Date(new Date(startIso).getTime() + 30 * 60 * 1000).toISOString();
  const end = parseUtcToCdmx(endSource);
  return { date: start.date, time_start: start.time_start, time_end: end.time_start };
}

/**
 * POST /api/checkout/create-preference
 * Validates inputs, handles slot lock verification for calls, stores pending order, and creates MP preference.
 */
checkoutRouter.post('/create-preference', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const validatedData = createPreferenceSchema.parse(req.body);

    const rawTierId = validatedData.tier_id;
    const tierId = rawTierId === 'call_session' ? 'llamada' : rawTierId;
    const tierInfo = TIER_CONFIG[tierId] || TIER_CONFIG['1_carta'];
    const enforcedAmount = tierInfo.price;

    // Optional promo code. Only 100%-discount ('free') codes affect checkout
    // here; the admin key is not a payment discount and is rejected below.
    let promo: { code: string; kind: 'free' | 'admin' } | null = null;
    if (validatedData.promo_code && validatedData.promo_code.trim()) {
      const resolved = resolvePromo(validatedData.promo_code);
      if (!resolved || resolved.kind === 'admin') {
        return res.status(400).json({
          success: false,
          error: 'El código de descuento no es válido para esta compra.',
        });
      }
      promo = resolved;
    }

    let finalSlotId: string | null = null;
    let finalLockToken: string | null = null;

    // Slot Concurrency & Soft-Lock Management for Call Sessions
    if (tierId === 'llamada') {
      const slotId = validatedData.slot_id!;
      const slot = SlotService.getSlotById(slotId);

      if (!slot) {
        return res.status(404).json({
          success: false,
          error: 'El horario seleccionado no fue encontrado. Por favor elige otro horario.',
        });
      }

      const slotStatus = slot.status.toUpperCase();
      if (slotStatus === 'BOOKED') {
        return res.status(409).json({
          success: false,
          error: 'Este horario ya ha sido confirmado y reservado permanentemente. Por favor elige otro horario.',
        });
      }

      const nowIso = SlotService.getCurrentIso();

      if (slotStatus === 'LOCKED' || slotStatus === 'SOFT_LOCKED') {
        if (slot.lock_expires_at && slot.lock_expires_at <= nowIso) {
          // Lock expired -> Re-claim atomic soft lock
          const newLock = SlotService.acquireSoftLock(slotId, 15);
          finalLockToken = newLock.lock_token;
        } else if (validatedData.lock_token && validatedData.lock_token.trim() === slot.lock_token) {
          // Valid ongoing lock held by this user
          finalLockToken = slot.lock_token;
        } else {
          // Locked by another user
          return res.status(409).json({
            success: false,
            error: 'El horario seleccionado ya fue apartado por otra persona. Por favor elige otro horario.',
          });
        }
      } else {
        // Slot is available -> Acquire soft lock
        const newLock = SlotService.acquireSoftLock(slotId, 15);
        finalLockToken = newLock.lock_token;
      }

      finalSlotId = slotId;
    }

    const orderId = `ord_${Date.now()}_${uuidv4().replace(/-/g, '').slice(0, 8)}`;
    const nowIso = SlotService.getCurrentIso();

    const newOrder: Order = {
      id: orderId,
      tier_id: tierId,
      category: validatedData.category,
      amount_mxn: enforcedAmount,
      customer_name: validatedData.customer_name.trim(),
      customer_email: validatedData.customer_email.trim(),
      customer_phone: validatedData.customer_phone?.trim() || null,
      customer_birthdate: validatedData.customer_birthdate.trim(),
      question: validatedData.question.trim(),
      involved_names: validatedData.involved_names?.trim() || null,
      core_focus: validatedData.core_focus?.trim() || null,
      slot_id: finalSlotId,
      lock_token: finalLockToken,
      mp_preference_id: null,
      mp_payment_id: null,
      status: 'pending',
      email_sent: 0,
      customer_email_sent: 0,
      notes: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    // Insert order in DB
    db.prepare(`
      INSERT INTO orders (
        id, tier_id, category, amount_mxn, customer_name, customer_email,
        customer_phone, customer_birthdate, question, involved_names,
        core_focus, slot_id, lock_token, status, email_sent, customer_email_sent,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, 0, ?, ?)
    `).run(
      newOrder.id,
      newOrder.tier_id,
      newOrder.category,
      newOrder.amount_mxn,
      newOrder.customer_name,
      newOrder.customer_email,
      newOrder.customer_phone,
      newOrder.customer_birthdate,
      newOrder.question,
      newOrder.involved_names,
      newOrder.core_focus,
      newOrder.slot_id,
      newOrder.lock_token,
      newOrder.created_at,
      newOrder.updated_at
    );

    // ── FREE-ORDER FULFILLMENT (100% promo code) ──
    // Mercado Pago rejects zero-amount charges, so a fully discounted order is
    // approved and fulfilled inline instead of ever reaching the gateway. The
    // amount stays at list price (CHECK(amount_mxn > 0) + accounting value);
    // the code lives in notes and the promo_redemptions table.
    if (promo && promo.kind === 'free') {
      const ipHash = hashIp(getClientIp(req));
      const nowIsoFree = SlotService.getCurrentIso();

      let finalStatus = 'APPROVED';
      let slotDetails: { date: string; time_start: string; time_end: string } | null = null;

      try {
        db.transaction(() => {
          // Redemption guard + audit row (WELCOME cap & per-IP limit enforced here).
          consumeRedemption(promo!.code, ipHash, newOrder.id);

          db.prepare(`
            UPDATE orders SET status = 'APPROVED', notes = ?, updated_at = ? WHERE id = ?
          `).run(`promo:${promo!.code}`, nowIsoFree, newOrder.id);

          if (finalSlotId) {
            const slot = db.prepare(`SELECT * FROM slots WHERE id = ?`).get(finalSlotId) as any;
            if (slot) {
              slotDetails = parseSlotRangeToCdmx(slot.start_time, slot.end_time);

              const competingOrder = db
                .prepare(
                  `SELECT id FROM orders WHERE slot_id = ? AND status IN ('APPROVED', 'paid', 'approved') AND id != ?`
                )
                .get(finalSlotId, newOrder.id);

              const confirmResult = competingOrder
                ? { changes: 0 }
                : db.prepare(`
                  UPDATE slots
                  SET status = 'booked',
                      locked_at = NULL,
                      lock_expires_at = NULL,
                      lock_token = NULL,
                      updated_at = ?
                  WHERE id = ?
                    AND (
                      (status IN ('locked', 'SOFT_LOCKED') AND lock_token = ?)
                      OR status IN ('available', 'AVAILABLE')
                      OR (status IN ('locked', 'SOFT_LOCKED') AND lock_expires_at <= ?)
                    )
                `).run(nowIsoFree, finalSlotId, finalLockToken || '', nowIsoFree);

              if (confirmResult.changes === 0) {
                finalStatus = 'OVERBOOKED_NEEDS_RESCHEDULING';
                db.prepare(`UPDATE orders SET status = ?, updated_at = ? WHERE id = ?`)
                  .run(finalStatus, nowIsoFree, newOrder.id);
              }
            }
          }
        })();
      } catch (err) {
        const nowIsoCancel = SlotService.getCurrentIso();
        if (err instanceof PromoUnavailableError) {
          // Race lost (cap/IP): mirror the webhook's rejected branch — release
          // the still-held slot lock, then cancel the pending order so neither
          // an orphan order nor a blacked-out slot remains.
          if (finalSlotId && finalLockToken) {
            try {
              SlotService.releaseSoftLock(finalSlotId, finalLockToken);
            } catch {
              /* the 15-min TTL sweep reclaims it regardless */
            }
          }
          db.prepare(`UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ?`)
            .run(nowIsoCancel, newOrder.id);
          return res.status(400).json({ success: false, error: err.message });
        }
        // Any other failure inside the free transaction must not strand the
        // freshly-inserted order as eternal 'pending'.
        db.prepare(`UPDATE orders SET status = 'failed', updated_at = ? WHERE id = ?`)
          .run(nowIsoCancel, newOrder.id);
        throw err;
      }

      const freeOrder: Order = {
        ...newOrder,
        notes: `promo:${promo.code}`,
        status:
          finalStatus.toLowerCase() === 'overbooked_needs_rescheduling'
            ? 'OVERBOOKED_NEEDS_RESCHEDULING'
            : 'APPROVED',
      };

      // Emails mirror the webhook's post-transaction dispatch; failures are
      // logged but never fail the booking.
      try {
        const ownerSent = await EmailService.sendOrderNotificationToClaudia(freeOrder, slotDetails);
        const clientSent = await EmailService.sendConfirmationToCustomer(freeOrder, slotDetails);
        const ownerFlag = ownerSent ? 1 : 0;
        const clientFlag = clientSent ? 1 : 0;
        // Persist what actually happened — a rejected/fallback transport must
        // not leave the order claiming both emails went out.
        db.prepare(`UPDATE orders SET email_sent = ?, customer_email_sent = ?, updated_at = ? WHERE id = ?`)
          .run(ownerFlag, clientFlag, SlotService.getCurrentIso(), newOrder.id);
        freeOrder.email_sent = ownerFlag;
        freeOrder.customer_email_sent = clientFlag;
      } catch (emailError) {
        console.error('[Checkout] Free-order email dispatch failed:', emailError);
      }

      // Mirror state to Supabase before responding so serverless/restarts
      // don't lose orders, booked slots, or WELCOME cap usage.
      const freeSyncTasks: Promise<void>[] = [
        syncPromoRedemptionToSupabase({ code: promo.code, order_id: newOrder.id, ip_hash: ipHash }),
        syncOrderToSupabase(freeOrder),
      ];
      if (finalSlotId && finalStatus !== 'OVERBOOKED_NEEDS_RESCHEDULING') {
        const bookedSlot = db.prepare(`SELECT * FROM slots WHERE id = ?`).get(finalSlotId) as any;
        if (bookedSlot) {
          freeSyncTasks.push(syncSlotToSupabase(bookedSlot));
        }
      }
      await Promise.allSettled(freeSyncTasks);
      // No Google Calendar event on purpose — invites would email the
      // customer a reservation they didn't ask for (owner decision).

      return res.status(200).json({
        success: true,
        order_id: newOrder.id,
        status: finalStatus,
        amount: enforcedAmount,
        free: true,
        promo_code: promo.code,
        slot: slotDetails,
      });
    }

    // Create MP Preference
    const protocol = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const hostHeader = req.get('host') || 'lumina-umay.vercel.app';
    const baseUrl = `${protocol.startsWith('https') || process.env.VERCEL ? 'https' : protocol}://${hostHeader}`;

    const prefResult = await MercadoPagoService.createPreference(newOrder, baseUrl);

    // Update order with preference ID
    db.prepare(`
      UPDATE orders
      SET mp_preference_id = ?, updated_at = ?
      WHERE id = ?
    `).run(prefResult.id, SlotService.getCurrentIso(), newOrder.id);

    newOrder.mp_preference_id = prefResult.id;
    await Promise.allSettled([syncOrderToSupabase(newOrder)]);

    return res.status(200).json({
      success: true,
      order_id: newOrder.id,
      preference_id: prefResult.id,
      init_point: prefResult.init_point,
      sandbox_init_point: prefResult.sandbox_init_point,
      amount: enforcedAmount,
    });
  } catch (error) {
    return next(error);
  }
});

/**
 * Helper to fetch and format order status response.
 */
function handleGetOrderStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const orderId = req.params.order_id || req.params.id;

    if (!orderId) {
      return res.status(400).json({
        success: false,
        error: 'Identificador de pedido requerido',
      });
    }

    const order = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId) as Order | undefined;

    if (!order) {
      return res.status(404).json({
        success: false,
        error: 'Pedido no encontrado',
      });
    }

    const tierInfo = TIER_CONFIG[order.tier_id] || {
      name: 'Lectura de Cartas',
      price: order.amount_mxn,
      isCall: false,
    };

    let turnaroundMessage = 'Responderemos en un plazo máximo de 24 horas con tu lectura en audio por WhatsApp (y confirmación en tu correo electrónico).';
    let slotData: any = null;

    const normalizedStatus = order.status.toUpperCase();

    if (order.tier_id === 'llamada' || order.tier_id === 'call_session') {
      if (order.slot_id) {
        const slot = SlotService.getSlotById(order.slot_id);
        if (slot) {
          const startCdmx = parseUtcToCdmx(slot.start_time);
          const endCdmx = parseUtcToCdmx(slot.end_time);

          slotData = {
            id: slot.id,
            date: startCdmx.date,
            time_start: startCdmx.time_start,
            time_end: endCdmx.time_start,
            status: slot.status.toUpperCase(),
          };

          if (normalizedStatus === 'OVERBOOKED_NEEDS_RESCHEDULING') {
            turnaroundMessage =
              'Tu pago fue recibido pero el horario seleccionado expiró y fue reservado por otro consultante. Claudia se pondrá en contacto contigo para reprogramar tu sesión.';
          } else {
            turnaroundMessage = `Sesión agendada para el ${startCdmx.date} de ${startCdmx.time_start} - ${endCdmx.time_start} hrs.`;
          }
        } else {
          turnaroundMessage = 'Sesión por llamada agendada.';
        }
      } else {
        turnaroundMessage = 'Sesión por llamada agendada.';
      }
    }

    return res.status(200).json({
      success: true,
      order_id: order.id,
      status: normalizedStatus,
      tier_id: order.tier_id,
      tier_name: tierInfo.name,
      turnaround_message: turnaroundMessage,
      slot: slotData,
      amount: order.amount_mxn,
    });
  } catch (error) {
    return next(error);
  }
}

// Mount order status on checkoutRouter and ordersRouter
checkoutRouter.get('/:order_id/status', handleGetOrderStatus);
ordersRouter.get('/:order_id/status', handleGetOrderStatus);
