import dotenv from 'dotenv';
import path from 'path';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

export type EmailProviderType = 'smtp' | 'resend' | 'brevo' | 'mock' | 'console';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  corsOrigin: string;
  dbPath: string;
  slotLockTtlMinutes: number;
  mpAccessToken: string;
  mpWebhookSecret: string;
  emailProvider: EmailProviderType;
  emailFrom: string;
  claudiaNotificationEmail: string;
  /** Client-facing contact details, shown only inside confirmation emails. */
  supportWhatsApp: string;
  supportEmail: string;
  resendApiKey: string;
  brevoApiKey: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  supabaseUrl: string;
  supabaseServiceKey: string;
  // Availability engine
  availabilityEnabled: boolean;
  slotTemplatesCdmx: string[];
  slotDurationMinutes: number;
  slotBufferMinutes: number;
  minLeadTimeMinutes: number;
  workdaysIso: number[];
  availabilityDaysAhead: number;
  availabilityCacheTtlSeconds: number;
  // Promo codes, calendar feed & owner tools
  adminSlotCode: string;
  calendarFeedToken: string;
  promoIpSalt: string;
  welcomeMaxRedemptions: number;
  welcomePromoEnabled: boolean;
  promoFreeCodes: string[];
  /** Kill switch for the free-booking codes (PROMO_CODES_OFF=1); admin key always works. */
  promoCodesEnabled: boolean;
}

/**
 * Parses "HH:MM,HH:MM,..." slot start-time templates (CDMX local time).
 * Default windows: 9:00-14:00 and 16:00-18:00. Sessions start on the hour
 * and last SLOT_DURATION_MINUTES (30 min), leaving the rest of each hour
 * free so Claudia can prepare between calls and do her async readings.
 */
function parseSlotTemplates(raw: string | undefined): string[] {
  const defaults = [
    '09:00', '10:00', '11:00', '12:00', '13:00',
    '16:00', '17:00',
  ];
  if (!raw || !raw.trim()) return defaults;
  const parsed = raw
    .split(',')
    .map((t) => t.trim())
    .filter((t) => /^\d{1,2}:\d{2}$/.test(t));
  return parsed.length > 0 ? parsed : defaults;
}

/**
 * Parses "1,2,3" ISO weekday numbers (0=Sunday .. 6=Saturday).
 */
function parseWorkdays(raw: string | undefined): number[] {
  if (!raw || !raw.trim()) return [0, 1, 2, 3, 4, 5, 6]; // every day default
  const parsed = raw
    .split(',')
    .map((d) => parseInt(d.trim(), 10))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return parsed.length > 0 ? parsed : [0, 1, 2, 3, 4, 5, 6];
}

/**
 * Parses comma-separated free promo codes into uppercase normalized strings.
 */
function parsePromoFreeCodes(raw: string | undefined, testFallback: string[]): string[] {
  if (raw === undefined) return testFallback;
  return raw
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
}

/**
 * Unit tests manage the slots table themselves, so the availability engine's
 * background reconciliation must stay off in test runs.
 */
const isTestRun = process.env.NODE_ENV === 'test';

export const config: AppConfig = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  dbPath: process.env.DB_PATH || process.env.DATABASE_PATH || (process.env.VERCEL ? '/tmp/lumina_umay.sqlite' : path.join(process.cwd(), 'data', 'lumina_umay.sqlite')),
  slotLockTtlMinutes: parseInt(process.env.SLOT_LOCK_TTL_MINUTES || '15', 10),
  mpAccessToken: process.env.MP_ACCESS_TOKEN || '',
  mpWebhookSecret: process.env.MP_WEBHOOK_SECRET || '',
  emailProvider: (process.env.EMAIL_PROVIDER as EmailProviderType) || 'mock',
  emailFrom: process.env.EMAIL_FROM || 'Lumina Umay <contacto@luminaumay.com>',
  claudiaNotificationEmail: process.env.CLAUDIA_NOTIFICATION_EMAIL || 'claudiamjw187@gmail.com',
  // Contact details revealed ONLY in the post-payment confirmation email —
  // never on the public site (standing design rule).
  supportWhatsApp: process.env.SUPPORT_WHATSAPP || '+52 870 171 3372',
  supportEmail: process.env.SUPPORT_EMAIL || 'iluminaumay@gmail.com',
  resendApiKey: process.env.RESEND_API_KEY || '',
  brevoApiKey: process.env.BREVO_API_KEY || '',
  smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort: parseInt(process.env.SMTP_PORT || '587', 10),
  smtpSecure: process.env.SMTP_SECURE === 'true' || parseInt(process.env.SMTP_PORT || '587', 10) === 465,
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  // SECURITY: credentials are only ever read from the environment — never hardcoded.
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '',
  // Availability engine (see services/availability.service.ts)
  availabilityEnabled: !isTestRun && process.env.AVAILABILITY_ENGINE !== 'off',
  slotTemplatesCdmx: parseSlotTemplates(process.env.SLOT_TEMPLATES),
  slotDurationMinutes: parseInt(process.env.SLOT_DURATION_MINUTES || '30', 10),
  slotBufferMinutes: parseInt(process.env.SLOT_BUFFER_MINUTES || '10', 10),
  minLeadTimeMinutes: parseInt(process.env.MIN_LEAD_TIME_MINUTES || '60', 10),
  workdaysIso: parseWorkdays(process.env.WORKDAYS),
  availabilityDaysAhead: parseInt(process.env.AVAILABILITY_DAYS_AHEAD || '21', 10),
  availabilityCacheTtlSeconds: parseInt(process.env.AVAILABILITY_CACHE_TTL_SECONDS || '60', 10),
  // Promo codes, calendar feed & owner tools (see services/promo.service.ts)
  // In production, sensitive codes default to disabled/empty unless set in env.
  adminSlotCode: isTestRun
    ? (process.env.ADMIN_SLOT_CODE || 'CLAUDIAREMOVE7207')
    : (process.env.ADMIN_SLOT_CODE || ''),
  calendarFeedToken: process.env.CALENDAR_FEED_TOKEN || '',
  promoIpSalt: process.env.PROMO_IP_SALT || 'lumina-umay-promo-salt-v1',
  welcomeMaxRedemptions: parseInt(process.env.WELCOME_MAX_REDEMPTIONS || '50', 10),
  welcomePromoEnabled: isTestRun
    ? process.env.WELCOME_PROMO_ENABLED !== '0'
    : process.env.WELCOME_PROMO_ENABLED === '1',
  promoFreeCodes: parsePromoFreeCodes(
    process.env.PROMO_FREE_CODES,
    isTestRun ? ['RICHARDTEST2004'] : []
  ),
  promoCodesEnabled: process.env.PROMO_CODES_OFF !== '1',
};
