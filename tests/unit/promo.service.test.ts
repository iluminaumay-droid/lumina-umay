import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';

// Free orders fulfill inline: emails and calendar writes must never reach the
// real SMTP/Google services under test — mock both at the module boundary.
vi.mock('../../src/server/services/email.service.js', () => ({
  EmailService: {
    sendOrderNotificationToClaudia: vi.fn().mockResolvedValue(true),
    sendConfirmationToCustomer: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../src/server/services/google-calendar.service.js', () => ({
  GoogleCalendarService: {
    isConfigured: vi.fn().mockReturnValue(false),
    getBusyRanges: vi.fn().mockResolvedValue([]),
    createAppointmentEvent: vi.fn().mockResolvedValue(true),
    generateIcsContent: vi.fn().mockReturnValue(''),
  },
}));

import { db, closeDatabase } from '../../src/server/db/database.js';
import { SlotService } from '../../src/server/services/slot.service.js';
import { EmailService } from '../../src/server/services/email.service.js';
import { config } from '../../src/server/config.js';
import { createApp } from '../../src/server/app.js';
import {
  resolvePromo,
  isAdminCode,
  consumeRedemption,
  PromoUnavailableError,
} from '../../src/server/services/promo.service.js';

const ADMIN_CODE = 'CLAUDIAREMOVE7207';

function validOrderBody(overrides: Record<string, unknown> = {}) {
  return {
    tier_id: '1_carta',
    category: 'Amor',
    customer_name: 'Richard Tester',
    customer_email: 'richard@example.com',
    customer_birthdate: '1990-01-01',
    question: '¿Funciona el código de descuento?',
    ...overrides,
  };
}

function seedSlot(id: string) {
  const start = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.now() + 24 * 60 * 60 * 1000 + 30 * 60 * 1000).toISOString();
  db.prepare(`INSERT INTO slots (id, start_time, end_time, status) VALUES (?, ?, ?, 'available')`).run(id, start, end);
  return { id, start, end };
}

describe('Promo Code Engine', () => {
  const app = createApp();

  beforeEach(() => {
    SlotService.resetVirtualTime();
    SlotService.stopSweeper();
    db.prepare(`DELETE FROM promo_redemptions`).run();
    db.prepare(`DELETE FROM orders`).run();
    db.prepare(`DELETE FROM slots`).run();
  });

  afterAll(() => {
    closeDatabase();
  });

  it('resolves free codes, the admin key, and rejects unknown codes', () => {
    expect(resolvePromo('welcome')).toEqual({ code: 'WELCOME', kind: 'free' });
    expect(resolvePromo(' richardtest2004 ')).toEqual({ code: 'RICHARDTEST2004', kind: 'free' });
    expect(resolvePromo(ADMIN_CODE)).toEqual({ code: ADMIN_CODE, kind: 'admin' });
    expect(resolvePromo('NOPE')).toBeNull();
    expect(resolvePromo('')).toBeNull();
  });

  it('validate endpoint previews each code without granting anything', async () => {
    const unknown = await request(app).post('/api/promo/validate').send({ code: 'DESCUENTO2020' });
    expect(unknown.status).toBe(200);
    expect(unknown.body.valid).toBe(false);

    const welcome = await request(app).post('/api/promo/validate').send({ code: 'welcome' });
    expect(welcome.body.valid).toBe(true);
    expect(welcome.body.kind).toBe('free');
    expect(welcome.body.remaining).toBeGreaterThan(0);

    const admin = await request(app).post('/api/promo/validate').send({ code: ADMIN_CODE });
    expect(admin.body.valid).toBe(true);
    expect(admin.body.kind).toBe('admin');

    const blank = await request(app).post('/api/promo/validate').send({});
    expect(blank.body.valid).toBe(false);
  });

  it('WELCOME checkout approves a free order with no Mercado Pago redirect', async () => {
    const res = await request(app)
      .post('/api/checkout/create-preference')
      .set('x-forwarded-for', '203.0.113.10')
      .send(validOrderBody({ promo_code: 'WELCOME' }));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.free).toBe(true);
    expect(res.body.status).toBe('APPROVED');
    expect(res.body.init_point).toBeUndefined();
    expect(res.body.sandbox_init_point).toBeUndefined();

    const order = db.prepare(`SELECT status, notes, amount_mxn FROM orders WHERE id = ?`).get(res.body.order_id) as any;
    expect(order.status).toBe('APPROVED');
    expect(order.notes).toBe('promo:WELCOME');
    // List price is preserved for accounting even though nothing was charged.
    expect(order.amount_mxn).toBe(150);

    const redemption = db.prepare(`SELECT code, ip_hash FROM promo_redemptions WHERE order_id = ?`).get(res.body.order_id) as any;
    expect(redemption.code).toBe('WELCOME');
    expect(redemption.ip_hash).toBeTruthy();
  });

  it('WELCOME allows one redemption per IP and keeps counting toward the global cap', async () => {
    const ip = '198.51.100.7';
    const first = await request(app)
      .post('/api/checkout/create-preference')
      .set('x-forwarded-for', ip)
      .send(validOrderBody({ promo_code: 'WELCOME' }));
    expect(first.body.free).toBe(true);

    const secondSameIp = await request(app)
      .post('/api/checkout/create-preference')
      .set('x-forwarded-for', ip)
      .send(validOrderBody({ promo_code: 'WELCOME' }));
    expect(secondSameIp.status).toBe(400);
    // The losing attempt must not leave a dangling pending order behind.
    const pendings = db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE status = 'pending'`).get() as any;
    expect(pendings.c).toBe(0);

    const otherIp = await request(app)
      .post('/api/checkout/create-preference')
      .set('x-forwarded-for', '198.51.100.8')
      .send(validOrderBody({ promo_code: 'WELCOME' }));
    expect(otherIp.body.free).toBe(true);

    const count = db.prepare(`SELECT COUNT(*) AS c FROM promo_redemptions WHERE code = 'WELCOME'`).get() as any;
    expect(count.c).toBe(2);
  });

  it('RICHARDTEST2004 redeems unlimited times', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/checkout/create-preference')
        .set('x-forwarded-for', `10.1.1.${i + 1}`)
        .send(validOrderBody({ promo_code: 'RICHARDTEST2004' }));
      expect(res.body.success).toBe(true);
      expect(res.body.free).toBe(true);
    }
    const count = db.prepare(`SELECT COUNT(*) AS c FROM promo_redemptions WHERE code = 'RICHARDTEST2004'`).get() as any;
    expect(count.c).toBe(3);
  });

  it('rejects an invalid code at checkout with a clear error', async () => {
    const res = await request(app)
      .post('/api/checkout/create-preference')
      .send(validOrderBody({ promo_code: 'HACK2000' }));
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('a free llamada order books its slot and reports the 30-minute window', async () => {
    const slot = seedSlot('promo-call-slot-1');

    const lock = await request(app).post(`/api/slots/${slot.id}/lock`).send({});
    expect(lock.body.success).toBe(true);

    const res = await request(app)
      .post('/api/checkout/create-preference')
      .set('x-forwarded-for', '203.0.113.77')
      .send(
        validOrderBody({
          tier_id: 'llamada',
          slot_id: slot.id,
          lock_token: lock.body.lock_token,
          category: 'Otro',
          promo_code: 'RICHARDTEST2004',
        })
      );

    expect(res.status).toBe(200);
    expect(res.body.free).toBe(true);
    expect(res.body.slot).toBeTruthy();

    // CDMX clock of the seeded window: 30 minutes start→end.
    const cdmx = (iso: string) => {
      const d = new Date(new Date(iso).getTime() - 6 * 60 * 60 * 1000);
      return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    };
    const expectedEnd = cdmx(new Date(new Date(slot.start).getTime() + 30 * 60 * 1000).toISOString());
    expect(res.body.slot.time_start).toBe(cdmx(slot.start));
    expect(res.body.slot.time_end).toBe(expectedEnd);
    expect(res.body.slot.time_end).not.toBe(cdmx(slot.start));

    const booked = db.prepare(`SELECT status FROM slots WHERE id = ?`).get(slot.id) as any;
    expect(booked.status.toLowerCase()).toBe('booked');
  });

  it('consumeRedemption throws PromoUnavailableError once WELCOME is exhausted', () => {
    // Simulate the cap being reached by inserting rows directly.
    for (let i = 0; i < 50; i++) {
      db.prepare(`INSERT INTO promo_redemptions (code, order_id, ip_hash) VALUES ('WELCOME', ?, ?)`).run(`ord_${i}`, `ip_${i}`);
    }
    expect(() => consumeRedemption('WELCOME', 'brand-new-ip-hash', 'ord_new')).toThrow(PromoUnavailableError);
  });

  it('admin remove endpoint hides a slot from public availability', async () => {
    const slot = seedSlot('promo-remove-slot-1');

    const forbidden = await request(app)
      .post(`/api/slots/${slot.id}/remove`)
      .send({ admin_code: 'WRONGCODE' });
    expect(forbidden.status).toBe(403);

    const ok = await request(app)
      .post(`/api/slots/${slot.id}/remove`)
      .send({ admin_code: ADMIN_CODE });
    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);

    const row = db.prepare(`SELECT status FROM slots WHERE id = ?`).get(slot.id) as any;
    expect(row.status.toLowerCase()).toBe('cancelled');

    const list = await request(app).get('/api/slots');
    expect((list.body.slots || []).some((s: any) => s.id === slot.id)).toBe(false);
  });

  it('admin remove refuses confirmed bookings', async () => {
    const slot = seedSlot('promo-remove-booked-1');
    db.prepare(`UPDATE slots SET status = 'booked' WHERE id = ?`).run(slot.id);

    const res = await request(app)
      .post(`/api/slots/${slot.id}/remove`)
      .send({ admin_code: ADMIN_CODE });
    expect(res.status).toBe(409);

    const row = db.prepare(`SELECT status FROM slots WHERE id = ?`).get(slot.id) as any;
    expect(row.status.toLowerCase()).toBe('booked');
  });

  it('admin-list shows removed slots and restore brings them back (one-click toggle)', async () => {
    const slot = seedSlot('promo-toggle-slot-1');

    // Public list shows it; admin list shows it too (available).
    const adminBefore = await request(app)
      .post('/api/slots/admin-list')
      .send({ admin_code: ADMIN_CODE });
    expect(adminBefore.status).toBe(200);
    const beforeRow = adminBefore.body.slots.find((s: any) => s.id === slot.id);
    expect(beforeRow).toBeTruthy();
    expect(beforeRow.status).toBe('AVAILABLE');

    // Remove → gone from public list, present + CANCELLED in admin list.
    await request(app).post(`/api/slots/${slot.id}/remove`).send({ admin_code: ADMIN_CODE });
    const publicList = await request(app).get('/api/slots');
    expect((publicList.body.slots || []).some((s: any) => s.id === slot.id)).toBe(false);
    const adminMid = await request(app).post('/api/slots/admin-list').send({ admin_code: ADMIN_CODE });
    const midRow = adminMid.body.slots.find((s: any) => s.id === slot.id);
    expect(midRow.status).toBe('CANCELLED');

    // Restore → back in the public list.
    const restored = await request(app)
      .post(`/api/slots/${slot.id}/restore`)
      .send({ admin_code: ADMIN_CODE });
    expect(restored.status).toBe(200);
    const publicAfter = await request(app).get('/api/slots');
    expect((publicAfter.body.slots || []).some((s: any) => s.id === slot.id)).toBe(true);

    // Restoring twice conflicts (no longer cancelled).
    const again = await request(app)
      .post(`/api/slots/${slot.id}/restore`)
      .send({ admin_code: ADMIN_CODE });
    expect(again.status).toBe(409);

    // Both endpoints reject wrong codes.
    const badList = await request(app).post('/api/slots/admin-list').send({ admin_code: 'NOPE' });
    expect(badList.status).toBe(403);
    const badRestore = await request(app).post(`/api/slots/${slot.id}/restore`).send({ admin_code: 'NOPE' });
    expect(badRestore.status).toBe(403);
  });

  it('free order passes promo notes to EmailService so receipt does not claim payment', async () => {
    vi.mocked(EmailService.sendConfirmationToCustomer).mockClear();

    const res = await request(app)
      .post('/api/checkout/create-preference')
      .set('x-forwarded-for', '203.0.113.88')
      .send(validOrderBody({ promo_code: 'WELCOME' }));

    expect(res.status).toBe(200);
    expect(EmailService.sendConfirmationToCustomer).toHaveBeenCalledTimes(1);
    const [emailedOrder] = vi.mocked(EmailService.sendConfirmationToCustomer).mock.calls[0];
    expect(emailedOrder.notes).toBe('promo:WELCOME');
  });

  it('rejects WELCOME when welcomePromoEnabled is false and rejects admin code when adminSlotCode is empty', () => {
    const origWelcome = config.welcomePromoEnabled;
    const origAdmin = config.adminSlotCode;
    try {
      config.welcomePromoEnabled = false;
      expect(resolvePromo('WELCOME')).toBeNull();

      config.adminSlotCode = '';
      expect(isAdminCode('CLAUDIAREMOVE7207')).toBe(false);
    } finally {
      config.welcomePromoEnabled = origWelcome;
      config.adminSlotCode = origAdmin;
    }
  });
});
