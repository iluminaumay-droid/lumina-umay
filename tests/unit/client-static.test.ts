/**
 * Unit & Integration Test Suite for Client Static Serving & Frontend Assets (Milestone 4)
 */

import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../../src/server/app.js';
import type { Express } from 'express';

describe('Milestone 4: Client Static Serving & Frontend Integration', () => {
  let app: Express;

  beforeAll(() => {
    app = createApp();
  });

  it('client script parses as valid JavaScript', () => {
    const clientDir = path.resolve(process.cwd(), 'src', 'client');
    const source = fs.readFileSync(path.join(clientDir, 'app.js'), 'utf-8');
    expect(() => new vm.Script(source, { filename: 'app.js' }), 'app.js must parse').not.toThrow();
  });

  it('serves index.html at root (GET /) with HTTP 200 and text/html content type', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('Lumina Umay');
    expect(res.text).toContain('Lecturas de Tarot');
  });

  it('serves styles.css with HTTP 200 and brand color tokens', async () => {
    const res = await request(app).get('/styles.css');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/css');
    // Salón de Terciopelo tokens
    expect(res.text).toContain('--paper: #180b10;');
    expect(res.text).toContain('--ink: #f2e7d5;');
    expect(res.text).toContain('--gold: #dbb873;');
    expect(res.text).toContain('Libre Baskerville');
    expect(res.text).toContain('IBM Plex Sans');
    expect(res.text).toContain('velvet-bg.jpg');
  });

  it('serves app.js with HTTP 200 and client application logic', async () => {
    const res = await request(app).get('/app.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/javascript');
    expect(res.text).toContain('TIER_METADATA');
    expect(res.text).toContain('/api/checkout/create-preference');
    expect(res.text).toContain('/api/slots');
    expect(res.text).toContain('/api/orders/');
  });

  it('provides SPA fallback routing for client navigation (e.g. GET /checkout/success)', async () => {
    const res = await request(app).get('/checkout/success?order_id=ord_test_123');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('Lumina Umay');
    expect(res.text).toContain('id="confirmation-modal"');
  });

  it('contains all 5 product tiers in index.html with exact pricing', async () => {
    const res = await request(app).get('/');
    expect(res.text).toContain('consulta_rapida');
    expect(res.text).toContain('$50');
    expect(res.text).toContain('1_carta');
    expect(res.text).toContain('$150');
    expect(res.text).toContain('3_cartas');
    expect(res.text).toContain('$350');
    expect(res.text).toContain('5_cartas');
    expect(res.text).toContain('$500');
    expect(res.text).toContain('llamada');
    expect(res.text).toContain('$450');
  });

  it('includes legal disclaimers, Aviso de Privacidad, call upsell, tagline, and no promo marquee', async () => {
    const res = await request(app).get('/');
    expect(res.text).toContain('El universo susurra, el tarot escucha');
    expect(res.text).toContain('Aviso de Privacidad');
    expect(res.text).toContain('no sustituyen asesoría médica');
    expect(res.text).toContain('id="btn-upsell-call"');
    expect(res.text).not.toContain('promo-banner');
  });

  it('contains all 7 Mexican Spanish FAQ questions replacing WhatsApp CTA', async () => {
    const res = await request(app).get('/');
    expect(res.text).toContain('¿Cómo recibo mi lectura?');
    expect(res.text).toContain('¿Cuánto tarda en llegar la respuesta?');
    expect(res.text).toContain('¿Qué pasa si no puedo asistir a mi llamada agendada?');
    expect(res.text).toContain('¿Los pagos son seguros?');
    expect(res.text).toContain('¿Puedo cambiar mi pregunta después de pagar?');
    expect(res.text).toContain('¿Qué diferencia hay entre las lecturas de 1, 3 y 5 cartas?');
    expect(res.text).toContain('¿Cómo me preparo para mi sesión por llamada?');

    // WhatsApp CTA button must NOT be present
    expect(res.text).not.toContain('wa.me');
    expect(res.text).not.toContain('api.whatsapp.com');
  });

  it('contains the dynamic form fields for all reading tiers', async () => {
    const res = await request(app).get('/');
    expect(res.text).toContain('id="customer_name"');
    expect(res.text).toContain('id="customer_email"');
    expect(res.text).toContain('id="customer_phone"');
    expect(res.text).toContain('id="customer_birthdate"');
    expect(res.text).toContain('id="category"');
    expect(res.text).toContain('id="involved_names"');
    expect(res.text).toContain('id="core_focus"');
    expect(res.text).toContain('id="question"');
    // 3-step booking wizard (Día → Horario → Tus datos)
    expect(res.text).toContain('id="wizard-panel-1"');
    expect(res.text).toContain('id="wizard-panel-2"');
    expect(res.text).toContain('id="wizard-panel-3"');
    expect(res.text).toContain('id="day-strip"');
    expect(res.text).toContain('id="slots-grid"');
    expect(res.text).toContain('id="slot-lock-banner"');
    expect(res.text).toContain('id="submit-btn"');
  });

  it('contains Claudia blessing in the footer', async () => {
    const res = await request(app).get('/');
    expect(res.text).toContain('Con luz, gratitud y bendiciones — Claudia');
    expect(res.text).toContain('© 2026 Lumina Umay');
  });

  it('serves promoted Salón de Terciopelo homepage on / with zero AI-slop/XSS violations and redirects /v2 to /', async () => {
    const htmlRes = await request(app).get('/');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['content-type']).toContain('text/html');
    expect(htmlRes.text).toContain('claudia.jpg');
    expect(htmlRes.text).not.toContain('blackhole.js');
    expect(htmlRes.text).not.toMatch(/\bon\w+=/i);

    // Anti-slop regression guards for promoted homepage
    expect(htmlRes.text).not.toContain('Cómo funciona');
    expect(htmlRes.text).not.toContain('steps-grid');
    expect(htmlRes.text).not.toContain('voice-wave');
    expect(htmlRes.text).not.toContain('tier-tag');
    expect(htmlRes.text).not.toContain('call-badge');
    expect(htmlRes.text).not.toContain('empress-plate');
    expect(htmlRes.text).not.toContain('preview-bar');

    const cssRes = await request(app).get('/styles.css');
    expect(cssRes.status).toBe(200);
    expect(cssRes.text).not.toContain('border-left-color');
    expect(cssRes.text).not.toContain('border-left: 3px');

    const v2RedirectRes = await request(app).get('/v2');
    expect(v2RedirectRes.status).toBe(302);
    expect(v2RedirectRes.headers['location']).toBe('/');
  });
});
