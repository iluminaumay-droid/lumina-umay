import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  BrevoEmailProvider,
  EmailService,
} from '../../src/server/services/email.service.js';
import { config, AppConfig } from '../../src/server/config.js';

/**
 * The Brevo provider is the durable exit from consumer Gmail (whose throttle
 * queue defers real customer mail once the account reputation dips). These
 * tests pin the HTTP contract against api.brevo.com and the graceful-fallback
 * behaviour shared by the other API providers.
 */
describe('BrevoEmailProvider', () => {
  const payload = {
    to: 'cliente@example.com',
    from: 'Lumina Umay <iluminaumay@gmail.com>',
    subject: 'Confirmación de tu lectura — Lumina Umay',
    text: 'Cuerpo de prueba',
    html: '<p>Cuerpo de prueba</p>',
  };

  const configuredConfig: AppConfig = { ...config, brevoApiKey: 'xkeys-test-123', nodeEnv: 'development' };

  beforeEach(() => {
    EmailService.clearCapturedEmails();
    vi.restoreAllMocks();
  });

  it('posts the Lumina Umay contract to api.brevo.com and records success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ messageId: '<brevo-msg-1@smtp-relay.mailin.fr>' }), { status: 201 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new BrevoEmailProvider(configuredConfig);
    const result = await provider.sendEmail(payload);

    expect(result.success).toBe(true);
    expect(result.provider).toBe('brevo');
    expect(result.fallbackUsed).toBeUndefined();
    expect(result.messageId).toContain('brevo-msg-1');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.headers['api-key']).toBe('xkeys-test-123');
    const body = JSON.parse(init.body);
    // Display name must be stripped to a bare address for sender.email.
    expect(body.sender).toEqual({ name: 'Lumina Umay', email: 'iluminaumay@gmail.com' });
    expect(body.to).toEqual([{ email: 'cliente@example.com' }]);
    expect(body.subject).toContain('Confirmación');
    expect(body.textContent).toContain('Cuerpo de prueba');
    expect(body.htmlContent).toContain('<p>');

    expect(EmailService.getCapturedEmails().length).toBe(1);
  });

  it('returns success:false with a captured fallback when Brevo rejects the key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Invalid key' }), { status: 401 })
    ));

    const result = await new BrevoEmailProvider(configuredConfig).sendEmail(payload);

    expect(result.success).toBe(false);
    expect(result.fallbackUsed).toBe(true);
    expect(result.error).toContain('Invalid key');
    expect(EmailService.getCapturedEmails().length).toBe(1);
  });

  it('falls back without network when BREVO_API_KEY is missing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await new BrevoEmailProvider({ ...config, brevoApiKey: '' }).sendEmail(payload);

    expect(result.success).toBe(true);
    expect(result.fallbackUsed).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Brevo API key not configured'));
  });
});
