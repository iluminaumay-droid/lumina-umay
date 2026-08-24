import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { db, closeDatabase } from '../../src/server/db/database.js';
import { SlotService } from '../../src/server/services/slot.service.js';
import {
  EmailService,
  MockEmailProvider,
  IEmailProvider,
  SendEmailResult,
} from '../../src/server/services/email.service.js';
import { createApp } from '../../src/server/app.js';
import { config } from '../../src/server/config.js';
import { Order } from '../../src/server/types/checkout.types.js';

/**
 * Regression guard for the "clogged Gmail" incident (2026-08-24).
 *
 * vitest imports config.ts, which loads the real .env via dotenv — so on a
 * machine configured for production, suites that forgot to mock EmailService
 * dispatched hundreds of LIVE emails through real SMTP credentials
 * ("Usuario Ultra N" fixtures landing in the owner's inbox hours late),
 * exhausting Gmail's daily quota (`550 5.4.5`) and leaving every later send
 * silently rejected while orders kept claiming email_sent=1.
 *
 * These tests pin the three fixes: no test may reach a real transport,
 * failed dispatches report false, and order flags persist that honestly.
 */
describe('Email transport isolation & honest delivery flags', () => {
  const app = createApp();

  beforeEach(() => {
    SlotService.resetVirtualTime();
    SlotService.stopSweeper();
    EmailService.resetProvider();
    EmailService.clearCapturedEmails();
    db.prepare(`DELETE FROM webhook_events`).run();
    db.prepare(`DELETE FROM orders`).run();
    db.prepare(`DELETE FROM slots`).run();
  });

  afterAll(() => {
    SlotService.stopSweeper();
    closeDatabase();
  });

  function testOrder(overrides: Partial<Order> = {}): Order {
    return {
      id: overrides.id || `ord_iso_${uuidv4().substring(0, 8)}`,
      tier_id: '1_carta',
      category: 'Amor',
      amount_mxn: 150,
      customer_name: 'Consultante de Aislamiento',
      customer_email: 'aislamiento@example.com',
      customer_phone: undefined,
      customer_birthdate: '1990-01-01',
      question: '¿Llegará este correo de verdad?',
      status: 'approved',
      mp_payment_id: `mp_iso_${uuidv4().substring(0, 8)}`,
      email_sent: 0,
      customer_email_sent: 0,
      created_at: SlotService.getCurrentIso(),
      updated_at: SlotService.getCurrentIso(),
      ...overrides,
    } as Order;
  }

  it('forces the mock sink under vitest even when config points at live SMTP', () => {
    const original = config.emailProvider;
    config.emailProvider = 'smtp';
    try {
      expect(EmailService.getProvider().name).toBe('mock');
      expect(EmailService.getCapturedEmails().length).toBe(0);
    } finally {
      config.emailProvider = original;
    }
  });

  it('still honors explicit setProvider overrides for provider-behaviour tests', () => {
    const custom = new MockEmailProvider();
    EmailService.setProvider(custom);
    try {
      expect(EmailService.getProvider()).toBe(custom);
    } finally {
      EmailService.resetProvider();
    }
  });

  it('reports failed/fallback dispatches as false instead of unconditional true', async () => {
    const failing: IEmailProvider = {
      name: 'smtp',
      sendEmail: vi.fn().mockResolvedValue({
        success: true,
        messageId: 'smtp-fallback-x',
        provider: 'smtp',
        fallbackUsed: true,
      } as SendEmailResult),
    };
    EmailService.setProvider(failing);

    // A silent in-memory fallback must NOT read as "delivered" to callers.
    await expect(EmailService.sendOrderNotificationToClaudia(testOrder())).resolves.toBe(false);
    await expect(EmailService.sendConfirmationToCustomer(testOrder())).resolves.toBe(false);

    const rejected: IEmailProvider = {
      name: 'smtp',
      sendEmail: vi.fn().mockResolvedValue({ success: false, error: '550 5.4.5', provider: 'smtp' }),
    };
    EmailService.setProvider(rejected);
    await expect(EmailService.sendOrderNotificationToClaudia(testOrder())).resolves.toBe(false);

    const working = new MockEmailProvider();
    EmailService.setProvider(working);
    await expect(EmailService.sendOrderNotificationToClaudia(testOrder())).resolves.toBe(true);
    await expect(EmailService.sendConfirmationToCustomer(testOrder())).resolves.toBe(true);
  });

  it('webhook keeps email flags at 0 when the transport only pretends to send', async () => {
    config.mpWebhookSecret = 'iso_webhook_secret_key_001';
    EmailService.setProvider({
      name: 'smtp',
      sendEmail: vi.fn().mockResolvedValue({
        success: true,
        messageId: 'smtp-fallback-y',
        provider: 'smtp',
        fallbackUsed: true,
      }),
    });

    const orderId = 'ord_iso_webhook_flags';
    db.prepare(`
      INSERT INTO orders (
        id, tier_id, category, amount_mxn, customer_name, customer_email,
        customer_birthdate, question, status, email_sent, customer_email_sent,
        created_at, updated_at
      ) VALUES (?, '1_carta', 'Amor', 150, 'Consultante de Banderas',
        'banderas@example.com', '1990-01-01', '¿Llegará la confirmación?', 'pending',
        0, 0, ?, ?)
    `).run(orderId, SlotService.getCurrentIso(), SlotService.getCurrentIso());

    const paymentId = 'mp_iso_pay_flags_1';
    const ts = Math.floor(SlotService.getCurrentTime().getTime() / 1000).toString();
    const manifest = `id:${paymentId};request-id:req_iso_flags_1;ts:${ts};`;
    const hmac = crypto.createHmac('sha256', 'iso_webhook_secret_key_001').update(manifest).digest('hex');

    const res = await request(app)
      .post('/api/webhooks/mercadopago')
      .set({ 'x-signature': `ts=${ts},v1=${hmac}`, 'x-request-id': 'req_iso_flags_1' })
      .send({
        action: 'payment.created',
        data: {
          id: paymentId,
          external_reference: orderId,
          status: 'approved',
          transaction_amount: 150,
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('APPROVED');

    // Order is fulfilled, but neither email may claim success.
    const order = db.prepare(`SELECT status, email_sent, customer_email_sent FROM orders WHERE id = ?`).get(orderId) as any;
    expect(String(order.status).toUpperCase()).toBe('APPROVED');
    expect(order.email_sent).toBe(0);
    expect(order.customer_email_sent).toBe(0);
  });
});
