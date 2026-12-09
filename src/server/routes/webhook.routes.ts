import { Router, Request, Response, NextFunction } from 'express';
import { db } from '../db/database.js';
import { MercadoPagoService } from '../services/mercadopago.service.js';
import { SlotService } from '../services/slot.service.js';
import { EmailService } from '../services/email.service.js';
import { syncOrderToSupabase, syncSlotToSupabase, syncWebhookToSupabase } from '../db/supabase.js';
import { config } from '../config.js';
import { Order } from '../types/checkout.types.js';

export const webhookRouter = Router();

function parseUtcToCdmx(startIso: string, endIso?: string): { date: string; time_start: string; time_end: string } {
  const toCdmxClock = (iso: string) => {
    const d = new Date(new Date(iso).getTime() - 6 * 60 * 60 * 1000);
    return {
      hours: String(d.getUTCHours()).padStart(2, '0'),
      minutes: String(d.getUTCMinutes()).padStart(2, '0'),
    };
  };

  const start = toCdmxClock(startIso);
  // Use the slot's real end time; fall back to a 30-minute session only if absent.
  const endSource = endIso || new Date(new Date(startIso).getTime() + 30 * 60 * 1000).toISOString();
  const end = toCdmxClock(endSource);

  return {
    date: new Date(new Date(startIso).getTime() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10),
    time_start: `${start.hours}:${start.minutes}`,
    time_end: `${end.hours}:${end.minutes}`,
  };
}

/**
 * POST /api/webhooks/mercadopago
 * Verifies HMAC SHA-256 signature, enforces idempotency, checks payment status,
 * updates order/slot state machine, and triggers email notifications.
 */
webhookRouter.post('/mercadopago', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const signatureHeader = req.headers['x-signature'] as string | undefined;
    const requestIdHeader = req.headers['x-request-id'] as string | undefined;
    const body = req.body || {};

    const paymentId =
      body?.data?.id ||
      body?.id ||
      (req.query['data.id'] as string) ||
      (req.query.id as string) ||
      `mp_pay_${Date.now()}`;

    const eventType = body?.action || body?.type || (req.query.topic as string) || 'payment';

    // 1. HMAC SHA-256 Signature Verification
    const sigResult = MercadoPagoService.verifySignature(
      signatureHeader,
      requestIdHeader,
      String(paymentId)
    );

    if (!sigResult.isValid) {
      return res.status(401).json({
        success: false,
        error: 'Firma de webhook no válida',
        details: sigResult.reason,
      });
    }

    // 2. Fast-Path Webhook Idempotency Pre-Check (Deduplication)
    const existingEvent = db
      .prepare(
        `SELECT id, status FROM webhook_events WHERE (id = ? OR mp_payment_id = ?) AND status = 'processed'`
      )
      .get(`evt_${paymentId}`, String(paymentId));

    if (existingEvent) {
      return res.status(200).json({
        success: true,
        message: 'Webhook ya procesado (idempotente)',
      });
    }

    // 3. Fetch authoritative payment status
    const payment = await MercadoPagoService.fetchPaymentDetails(String(paymentId), body);
    const orderId =
      payment.external_reference ||
      body?.data?.external_reference ||
      body?.external_reference ||
      body?.order_id;

    const nowIso = SlotService.getCurrentIso();

    if (!orderId) {
      // Record unlinked notification in webhook_events safely with INSERT OR IGNORE
      db.prepare(`
        INSERT OR IGNORE INTO webhook_events (id, mp_payment_id, event_type, payload, signature, status, processed_at)
        VALUES (?, ?, ?, ?, ?, 'ignored', ?)
      `).run(
        `evt_${paymentId}`,
        String(paymentId),
        eventType,
        JSON.stringify(body),
        signatureHeader || null,
        nowIso
      );

      return res.status(200).json({
        success: true,
        message: 'Notificación recibida sin orden vinculada',
      });
    }

    // 4. ATOMIC DATABASE TRANSACTION (BEGIN IMMEDIATE via db.transaction)
    const processResult = db.transaction(() => {
      // 4a. In-Transaction Idempotency Guard (handles concurrent duplicates resolving after fetchPaymentDetails)
      const inTxEvent = db
        .prepare(
          `SELECT id, status FROM webhook_events WHERE (id = ? OR mp_payment_id = ?) AND status = 'processed'`
        )
        .get(`evt_${paymentId}`, String(paymentId));

      if (inTxEvent) {
        return {
          isDuplicate: true,
          orderNotFound: false,
          amountMismatch: false,
          mismatchReason: '',
          orderId,
          finalStatus: 'PROCESSED',
          slotDetails: null,
          orderForEmail: null,
          shouldSendEmail: false,
        };
      }

      // 4b. Fetch Order
      const order = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId) as Order | undefined;
      if (!order) {
        db.prepare(`
          INSERT OR IGNORE INTO webhook_events (id, mp_payment_id, event_type, payload, signature, status, processed_at)
          VALUES (?, ?, ?, ?, ?, 'ignored', ?)
        `).run(
          `evt_${paymentId}`,
          String(paymentId),
          eventType,
          JSON.stringify(body),
          signatureHeader || null,
          nowIso
        );

        return {
          isDuplicate: false,
          orderNotFound: true,
          amountMismatch: false,
          mismatchReason: '',
          orderId,
          finalStatus: 'UNKNOWN',
          slotDetails: null,
          orderForEmail: null,
          shouldSendEmail: false,
        };
      }

      // 4c. Check if Order was already marked final by a previous concurrent transaction
      const orderStatusUpper = order.status.toUpperCase();
      if (['APPROVED', 'PAID', 'REJECTED', 'CANCELLED', 'OVERBOOKED_NEEDS_RESCHEDULING'].includes(orderStatusUpper)) {
        db.prepare(`
          INSERT OR IGNORE INTO webhook_events (id, mp_payment_id, event_type, payload, signature, status, processed_at)
          VALUES (?, ?, ?, ?, ?, 'processed', ?)
        `).run(
          `evt_${paymentId}`,
          String(paymentId),
          eventType,
          JSON.stringify(body),
          signatureHeader || null,
          nowIso
        );

        return {
          isDuplicate: true,
          orderNotFound: false,
          amountMismatch: false,
          mismatchReason: '',
          orderId: order.id,
          finalStatus: orderStatusUpper,
          slotDetails: null,
          orderForEmail: null,
          shouldSendEmail: false,
        };
      }

      let finalOrderStatus = orderStatusUpper;
      let slotDetails: { date: string; time_start: string; time_end: string } | null = null;
      let shouldSendEmail = false;

      // 4d. Payment Approved State Transition
      if (payment.status === 'approved') {
        const shouldVerifyAmount =
          config.nodeEnv === 'production' || typeof payment.transaction_amount === 'number';
        const hasValidAmount =
          typeof payment.transaction_amount === 'number' &&
          Number.isFinite(payment.transaction_amount) &&
          payment.transaction_amount + 0.01 >= order.amount_mxn;
        const hasValidCurrency =
          !payment.currency_id || payment.currency_id.toUpperCase() === 'MXN';

        if ((shouldVerifyAmount && !hasValidAmount) || !hasValidCurrency) {
          const reason = `Payment mismatch for order ${order.id}: expected ${order.amount_mxn} MXN, got ${String(payment.transaction_amount)} ${String(payment.currency_id || 'unknown')}`;
          console.error(`[Webhook Security] ${reason}`);

          db.prepare(`
            INSERT OR IGNORE INTO webhook_events (id, mp_payment_id, event_type, payload, signature, status, error_message, processed_at)
            VALUES (?, ?, ?, ?, ?, 'failed', ?, ?)
          `).run(
            `evt_${paymentId}`,
            String(paymentId),
            eventType,
            JSON.stringify(body),
            signatureHeader || null,
            reason,
            nowIso
          );

          return {
            isDuplicate: false,
            orderNotFound: false,
            amountMismatch: true,
            mismatchReason: reason,
            orderId: order.id,
            finalStatus: orderStatusUpper,
            slotDetails: null,
            orderForEmail: null,
            shouldSendEmail: false,
          };
        }

        finalOrderStatus = 'APPROVED';

        if (order.slot_id) {
          const slot = db.prepare(`SELECT * FROM slots WHERE id = ?`).get(order.slot_id) as any;
          if (slot) {
            slotDetails = parseUtcToCdmx(slot.start_time, slot.end_time);

            // Check if another order has already booked/approved this slot
            const competingOrder = db
              .prepare(
                `SELECT id FROM orders WHERE slot_id = ? AND status IN ('APPROVED', 'paid', 'approved') AND id != ?`
              )
              .get(order.slot_id, order.id);

            if (competingOrder) {
              finalOrderStatus = 'OVERBOOKED_NEEDS_RESCHEDULING';
            } else {
              // Attempt atomic slot booking update
              const confirmStmt = db.prepare(`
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
              `);

              const confirmResult = confirmStmt.run(
                nowIso,
                order.slot_id,
                order.lock_token || '',
                nowIso
              );

              if (confirmResult.changes === 0) {
                finalOrderStatus = 'OVERBOOKED_NEEDS_RESCHEDULING';
              }
            }
          }
        }

        db.prepare(`
          UPDATE orders
          SET status = ?,
              mp_payment_id = ?,
              updated_at = ?
          WHERE id = ?
        `).run(finalOrderStatus, String(paymentId), nowIso, order.id);

        db.prepare(`
          INSERT OR IGNORE INTO webhook_events (id, mp_payment_id, event_type, payload, signature, status, processed_at)
          VALUES (?, ?, ?, ?, ?, 'processed', ?)
        `).run(
          `evt_${paymentId}`,
          String(paymentId),
          eventType,
          JSON.stringify(body),
          signatureHeader || null,
          nowIso
        );

        shouldSendEmail = true;

      // 4e. Payment Rejected / Cancelled State Transition
      } else if (payment.status === 'rejected' || payment.status === 'cancelled') {
        finalOrderStatus = payment.status === 'rejected' ? 'REJECTED' : 'CANCELLED';

        if (order.slot_id && order.lock_token) {
          db.prepare(`
            UPDATE slots
            SET status = 'available',
                locked_at = NULL,
                lock_expires_at = NULL,
                lock_token = NULL,
                updated_at = ?
            WHERE id = ?
              AND status IN ('locked', 'SOFT_LOCKED')
              AND lock_token = ?
          `).run(nowIso, order.slot_id, order.lock_token);
        }

        db.prepare(`
          UPDATE orders
          SET status = ?,
              mp_payment_id = ?,
              updated_at = ?
          WHERE id = ?
        `).run(finalOrderStatus, String(paymentId), nowIso, order.id);

        db.prepare(`
          INSERT OR IGNORE INTO webhook_events (id, mp_payment_id, event_type, payload, signature, status, processed_at)
          VALUES (?, ?, ?, ?, ?, 'processed', ?)
        `).run(
          `evt_${paymentId}`,
          String(paymentId),
          eventType,
          JSON.stringify(body),
          signatureHeader || null,
          nowIso
        );
      }

      return {
        isDuplicate: false,
        orderNotFound: false,
        amountMismatch: false,
        mismatchReason: '',
        orderId: order.id,
        finalStatus: finalOrderStatus,
        slotDetails,
        orderForEmail: {
          ...order,
          status: finalOrderStatus,
          mp_payment_id: String(paymentId),
        },
        shouldSendEmail,
      };
    })();

    // 5. Post-Transaction Response & Email Dispatching
    if (processResult.amountMismatch) {
      await Promise.allSettled([
        syncWebhookToSupabase({
          id: `evt_${paymentId}`,
          mp_payment_id: String(paymentId),
          event_type: eventType,
          payload: body,
          signature: signatureHeader || null,
          status: 'failed',
          error_message: processResult.mismatchReason,
          processed_at: nowIso,
        }),
      ]);
      return res.status(200).json({
        success: false,
        error: 'Monto o moneda de pago no coincide con la orden',
      });
    }

    if (processResult.isDuplicate) {
      return res.status(200).json({
        success: true,
        message: 'Webhook ya procesado (idempotente)',
        order_id: processResult.orderId,
        status: processResult.finalStatus,
      });
    }

    if (processResult.orderNotFound) {
      return res.status(200).json({
        success: true,
        message: 'Notificación recibida sin orden vinculada',
      });
    }

    if (processResult.shouldSendEmail && processResult.orderForEmail) {
      try {
        const ownerSent = await EmailService.sendOrderNotificationToClaudia(
          processResult.orderForEmail,
          processResult.slotDetails
        );
        const clientSent = await EmailService.sendConfirmationToCustomer(
          processResult.orderForEmail,
          processResult.slotDetails
        );

        // Persist what actually happened — a rejected/fallback transport must
        // not leave the order claiming both emails went out.
        const ownerFlag = ownerSent ? 1 : 0;
        const clientFlag = clientSent ? 1 : 0;
        db.prepare(`
          UPDATE orders
          SET email_sent = ?,
              customer_email_sent = ?,
              updated_at = ?
          WHERE id = ?
        `).run(ownerFlag, clientFlag, SlotService.getCurrentIso(), processResult.orderForEmail.id);
        processResult.orderForEmail.email_sent = ownerFlag;
        processResult.orderForEmail.customer_email_sent = clientFlag;
      } catch (emailError) {
        console.error('[Webhook] Error sending notification emails:', emailError);
      }
    }

    // Sync final state to Supabase (awaited with allSettled so serverless/restarts
    // don't drop the write). A slot lost to OVERBOOKED belongs to neither
    // customer — don't mirror it. No Google Calendar event is created on
    // purpose: calendar invites would email the customer a reservation they
    // didn't ask for (owner decision, 2026-08-23).
    const syncTasks: Promise<void>[] = [
      syncWebhookToSupabase({
        id: `evt_${paymentId}`,
        mp_payment_id: String(paymentId),
        event_type: eventType,
        payload: body,
        signature: signatureHeader || null,
        status: processResult.orderNotFound ? 'ignored' : 'processed',
        processed_at: nowIso,
      }),
    ];
    if (processResult.orderForEmail) {
      syncTasks.push(syncOrderToSupabase(processResult.orderForEmail));
      if (
        processResult.orderForEmail.slot_id &&
        processResult.finalStatus !== 'OVERBOOKED_NEEDS_RESCHEDULING'
      ) {
        const updatedSlot = db.prepare(`SELECT * FROM slots WHERE id = ?`).get(processResult.orderForEmail.slot_id) as any;
        if (updatedSlot) {
          syncTasks.push(syncSlotToSupabase(updatedSlot));
        }
      }
    }
    await Promise.allSettled(syncTasks);

    return res.status(200).json({
      success: true,
      order_id: processResult.orderId,
      status: processResult.finalStatus,
    });
  } catch (error) {
    return next(error);
  }
});
