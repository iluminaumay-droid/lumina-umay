/**
 * LUMINA UMAY — CLIENT CONTROLLER & PAYMENT ENGINE
 * Seamless screen transitions, concurrency soft-locking, and Mercado Pago state handler.
 */

// --- Tier Metadata & Pricing Definitions ---
const TIER_METADATA = {
  'consulta_rapida': {
    name: 'Pregunta Rápida',
    price: 50,
    isCall: false,
    turnaround: '24 horas',
    title: 'Pregunta Rápida ($50 MXN)',
    description: 'Una pregunta directa y concreta. Recibes una respuesta breve y clara grabada en audio por WhatsApp en máximo 24 horas.'
  },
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
  pollTimer: null,
  // Validated promo codes per form ('free' kind only — admin codes unlock
  // owner tools instead). Values: null | code string.
  promo: { lectura: null, llamada: null },
  // Owner mode unlocked via CLAUDIAREMOVE7207: time chips become removable.
  adminUnlocked: false,
  adminCode: null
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

  if (badge) badge.textContent = formatTierPrice(tierId);
  if (btnLabel) btnLabel.textContent = formatTierPrice(tierId);
  if (featureTitle) {
    // The title string embeds the list price — keep it consistent with the
    // discounted labels when a free code is applied.
    featureTitle.textContent = tierInfo.title.replace(`$${tierInfo.price} MXN`, formatTierPrice(tierId));
  }
  if (featureDesc) featureDesc.textContent = tierInfo.description;

  // Toggle Dynamic Fields
  const fieldInvolved = document.getElementById('field-involved-names');
  const fieldCore = document.getElementById('field-core-focus');
  const inputCore = document.getElementById('core_focus');

  if (tierId === 'consulta_rapida' || tierId === '1_carta') {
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

// ── PROMO CODES & OWNER MODE ──
// Codes are validated by the server (POST /api/promo/validate) the moment the
// field loses focus; the checkout re-validates transactionally, so this UI is
// only a preview. 'free' codes zero out the displayed price and are sent with
// the order; the owner key unlocks slot removal on the Sesión screen instead.
function formatTierPrice(tierId) {
  const info = TIER_METADATA[tierId];
  if (!info) return '';
  if (state.promo.lectura) return '$0 MXN';
  return `$${info.price} MXN`;
}

function updateCallPriceLabel() {
  const free = !!state.promo.llamada;
  const btnEl = document.getElementById('call-btn-price-label');
  if (btnEl) btnEl.textContent = free ? '$0 MXN' : `$${TIER_METADATA.llamada.price} MXN`;
  const chipEl = document.getElementById('sesion-price-chip');
  if (chipEl) chipEl.textContent = free ? 'GRATIS con tu código' : '$450 MXN';
}

function setPromoHint(which, message, tone) {
  const hint = document.getElementById(`promo-hint-${which}`);
  if (!hint) return;
  hint.textContent = message;
  hint.classList.toggle('promo-hint-ok', tone === 'ok');
  hint.classList.toggle('promo-hint-error', tone === 'error');
}

async function validatePromo(which) {
  const input = document.getElementById(`promo-input-${which}`);
  if (!input) return;
  const raw = input.value.trim();

  if (!raw) {
    // Cleared — drop any previously applied code.
    const hadFree = !!state.promo[which];
    state.promo[which] = null;
    setPromoHint(which, 'Si tienes un código, escríbelo aquí y se aplicará a tu orden.', null);
    if (hadFree && which === 'lectura') selectTier(state.selectedTier);
    if (hadFree && which === 'llamada') updateCallPriceLabel();
    return;
  }

  try {
    const res = await fetch('/api/promo/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: raw })
    });
    const data = await res.json();

    if (!data.valid) {
      state.promo[which] = null;
      setPromoHint(which, data.message || 'Código no válido.', 'error');
      if (which === 'lectura') selectTier(state.selectedTier);
      if (which === 'llamada') updateCallPriceLabel();
      return;
    }

    if (data.kind === 'admin') {
      // Owner key: unlock slot removal rather than discounting anything.
      state.adminUnlocked = true;
      state.adminCode = input.value.trim().toUpperCase();
      const hadFreeBefore = !!state.promo[which];
      state.promo[which] = null;
      // Restore list-price labels — the key replaces any applied discount.
      if (hadFreeBefore && which === 'lectura') selectTier(state.selectedTier);
      if (hadFreeBefore && which === 'llamada') updateCallPriceLabel();
      setPromoHint(which, 'Modo administración activado: ve a los horarios y toca uno para eliminarlo.', 'ok');
      showToast('Modo administración activado.');
      // Re-render any visible time grid so removal affordances appear.
      if (state.selectedDay) renderTimesForDay(state.selectedDay);
      return;
    }

    // Free booking code
    state.promo[which] = raw.toUpperCase();
    setPromoHint(which, data.message || 'Código aplicado: tu consulta será sin costo.', 'ok');
    if (which === 'lectura') selectTier(state.selectedTier);
    if (which === 'llamada') updateCallPriceLabel();
  } catch (err) {
    // Network failure: never keep a code applied that could not be confirmed.
    const hadFree = !!state.promo[which];
    state.promo[which] = null;
    if (hadFree && which === 'lectura') selectTier(state.selectedTier);
    if (hadFree && which === 'llamada') updateCallPriceLabel();
    setPromoHint(which, 'No fue posible validar el código. Intenta de nuevo.', 'error');
  }
}

window.validatePromo = validatePromo;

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
  if (timeEl) {
    const startTime = slot.time_start || new Date(slot.start_time).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Mexico_City' });
    const endTime = slot.time_end || new Date(new Date(slot.start_time).getTime() + 30 * 60 * 1000).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Mexico_City' });
    timeEl.textContent = `${startTime} – ${endTime} hrs`;
  }
}

async function loadSlots() {
  const container = document.getElementById('slots-container');
  const strip = document.getElementById('day-strip');
  if (!container || !strip) return;

  try {
    // Owner mode sees removed (cancelled) times too, so they can be restored.
    const url = (state.adminUnlocked && state.adminCode) ? '/api/slots/admin-list' : '/api/slots';
    const fetchOpts = (state.adminUnlocked && state.adminCode)
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ admin_code: state.adminCode }) }
      : undefined;
    const res = await fetch(url, fetchOpts);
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
    const isRemoved = state.adminUnlocked && ['CANCELLED', 'cancelled'].includes(String(slot.status));
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `slot-chip ${state.selectedSlotId === slot.id ? 'selected' : ''} ${state.adminUnlocked ? 'admin-mode' : ''} ${isRemoved ? 'removed' : ''}`;
    chip.id = `slot-chip-${slot.id}`;
    if (state.adminUnlocked) {
      // Owner mode: a plain action button (no toggle semantics) that flips
      // the slot between available and removed.
      chip.removeAttribute('aria-pressed');
      chip.setAttribute(
        'aria-label',
        isRemoved ? `Restaurar el horario de las ${slot.time_start || ''}` : `Eliminar el horario de las ${slot.time_start || ''}`
      );
    } else {
      chip.setAttribute('aria-pressed', state.selectedSlotId === slot.id ? 'true' : 'false');
    }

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
  // Owner mode: one click toggles the time — crossed-out means removed from
  // public availability, normal means bookable. Fully reversible.
  if (state.adminUnlocked && state.adminCode) {
    const slot = state.slots.find(s => s.id === slotId);
    const isRemoved = slot && ['CANCELLED', 'cancelled'].includes(String(slot.status));
    try {
      const action = isRemoved ? 'restore' : 'remove';
      const res = await fetch(`/api/slots/${encodeURIComponent(slotId)}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_code: state.adminCode })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.error || 'No fue posible cambiar el horario.');
        return;
      }
      showToast(isRemoved ? 'Horario restaurado.' : 'Horario eliminado.');
      if (isRemoved && slot) slot.status = 'AVAILABLE';
      if (!isRemoved && slot) slot.status = 'CANCELLED';
      if (!isRemoved && state.selectedSlotId === slotId) {
        state.selectedSlotId = null;
        state.lockToken = null;
        // Keep the hidden input from pointing at the now-removed slot.
        const hidden = document.getElementById('selected_slot_id');
        if (hidden) hidden.value = '';
        const banner = document.getElementById('slot-lock-banner');
        if (banner) banner.classList.add('hidden');
      }
      loadSlots();
    } catch (err) {
      showToast('Error de conexión al cambiar el horario.');
    }
    return;
  }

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

  if (!name || !email || !phone || !birthdate || !category || !question) {
    showToast('Por favor completa todos los campos requeridos, incluido tu número de WhatsApp.');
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
  // Source of truth is the field itself, not the async blur-validation: a
  // code typed moments before clicking pay must still reach the server (which
  // re-validates transactionally) instead of being silently dropped.
  const promoRaw = document.getElementById('promo-input-lectura')?.value.trim().toUpperCase();
  if (promoRaw) payload.promo_code = promoRaw;

  await initiateCheckout(payload, document.getElementById('submit-btn'), 'lectura');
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

  if (!name || !email || !phone || !birthdate || !question) {
    showToast('Por favor completa todos los datos requeridos para la llamada, incluido tu número de WhatsApp.');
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
  // Same as lectura: the field is authoritative at submit time.
  const promoRaw = document.getElementById('promo-input-llamada')?.value.trim().toUpperCase();
  if (promoRaw) payload.promo_code = promoRaw;

  await initiateCheckout(payload, document.getElementById('call-submit-btn'), 'llamada');
}
window.handleLlamadaSubmit = handleLlamadaSubmit;

async function initiateCheckout(payload, submitBtn, formKind) {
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
      // A rejected promo leaves the field applied client-side — drop it so
      // the retry posts a clean order.
      if (formKind && state.promo[formKind]) {
        state.promo[formKind] = null;
        setPromoHint(formKind, data.error || data.message || 'El código no pudo aplicarse a esta orden.', 'error');
        if (formKind === 'lectura') selectTier(state.selectedTier);
        if (formKind === 'llamada') updateCallPriceLabel();
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
      }
      state.isSubmitting = false;
      return;
    }

    // 100% promo code: the server approved and fulfilled the order inline —
    // no Mercado Pago redirect. Show the confirmation modal directly.
    if (data.free) {
      showFreeConfirmation(data, formKind);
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

// ── FREE-ORDER CONFIRMATION (promo codes WELCOME / RICHARDTEST2004) ──
function showFreeConfirmation(data, formKind) {
  const modal = document.getElementById('confirmation-modal');
  const statePolling = document.getElementById('confirmation-polling');
  const stateAsync = document.getElementById('confirmation-success-async');
  const stateCall = document.getElementById('confirmation-success-call');
  const stateOverbooked = document.getElementById('confirmation-overbooked');

  if (modal) modal.classList.remove('hidden');
  [statePolling, stateAsync, stateCall, stateOverbooked].forEach(el => el && el.classList.add('hidden'));

  const orderId = `#${data.order_id || ''}`;
  const isCall = formKind === 'llamada';

  if (isCall) {
    if (data.status === 'OVERBOOKED_NEEDS_RESCHEDULING') {
      if (stateOverbooked) {
        // Free booking: nothing was paid — swap the panel's payment copy for
        // neutral rescheduling wording.
        const title = stateOverbooked.querySelector('.modal-title');
        if (title) title.textContent = 'Horario No Disponible — Reprogramación';
        const firstPara = stateOverbooked.querySelector('.modal-receipt-box p');
        if (firstPara) firstPara.textContent = 'El horario seleccionado acaba de ser reservado por otra persona.';
        stateOverbooked.classList.remove('hidden');
      }
      return;
    }
    if (stateCall) {
      stateCall.classList.remove('hidden');
      const title = document.getElementById('call-modal-title');
      if (title) title.textContent = '¡Sesión Confirmada!';
      const orderIdEl = document.getElementById('call-order-id');
      if (orderIdEl) orderIdEl.textContent = orderId;
      const dateEl = document.getElementById('call-slot-date');
      const timeEl = document.getElementById('call-slot-time');
      if (dateEl) dateEl.textContent = (data.slot && data.slot.date) || 'Confirmada';
      if (timeEl) timeEl.textContent = (data.slot && data.slot.time_start) ? `${data.slot.time_start} hrs` : 'Horario apartado';
    }
    return;
  }

  if (stateAsync) {
    stateAsync.classList.remove('hidden');
    const title = document.getElementById('async-modal-title');
    if (title) title.textContent = '¡Lectura Confirmada!';
    const orderIdEl = document.getElementById('async-order-id');
    if (orderIdEl) orderIdEl.textContent = orderId;
    const emailEl = document.getElementById('async-customer-email');
    if (emailEl) emailEl.textContent = payloadCustomerEmail(formKind) || 'tu correo';
  }
}

function payloadCustomerEmail(formKind) {
  const id = formKind === 'llamada' ? 'call_customer_email' : 'customer_email';
  return document.getElementById(id)?.value.trim() || '';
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

  // Promo Code Fields — validated on blur / Enter; Enter must not submit the form
  ['lectura', 'llamada'].forEach(which => {
    const input = document.getElementById(`promo-input-${which}`);
    input?.addEventListener('change', () => validatePromo(which));
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        validatePromo(which);
      }
    });
  });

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

  // Modal Close Buttons & Upsell
  document.getElementById('btn-close-modal-async')?.addEventListener('click', closeModalAndGoHome);
  document.getElementById('btn-close-modal-call')?.addEventListener('click', closeModalAndGoHome);
  document.getElementById('btn-close-modal-overbooked')?.addEventListener('click', closeModalAndGoHome);
  document.getElementById('btn-upsell-call')?.addEventListener('click', () => {
    const modal = document.getElementById('confirmation-modal');
    if (modal) modal.classList.add('hidden');
    window.history.replaceState({}, document.title, window.location.pathname);
    navigateTo('screen-sesion');
  });

  // Aviso de Privacidad Modal
  const privacyModal = document.getElementById('privacy-modal');
  const openPrivacy = () => privacyModal?.classList.remove('hidden');
  const closePrivacy = () => privacyModal?.classList.add('hidden');
  document.querySelectorAll('.privacy-link-btn').forEach(btn => {
    btn.addEventListener('click', openPrivacy);
  });
  document.getElementById('btn-close-privacy')?.addEventListener('click', closePrivacy);
  privacyModal?.addEventListener('click', (e) => {
    if (e.target === privacyModal) closePrivacy();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && privacyModal && !privacyModal.classList.contains('hidden')) {
      closePrivacy();
    }
  });

  // Deep-link tier preselection (e.g. /?tier=consulta_rapida for Meta ads)
  const initialTier = new URLSearchParams(window.location.search).get('tier');
  if (initialTier && !new URLSearchParams(window.location.search).get('order_id')) {
    if (initialTier === 'llamada' || initialTier === 'call_session') {
      navigateTo('screen-sesion');
    } else if (TIER_METADATA[initialTier]) {
      selectTier(initialTier);
      navigateTo('screen-lectura');
    }
  }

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
        fov: 60, glow: 0.85, steps: 100, resolution: 0.6,
        maxFps: 30,
      }
    : {
        focus: [0.72, 0.46], scrim: 'left', elevation: -5.5,
        fov: 42, glow: 1, steps: 160, resolution: 0.7,
        maxFps: 30,
      };

  const ctrl = window.initBlackHole(host, layoutFor(narrowMq.matches));
  if (ctrl && typeof narrowMq.addEventListener === 'function') {
    narrowMq.addEventListener('change', (e) => ctrl.set(layoutFor(e.matches)));
  }
}
