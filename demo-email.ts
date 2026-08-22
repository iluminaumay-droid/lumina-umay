/**
 * Live email dispatcher demo.
 *
 * Renders the real Lumina Umay order emails (Claudia notification + customer
 * confirmation) for both product types (async reading & call session) using the
 * console provider — nothing leaves your machine.
 *
 *   npx tsx demo-email.ts
 */
process.env.EMAIL_PROVIDER = 'console';
process.env.CLAUDIA_NOTIFICATION_EMAIL = process.env.CLAUDIA_NOTIFICATION_EMAIL || 'iluminaumay@gmail.com';

// Dynamic imports so the env vars above are read by config at load time.
const { EmailService } = await import('./src/server/services/email.service.js');
const { config } = await import('./src/server/config.js');

const baseOrder = {
  id: 'ord_demo_20260822_001',
  category: 'Trabajo/Dinero',
  customer_birthdate: '1994-03-17',
  status: 'paid',
  email_sent: 0,
  customer_email_sent: 0,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const asyncOrder = {
  ...baseOrder,
  id: 'ord_demo_20260822_001',
  tier_id: '3_cartas',
  amount_mxn: 350,
  customer_name: 'María Fernanda López',
  customer_email: 'maria.fernanda@example.com',
  customer_phone: '+52 55 1234 5678',
  question: 'Voy a recibir la promoción laboral que estoy esperando este mes?',
  involved_names: 'Jorge (mi jefe)',
  core_focus: 'Quiero saber si vale la pena insistir en esta empresa o buscar otra opción.',
  mp_payment_id: '1312345678',
};

const callOrder = {
  ...baseOrder,
  id: 'ord_demo_20260822_002',
  tier_id: 'llamada',
  category: 'Amor',
  amount_mxn: 450,
  customer_name: 'Ana Sofía Ramírez',
  customer_email: 'ana.sofia@example.com',
  customer_phone: null,
  question: 'Qué debo hacer respecto a mi relación actual?',
  involved_names: null,
  core_focus: null,
  slot_id: 'slot_demo_20260829_1800',
  mp_payment_id: '1312345679',
};

const callSlot = {
  date: 'sábado 29 de agosto, 2026',
  time_start: '18:00',
  time_end: '19:00',
};

console.log(`\n\` Email provider activo: ${config.emailProvider}`);
console.log(`\` Notificaciones a Claudia se enviarían a: ${config.claudiaNotificationEmail}\n`);

console.log('═══════════════ EMAIL 1/4 — Claudia (lectura asíncrona) ═══════════════');
await EmailService.sendOrderNotificationToClaudia(asyncOrder);

console.log('═══════════════ EMAIL 2/4 — Cliente (lectura asíncrona) ═══════════════');
await EmailService.sendConfirmationToCustomer(asyncOrder);

console.log('═══════════════ EMAIL 3/4 — Claudia (llamada agendada) ═══════════════');
await EmailService.sendOrderNotificationToClaudia(callOrder, callSlot);

console.log('═══════════════ EMAIL 4/4 — Cliente (llamada agendada) ═══════════════');
await EmailService.sendConfirmationToCustomer(callOrder, callSlot);

console.log(`\n✓ Demo completa — ${EmailService.getCapturedEmails().length} correos generados y capturados (ninguno salió de tu máquina).`);
