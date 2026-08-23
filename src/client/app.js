/**
 * LUMINA UMAY — CLIENT CONTROLLER & PAYMENT ENGINE
 * Seamless screen transitions, concurrency soft-locking, and Mercado Pago state handler.
 */

// --- Tier Metadata & Pricing Definitions ---
const TIER_METADATA = {
  '1_carta': {
    name: 'Lectura de 1 Carta',
    price: 150,
    isCall: false,
    turnaround: '24 horas',
    title: 'Lectura de 1 Carta ($150 MXN)',
    description: 'Ideal para responder con precisión una pregunta concreta o tomar una decisión puntual entre dos caminos.'
  },
  '3_cartas': {
    name: 'Lectura de 3 Cartas',
    price: 350,
    isCall: false,
    turnaround: '24 horas',
    title: 'Lectura de 3 Cartas ($350 MXN)',
    description: 'Panorama general de tu situación: origen / pasado, energía presente y consejo directo del oráculo.'
  },
  '5_cartas': {
    name: 'Lectura de 5 Cartas',
    price: 500,
    isCall: false,
    turnaround: '24 horas',
    title: 'Lectura de 5 Cartas ($500 MXN)',
    description: 'Tirada profunda y exhaustiva: raíces, bloqueos ocultos, dinamismo de personas involucradas y desenlace óptimo.'
  },
  'llamada': {
    name: 'Sesión por Llamada',
    price: 450,
    isCall: true,
    turnaround: 'Sesión en vivo (30 min)',
    title: 'Sesión por Llamada ($450 MXN)',
    description: '30 minutos en vivo 1 a 1 con Claudia. Tirada completa, preguntas ilimitadas y diálogo directo.'
  }
};

const VALID_CATEGORIES = ['Amor', 'Trabajo/Dinero', 'Familia', 'Otro'];

window.TIER_METADATA = TIER_METADATA;
window.VALID_CATEGORIES = VALID_CATEGORIES;

// Global App State
const state = {
  activeScreen: 'screen-inicio',
  selectedTier: '1_carta',
  selectedSlotId: null,
  lockToken: null,
  lockExpiresAt: null,
  slots: [],
  slotsByDay: {},
  selectedDay: null,
  wizardStep: 1,
  isSubmitting: false,
  pollTimer: null
};

// ── NAVIGATION CONTROLLER ──
function navigateTo(screenId) {
  const screens = document.querySelectorAll('.screen');
  screens.forEach(s => s.classList.remove('active'));

  const target = document.getElementById(screenId);
  if (target) {
    target.classList.add('active');
    state.activeScreen = screenId;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }

  // Update Navbar & Mobile Tabbar Active States
  const navBtns = document.querySelectorAll('.nav-item, .tab-btn');
  navBtns.forEach(b => b.classList.remove('active'));

  if (screenId === 'screen-inicio') {
    document.getElementById('nav-inicio')?.classList.add('active');
    document.getElementById('d-nav-inicio')?.classList.add('active');
  } else if (screenId === 'screen-lectura') {
    document.getElementById('nav-lectura')?.classList.add('active');
    document.getElementById('d-nav-lectura')?.classList.add('active');
  } else if (screenId === 'screen-sesion') {
    document.getElementById('nav-sesion')?.classList.add('active');
    document.getElementById('d-nav-sesion')?.classList.add('active');
    // Re-entering the booking flow starts at the day picker unless a slot is
    // already held (then jump straight back to the details step).
    showWizardStep(state.selectedSlotId ? 3 : 1);
    loadSlots();
  } else if (screenId === 'screen-sobre') {
    document.getElementById('nav-sobre')?.classList.add('active');
    document.getElementById('d-nav-sobre')?.classList.add('active');
  }
}
window.navigateTo = navigateTo;

// ── TIER SELECTOR (1, 3, 5 CARTAS) ──
function selectTier(tierId) {
  if (!TIER_METADATA[tierId]) return;
  state.selectedTier = tierId;

  // Update hidden tier input
  const tierInput = document.getElementById('tier_id_input');
  if (tierInput) tierInput.value = tierId;

  // Update Segment Buttons
  document.querySelectorAll('.tier-segment-btn').forEach(btn => {
    btn.classList.remove('active');
    btn.setAttribute('aria-selected', 'false');
  });
  const activeBtn = document.getElementById(`tab-${tierId}`);
  if (activeBtn) {
    activeBtn.classList.add('active');
    activeBtn.setAttribute('aria-selected', 'true');
  }

  // Update Price Badges & Labels
  const tierInfo = TIER_METADATA[tierId];
  const price = tierInfo.price;
  const badge = document.getElementById('lectura-price-badge');
  const btnLabel = document.getElementById('btn-price-label');
  const featureTitle = document.getElementById('tier-feature-title');
  const featureDesc = document.getElementById('tier-feature-desc');

  if (badge) badge.textContent = `$${price} MXN`;
  if (btnLabel) btnLabel.textContent = `$${price} MXN`;
  if (featureTitle) featureTitle.textContent = tierInfo.title;
  if (featureDesc) featureDesc.textContent = tierInfo.description;

  // Toggle Dynamic Fields
  const fieldInvolved = document.getElementById('field-involved-names');
  const fieldCore = document.getElementById('field-core-focus');
  const inputCore = document.getElementById('core_focus');

  if (tierId === '1_carta') {
    if (fieldInvolved) fieldInvolved.classList.add('hidden');
    if (fieldCore) fieldCore.classList.add('hidden');
    if (inputCore) inputCore.removeAttribute('required');
  } else if (tierId === '3_cartas') {
    if (fieldInvolved) fieldInvolved.classList.remove('hidden');
    if (fieldCore) fieldCore.classList.add('hidden');
    if (inputCore) inputCore.removeAttribute('required');
  } else if (tierId === '5_cartas') {
    if (fieldInvolved) fieldInvolved.classList.remove('hidden');
    if (fieldCore) fieldCore.classList.remove('hidden');
    if (inputCore) inputCore.setAttribute('required', 'true');
  }
}
window.selectTier = selectTier;

// ── SLOTS & CONCURRENCY ENGINE ──
const DAY_STRIP_LENGTH = 7;

function cdmxDateKey(date) {
  // YYYY-MM-DD as seen from Mexico City
  return date.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
}

function upcomingDayKeys(count) {
  const [y, m, d] = cdmxDateKey(new Date()).split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    // Noon UTC renders back to the intended CDMX calendar date (CDMX is UTC-6 year-round).
    const day = new Date(Date.UTC(y, m - 1, d + i, 12));
    return cdmxDateKey(day);
  });
}

function dayParts(key) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  const weekday = dt.toLocaleDateString('es-MX', { weekday: 'short', timeZone: 'America/Mexico_City' }).replace(/\./g, '');
  const dayMonth = dt.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' }).replace(/\./g, '');
  return {
    weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
    date: dayMonth,
  };
}

// ── BOOKING WIZARD (3 STEPS: DAY → TIME → DETAILS) ──
function showWizardStep(step) {
  state.wizardStep = step;

  for (let i = 1; i <= 3; i++) {
    document.getElementById(`wizard-panel-${i}`)?.classList.toggle('active', i === step);
  }
  document.querySelectorAll('.wizard-step-ind').forEach(ind => {
    const n = Number(ind.getAttribute('data-step'));
    ind.classList.toggle('active', n === step);
    ind.classList.toggle('done', n < step);
  });

  if (state.activeScreen === 'screen-sesion') {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('form-llamada')?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start'
    });
  }
}
window.showWizardStep = showWizardStep;

function updateBookingSummary() {
  const slot = state.slots.find(s => s.id === state.selectedSlotId);
  if (!slot) return;

  const parts = dayParts(slot.date || cdmxDateKey(new Date(slot.start_time)));
  const dateEl = document.getElementById('wizard-summary-date');
  const timeEl = document.getElementById('wizard-summary-time');
  if (dateEl) dateEl.textContent = `${parts.weekday} ${parts.date}`;
  if (timeEl) timeEl.textContent = `${slot.time_start} – ${slot.time_end} hrs`;
}

async function loadSlots() {
  const container = document.getElementById('slots-container');
  const strip = document.getElementById('day-strip');
  if (!container || !strip) return;

  try {
    const res = await fetch('/api/slots');
    const data = await res.json();

    if (!data.success || !Array.isArray(data.slots)) {
      throw new Error('bad response');
    }

    state.slots = data.slots;

    // Group slots by CDMX calendar day
    state.slotsByDay = {};
    data.slots.forEach(slot => {
      const key = slot.date || cdmxDateKey(new Date(slot.start_time));
      (state.slotsByDay[key] = state.slotsByDay[key] || []).push(slot);
    });

    renderDayStrip();
  } catch (err) {
    strip.innerHTML = '<div class="slots-empty">No fue posible conectar con el calendario. Por favor intenta de nuevo.</div>';
  } finally {
    document.getElementById('slots-loading-indicator')?.remove();
  }
}
window.loadSlots = loadSlots;

function renderDayStrip() {
  const strip = document.getElementById('day-strip');
  if (!strip) return;

  const keys = upcomingDayKeys(DAY_STRIP_LENGTH);
  strip.innerHTML = '';

  keys.forEach(key => {
    const hasSlots = (state.slotsByDay[key] || []).length > 0;
    const parts = dayParts(key);

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'day-pill' + (hasSlots ? '' : ' empty');
    pill.id = `day-pill-${key}`;
    pill.setAttribute('aria-pressed', state.selectedDay === key ? 'true' : 'false');
    if (!hasSlots) pill.setAttribute('aria-disabled', 'true');

    pill.innerHTML = `
      <div class="day-pill-weekday">${parts.weekday}</div>
      <div class="day-pill-date">${parts.date}</div>
    `;

    if (hasSlots) {
      pill.addEventListener('click', () => selectDay(key, true));
    }
    strip.appendChild(pill);
  });

  // Preselect: previously chosen day if still valid, otherwise first day with availability.
  // Silent preselect (no step advance) — the visitor still chooses explicitly.
  const preferred =
    (state.selectedDay && keys.includes(state.selectedDay) && (state.slotsByDay[state.selectedDay] || []).length > 0)
      ? state.selectedDay
      : keys.find(k => (state.slotsByDay[k] || []).length > 0);

  if (preferred) {
    selectDay(preferred, false);
  } else {
    state.selectedDay = null;
    strip.innerHTML = '<div class="slots-empty">No hay horarios disponibles por el momento. Claudia abrirá nuevos espacios próximamente.</div>';
  }
}

function selectDay(key, advance = true) {
  state.selectedDay = key;

  document.querySelectorAll('.day-pill').forEach(p => {
    p.classList.toggle('selected', p.id === `day-pill-${key}`);
    p.setAttribute('aria-pressed', p.id === `day-pill-${key}` ? 'true' : 'false');
  });

  const chosenLabel = document.getElementById('wizard-chosen-day');
  if (chosenLabel) {
    const parts = dayParts(key);
    chosenLabel.textContent = `${parts.weekday} ${parts.date}`;
  }

  renderTimesForDay(key);

  if (advance) showWizardStep(2);
}

function renderTimesForDay(key) {
  const grid = document.getElementById('slots-grid');
  if (!grid) return;

  grid.innerHTML = '';
  const daySlots = (state.slotsByDay[key] || [])
    .slice()
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

  daySlots.forEach(slot => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `slot-chip ${state.selectedSlotId === slot.id ? 'selected' : ''}`;
    chip.id = `slot-chip-${slot.id}`;
    chip.setAttribute('aria-pressed', state.selectedSlotId === slot.id ? 'true' : 'false');

    const slotDate = new Date(slot.start_time);
    const timeFormatted = slot.time_start || slotDate.toLocaleTimeString('es-MX', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'America/Mexico_City'
    });
    const endTime = slot.time_end
      ? slot.time_end
      : new Date(new Date(slot.start_time).getTime() + 30 * 60 * 1000)
          .toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Mexico_City' });

    chip.innerHTML = `
      <div class="slot-time">${timeFormatted}</div>
      <div class="slot-dur">a ${endTime} hrs</div>
    `;

    chip.addEventListener('click', () => handleSlotSelect(slot.id));
    grid.appendChild(chip);
  });
}

function handleSlotSelection(slotId) {
  return handleSlotSelect(slotId);
}
window.handleSlotSelection = handleSlotSelection;

async function handleSlotSelect(slotId) {
  if (state.selectedSlotId === slotId) {
    // Already holding this slot — just continue to the details step.
    updateBookingSummary();
    showWizardStep(3);
    return;
  }

  try {
    const res = await fetch(`/api/slots/${slotId}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      showToast(data.error || 'Este horario acaba de ser apartado por otra persona.');
      loadSlots();
      return;
    }

    // Lock granted
    state.selectedSlotId = slotId;
    state.lockToken = data.lock_token;
    state.lockExpiresAt = new Date(data.expires_at).getTime();

    const inputSlotId = document.getElementById('selected_slot_id');
    if (inputSlotId) inputSlotId.value = slotId;

    // Update UI chips
    document.querySelectorAll('.slot-chip').forEach(c => {
      c.classList.remove('selected');
      c.setAttribute('aria-pressed', 'false');
    });
    const chip = document.getElementById(`slot-chip-${slotId}`);
    if (chip) {
      chip.classList.add('selected');
      chip.setAttribute('aria-pressed', 'true');
    }

    // Show Lock Banner + advance to details
    updateBookingSummary();
    showWizardStep(3);

    const banner = document.getElementById('slot-lock-banner');
    if (banner) banner.classList.remove('hidden');

  } catch (err) {
    showToast('Error al apartar horario. Revisa tu conexión.');
  }
}

// ── FORM SUBMISSIONS & MERCADO PAGO CHECKOUT ──
async function handleLecturaSubmit(event) {
  if (event) event.preventDefault();
  if (state.isSubmitting) return;

  const name = document.getElementById('customer_name')?.value.trim();
  const email = document.getElementById('customer_email')?.value.trim();
  const phone = document.getElementById('customer_phone')?.value.trim() || undefined;
  const birthdate = document.getElementById('customer_birthdate')?.value;
  const category = document.getElementById('category')?.value;
  const question = document.getElementById('question')?.value.trim();
  const involvedNames = document.getElementById('involved_names')?.value.trim() || undefined;
  const coreFocus = document.getElementById('core_focus')?.value.trim() || undefined;

  if (!name || !email || !birthdate || !category || !question) {
    showToast('Por favor completa todos los campos requeridos.');
    return;
  }

  if (state.selectedTier === '5_cartas' && !coreFocus) {
    showToast('Para la lectura de 5 cartas es necesario indicar qué es lo que más deseas saber.');
    return;
  }

  const payload = {
    tier_id: state.selectedTier,
    customer_name: name,
    customer_email: email,
    customer_phone: phone,
    customer_birthdate: birthdate,
    category: category,
    question: question,
    involved_names: involvedNames,
    core_focus: coreFocus
  };

  await initiateCheckout(payload, document.getElementById('submit-btn'));
}
window.handleLecturaSubmit = handleLecturaSubmit;

async function handleLlamadaSubmit(event) {
  if (event) event.preventDefault();
  if (state.isSubmitting) return;

  const slotId = state.selectedSlotId || document.getElementById('selected_slot_id')?.value;
  const name = document.getElementById('call_customer_name')?.value.trim();
  const email = document.getElementById('call_customer_email')?.value.trim();
  const phone = document.getElementById('call_customer_phone')?.value.trim() || undefined;
  const birthdate = document.getElementById('call_customer_birthdate')?.value;
  const category = document.getElementById('call_category')?.value || 'Otro';
  const question = document.getElementById('call_question')?.value.trim();

  if (!slotId) {
    showToast('Por favor selecciona un horario disponible en el calendario.');
    return;
  }

  if (!name || !email || !birthdate || !question) {
    showToast('Por favor completa todos los datos requeridos para la llamada.');
    return;
  }

  const payload = {
    tier_id: 'llamada',
    slot_id: slotId,
    lock_token: state.lockToken,
    category: category,
    customer_name: name,
    customer_email: email,
    customer_phone: phone,
    customer_birthdate: birthdate,
    question: question
  };

  await initiateCheckout(payload, document.getElementById('call-submit-btn'));
}
window.handleLlamadaSubmit = handleLlamadaSubmit;

async function initiateCheckout(payload, submitBtn) {
  state.isSubmitting = true;
  const originalText = submitBtn ? submitBtn.innerHTML : '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner-dot"></span> Generando enlace seguro...';
  }

  try {
    const res = await fetch('/api/checkout/create-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();

    if (!res.ok || !data.success) {
      showToast(data.error || 'Error al conectar con la pasarela de pagos.');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }
      state.isSubmitting = false;
      return;
    }

    // Redirect to Mercado Pago
    const redirectUrl = data.init_point || data.sandbox_init_point;
    if (redirectUrl) {
      window.location.href = redirectUrl;
    } else {
      showToast('Enlace de pago no disponible.');
      state.isSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }
    }
  } catch (err) {
    showToast('Error de conexión al procesar la solicitud.');
    state.isSubmitting = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalText;
    }
  }
}

// ── FAQ ACCORDION TOGGLE ──
function toggleFaq(itemElement) {
  if (!itemElement) return;
  const wasOpen = itemElement.classList.contains('open');
  document.querySelectorAll('.faq-item').forEach(item => {
    item.classList.remove('open');
    const trigger = item.querySelector('.faq-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  });

  if (!wasOpen) {
    itemElement.classList.add('open');
    const trigger = itemElement.querySelector('.faq-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
  }
}
window.toggleFaq = toggleFaq;

// ── TOAST NOTIFICATIONS ──
function showToast(msg, duration = 4000) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => {
    if (toast) toast.classList.remove('show');
  }, duration);
}
window.showToast = showToast;

// ── POST-PAYMENT POLLING & CONFIRMATION MODAL ──
function checkForRedirectOrder() {
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get('order_id') || params.get('external_reference');

  if (orderId) {
    startOrderPolling(orderId);
  }
}

function startOrderPolling(orderId) {
  const modal = document.getElementById('confirmation-modal');
  const statePolling = document.getElementById('confirmation-polling');
  const stateAsync = document.getElementById('confirmation-success-async');
  const stateCall = document.getElementById('confirmation-success-call');
  const stateOverbooked = document.getElementById('confirmation-overbooked');

  if (modal) modal.classList.remove('hidden');
  if (statePolling) statePolling.classList.remove('hidden');
  if (stateAsync) stateAsync.classList.add('hidden');
  if (stateCall) stateCall.classList.add('hidden');
  if (stateOverbooked) stateOverbooked.classList.add('hidden');

  let attempts = 0;
  const maxAttempts = 30; // ~60 seconds

  state.pollTimer = setInterval(async () => {
    attempts++;
    try {
      const res = await fetch(`/api/orders/${orderId}/status`);
      if (res.ok) {
        const data = await res.json();
        const status = String(data.status || '').toLowerCase();
        if (status === 'approved') {
          clearInterval(state.pollTimer);
          if (statePolling) statePolling.classList.add('hidden');

          if (data.tier_id === 'llamada') {
            if (stateCall) {
              stateCall.classList.remove('hidden');
              const orderIdEl = document.getElementById('call-order-id');
              if (orderIdEl) orderIdEl.textContent = `#${data.order_id || orderId}`;
              if (data.slot) {
                const dateEl = document.getElementById('call-slot-date');
                const timeEl = document.getElementById('call-slot-time');
                if (dateEl) dateEl.textContent = data.slot.date || 'Confirmada';
                if (timeEl) timeEl.textContent = data.slot.time_start ? `${data.slot.time_start} hrs` : 'Horario apartado';
              }
            }
          } else {
            if (stateAsync) {
              stateAsync.classList.remove('hidden');
              const orderIdEl = document.getElementById('async-order-id');
              const emailEl = document.getElementById('async-customer-email');
              if (orderIdEl) orderIdEl.textContent = `#${data.order_id || orderId}`;
              if (emailEl) emailEl.textContent = data.customer_email || 'tu correo';
            }
          }
          return;
        } else if (status === 'overbooked_needs_rescheduling') {
          clearInterval(state.pollTimer);
          if (statePolling) statePolling.classList.add('hidden');
          if (stateOverbooked) stateOverbooked.classList.remove('hidden');
          return;
        }
      }
    } catch (e) {
      // Keep polling
    }

    if (attempts >= maxAttempts) {
      clearInterval(state.pollTimer);
      if (statePolling) {
        statePolling.innerHTML = `
          <div class="modal-icon-badge" aria-hidden="true">✦</div>
          <h2 class="modal-title">Pago en Proceso</h2>
          <p class="modal-description">Tu comprobante está siendo procesado por Mercado Pago. Te notificaremos a tu correo en cuanto se complete la confirmación.</p>
          <button type="button" class="btn-modal-close" id="btn-polling-timeout-back">Volver al Inicio</button>
        `;
        document.getElementById('btn-polling-timeout-back')?.addEventListener('click', closeModalAndGoHome);
      }
    }
  }, 2000);
}

function closeModalAndGoHome() {
  const modal = document.getElementById('confirmation-modal');
  if (modal) modal.classList.add('hidden');
  window.history.replaceState({}, document.title, window.location.pathname);
  navigateTo('screen-inicio');
}
window.closeModalAndGoHome = closeModalAndGoHome;

// ── INITIALIZE EVENT LISTENERS (UNOBTRUSIVE JS) ──
document.addEventListener('DOMContentLoaded', () => {
  // Desktop Top Navigation Links
  document.getElementById('btn-header-home')?.addEventListener('click', () => navigateTo('screen-inicio'));
  document.getElementById('d-nav-inicio')?.addEventListener('click', () => navigateTo('screen-inicio'));
  document.getElementById('d-nav-lectura')?.addEventListener('click', () => navigateTo('screen-lectura'));
  document.getElementById('d-nav-sesion')?.addEventListener('click', () => navigateTo('screen-sesion'));
  document.getElementById('d-nav-sobre')?.addEventListener('click', () => navigateTo('screen-sobre'));

  // Mobile Bottom Tabbar Buttons
  document.getElementById('nav-inicio')?.addEventListener('click', () => navigateTo('screen-inicio'));
  document.getElementById('nav-lectura')?.addEventListener('click', () => navigateTo('screen-lectura'));
  document.getElementById('nav-sesion')?.addEventListener('click', () => navigateTo('screen-sesion'));
  document.getElementById('nav-sobre')?.addEventListener('click', () => navigateTo('screen-sobre'));

  // Hero CTAs
  document.getElementById('btn-hero-lectura')?.addEventListener('click', () => navigateTo('screen-lectura'));
  document.getElementById('btn-hero-sesion')?.addEventListener('click', () => navigateTo('screen-sesion'));

  // Service Cards on Inicio
  document.getElementById('btn-goto-lectura')?.addEventListener('click', () => navigateTo('screen-lectura'));
  document.getElementById('btn-goto-sesion')?.addEventListener('click', () => navigateTo('screen-sesion'));

  // Back Buttons
  document.getElementById('btn-back-lectura')?.addEventListener('click', () => navigateTo('screen-inicio'));
  document.getElementById('btn-back-sesion')?.addEventListener('click', () => navigateTo('screen-inicio'));

  // Cross-screen CTAs (FAQ banner on Inicio, booking CTA on Sobre Claudia)
  document.getElementById('btn-goto-faq')?.addEventListener('click', () => navigateTo('screen-sobre'));
  document.getElementById('btn-about-lectura')?.addEventListener('click', () => navigateTo('screen-lectura'));

  // Tier Selector Segments
  document.querySelectorAll('.tier-segment-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tier = btn.getAttribute('data-tier');
      if (tier) selectTier(tier);
    });
  });

  // Booking Forms
  document.getElementById('booking-form')?.addEventListener('submit', handleLecturaSubmit);
  document.getElementById('form-llamada')?.addEventListener('submit', handleLlamadaSubmit);

  // Booking Wizard Back Navigation
  document.getElementById('wizard-back-to-day')?.addEventListener('click', () => showWizardStep(1));
  document.getElementById('wizard-back-to-time')?.addEventListener('click', () => showWizardStep(2));

  // FAQ Accordion Items
  document.querySelectorAll('.faq-item').forEach(item => {
    const trigger = item.querySelector('.faq-trigger');
    if (trigger) {
      trigger.addEventListener('click', () => toggleFaq(item));
    } else {
      item.addEventListener('click', () => toggleFaq(item));
    }
  });

  // Modal Close Buttons
  document.getElementById('btn-close-modal-async')?.addEventListener('click', closeModalAndGoHome);
  document.getElementById('btn-close-modal-call')?.addEventListener('click', closeModalAndGoHome);
  document.getElementById('btn-close-modal-overbooked')?.addEventListener('click', closeModalAndGoHome);

  // Keyboard activation for role="button" elements (brand link, service cards)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest('[role="button"]');
    if (!el || el.tagName === 'BUTTON' || el.tagName === 'A') return;
    e.preventDefault();
    el.click();
  });

  // Check URL params for order redirect
  checkForRedirectOrder();

  initCosmicHero();
});

/* ── HERO BLACK HOLE (rendered by /blackhole.js) ──────────────────────
   Desktop: hole high-right, scrim left, copy reads on the left.
   Mobile: the arrangement turns through 90° — copy on top under a top
   veil, the hole low and whole in the bottom third. A phone also pays
   for every ray step, so steps/resolution drop there. */
function initCosmicHero() {
  const host = document.getElementById('hero-cosmos');
  if (!host || typeof window.initBlackHole !== 'function') return;

  const narrowMq = window.matchMedia('(max-width: 767px)');

  const layoutFor = (narrow) => narrow
    ? {
        focus: [0.5, 0.84], scrim: 'top', elevation: -8,
        fov: 60, glow: 0.85, steps: 200, resolution: 0.6,
      }
    : {
        focus: [0.72, 0.46], scrim: 'left', elevation: -5.5,
        fov: 42, glow: 1, steps: 300, resolution: 0.7,
      };

  const ctrl = window.initBlackHole(host, layoutFor(narrowMq.matches));
  if (ctrl && typeof narrowMq.addEventListener === 'function') {
    narrowMq.addEventListener('change', (e) => ctrl.set(layoutFor(e.matches)));
  }
}
