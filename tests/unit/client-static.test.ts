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

  // Regression guard: the baseMs-scaler edit once deleted `function build() {`,
  // leaving blackhole.js unparseable — every browser then silently fell back
  // to the static gradient because initBlackHole was never defined. String
  // assertions cannot catch that; only parsing can.
  it('client scripts parse as valid JavaScript', () => {
    const clientDir = path.resolve(process.cwd(), 'src', 'client');
    for (const file of ['app.js', 'blackhole.js']) {
      const source = fs.readFileSync(path.join(clientDir, file), 'utf-8');
      expect(() => new vm.Script(source, { filename: file }), `${file} must parse`).not.toThrow();
    }
    // The hero entrypoint must actually be exported, or the hero never runs.
    const blackhole = fs.readFileSync(path.join(clientDir, 'blackhole.js'), 'utf-8');
    expect(blackhole).toContain('window.initBlackHole = initBlackHole');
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
    // Obsidian Sanctuary (design v3.5) tokens — see DESIGN.md
    expect(res.text).toContain('--paper: #090a0d;');
    expect(res.text).toContain('--ink: #e4dfd7;');
    expect(res.text).toContain('--gold: #d4af37;');
    expect(res.text).toContain('Libre Caslon Text');
    expect(res.text).toContain('Archivo');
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

  it('serves /v2 Imprenta de Tarot broadsheet preview with valid JS, all tiers, and zero AI-slop/XSS violations', async () => {
    const v2AppPath = path.resolve(process.cwd(), 'src', 'client', 'v2', 'app.js');
    const v2Source = fs.readFileSync(v2AppPath, 'utf-8');
    expect(() => new vm.Script(v2Source, { filename: 'v2/app.js' })).not.toThrow();

    const htmlRes = await request(app).get('/v2');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['content-type']).toContain('text/html');
    expect(htmlRes.text).toContain('El universo susurra, el tarot escucha');
    expect(htmlRes.text).toContain('claudia.jpg');
    expect(htmlRes.text).toContain('consulta_rapida');
    expect(htmlRes.text).toContain('$50');
    expect(htmlRes.text).toContain('$150');
    expect(htmlRes.text).toContain('$350');
    expect(htmlRes.text).toContain('$500');
    expect(htmlRes.text).toContain('$450');
    expect(htmlRes.text).toContain('Aviso de Privacidad');
    expect(htmlRes.text).toContain('no sustituyen asesoría médica');
    expect(htmlRes.text).not.toContain('wa.me');
    expect(htmlRes.text).not.toContain('api.whatsapp.com');
    expect(htmlRes.text).not.toContain('blackhole.js');
    expect(htmlRes.text).not.toMatch(/\bon\w+=/i);

    // Anti-slop regression guards for /v2
    expect(htmlRes.text).not.toContain('Cómo funciona');
    expect(htmlRes.text).not.toContain('steps-grid');
    expect(htmlRes.text).not.toContain('voice-wave');
    expect(htmlRes.text).not.toContain('tier-tag');
    expect(htmlRes.text).not.toContain('call-badge');
    expect(htmlRes.text).not.toContain('empress-plate');

    const cssRes = await request(app).get('/v2/styles.css');
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers['content-type']).toContain('text/css');
    expect(cssRes.text).not.toContain('border-left-color');
    expect(cssRes.text).not.toContain('border-left: 3px');

    const jsRes = await request(app).get('/v2/app.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers['content-type']).toContain('application/javascript');
  });
});
