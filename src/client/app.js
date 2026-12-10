/**
 * LUMINA UMAY — "Atelier de Terciopelo" Client Controller
 * Wired directly to /api/slots, /api/promo, /api/checkout, and /api/orders endpoints
 * with interruptible exponential ease-out click choreography.
 */

const TIER_METADATA = {
  consulta_rapida: {
    name: 'Pregunta Rápida',
    price: 50,
    desc: 'Una pregunta directa y concreta. Respuesta breve y clara grabada en audio de WhatsApp.'
  },
  '1_carta': {
    name: 'Lectura de 1 Carta',
    price: 150,
    desc: 'Para decidir entre dos caminos o aclarar una pregunta específica de sí o no con contexto.'
  },
  '3_cartas': {
    name: 'Lectura de 3 Cartas',
    price: 350,
    desc: 'Pasado, energía actual y consejo directo. Ideal cuando sientes una situación en movimiento.'
  },
  '5_cartas': {
    name: 'Lectura de 5 Cartas',
    price: 500,
    desc: 'Análisis completo: raíces, bloqueos, personas involucradas y hacia dónde se inclina el camino.'
  },
  'llamada': {
    name: 'Sesión por Llamada',
    price: 450,
    desc: 'Conversación en vivo 1 a 1 de 30 minutos con preguntas ilimitadas.'
  }
};

const VALID_CATEGORIES = ['Amor', 'Trabajo/Dinero', 'Familia', 'Otro'];

window.TIER_METADATA = TIER_METADATA;
window.VALID_CATEGORIES = VALID_CATEGORIES;

const appState = {
  tier: 'consulta_rapida',
  wizardStep: 1,
  slots: [],
  slotsByDay: {},
  selectedDay: null,
  selectedSlotId: null,
  selectedSlot: null,
  lockToken: null,
  lockExpiresAt: 0,
  isLockingSlot: false,
  wizardHeightTimer: null,
  promo: { lectura: null, llamada: null },
  adminCode: null,
  isSubmitting: false,
  pollTimer: null,
  modalTimers: new WeakMap()
};

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTH_NAMES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function formatDayShort(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DAY_NAMES[dt.getUTCDay()]} ${d} ${MONTH_NAMES[m - 1]}`;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  window.setTimeout(() => el.classList.remove('visible'), 4200);
}

function triggerTextSwap(el) {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove('velvet-swap');
  void el.offsetWidth;
  el.classList.add('velvet-swap');
}

function positionMenuIndicator(tierId, instant) {
  const group = document.getElementById('salon-radiogroup');
  const indicator = document.getElementById('salon-menu-indicator');
  const target = group?.querySelector(`.salon-tier[data-tier="${tierId}"]`);
  if (!group || !indicator || !target) return;

  if (instant) {
    indicator.classList.add('is-instant');
  }

  indicator.style.height = `${target.offsetHeight}px`;
  indicator.style.transform = `translateY(${target.offsetTop}px)`;
  group.classList.add('has-indicator');

  if (instant) {
    void indicator.offsetHeight;
    indicator.classList.remove('is-instant');
  }
}

function setCollapsibleField(wrapId, inputId, visible, isRequired) {
  const wrap = document.getElementById(wrapId);
  const input = document.getElementById(inputId);
  if (!wrap) return;

  wrap.classList.toggle('is-collapsed', !visible);
  wrap.setAttribute('aria-hidden', visible ? 'false' : 'true');

  if (input) {
    input.tabIndex = visible ? 0 : -1;
    if (visible && isRequired) {
      input.setAttribute('required', 'true');
    } else {
      input.removeAttribute('required');
    }
  }
}

function setSelectedTier(tierId, options) {
  if (!TIER_METADATA[tierId] || tierId === 'llamada') return;
  const isInit = Boolean(options && options.instant);
  const prevTier = appState.tier;
  appState.tier = tierId;

  const tierInput = document.getElementById('tier_id');
  if (tierInput) tierInput.value = tierId;

  document.querySelectorAll('.salon-tier[data-tier]').forEach(btn => {
    const active = btn.getAttribute('data-tier') === tierId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });

  document.querySelectorAll('.summary-tier-btn[data-tier]').forEach(btn => {
    const active = btn.getAttribute('data-tier') === tierId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  positionMenuIndicator(tierId, isInit);

  const info = TIER_METADATA[tierId];
  const priceLabel = appState.promo.lectura ? '$0 MXN' : `$${info.price} MXN`;

  const titleEl = document.getElementById('selected-tier-title');
  const priceEl = document.getElementById('selected-tier-price');
  const descEl = document.getElementById('selected-tier-desc');
  const btnPriceEl = document.getElementById('lectura-btn-price');
  const continuePriceEl = document.getElementById('continue-price');

  if (titleEl) titleEl.textContent = info.name;
  if (priceEl) priceEl.textContent = priceLabel;
  if (descEl) descEl.textContent = info.desc;
  if (btnPriceEl) btnPriceEl.textContent = priceLabel;
  if (continuePriceEl) continuePriceEl.textContent = priceLabel;

  if (!isInit && prevTier !== tierId) {
    [titleEl, priceEl, descEl, continuePriceEl].forEach(triggerTextSwap);
  }

  const showInvolved = tierId === '3_cartas' || tierId === '5_cartas';
  const showCore = tierId === '5_cartas';
  setCollapsibleField('field-involved', 'involved_names', showInvolved, false);
  setCollapsibleField('field-core', 'core_focus', showCore, true);
}

function updateCallPriceLabels() {
  const isFree = Boolean(appState.promo.llamada);
  const chip = document.getElementById('call-price-chip');
  const btnPrice = document.getElementById('call-btn-price');
  if (chip) chip.textContent = isFree ? '$0 MXN con tu código' : '$450 MXN';
  if (btnPrice) btnPrice.textContent = isFree ? '$0 MXN' : '$450 MXN';
}

function setPromoHint(which, text, stateKind) {
  const el = document.getElementById(`promo-hint-${which}`);
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hint-ok', 'hint-err');
  if (stateKind === 'ok') el.classList.add('hint-ok');
  if (stateKind === 'err') el.classList.add('hint-err');
}

async function validatePromo(which) {
  const input = document.getElementById(`promo-${which}`);
  const code = input ? input.value.trim().toUpperCase() : '';

  if (!code) {
    appState.promo[which] = null;
    setPromoHint(which, 'Si tienes un código, escríbelo aquí.', '');
    if (which === 'lectura') setSelectedTier(appState.tier, { instant: true });
    if (which === 'llamada') updateCallPriceLabels();
    return;
  }

  try {
    const res = await fetch('/api/promo/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await res.json();

    if (data.valid && data.kind === 'admin') {
      appState.promo[which] = null;
      appState.adminCode = code;
      setPromoHint(which, data.message || 'Modo administración activado.', 'ok');
      await loadSlots();
    } else if (data.valid && data.kind === 'free') {
      appState.promo[which] = code;
      setPromoHint(which, data.message || 'Código aplicado.', 'ok');
    } else {
      appState.promo[which] = null;
      setPromoHint(which, data.message || 'Código no válido.', 'err');
    }
  } catch {
    setPromoHint(which, 'No pudimos verificar el código ahora.', 'err');
  }

  if (which === 'lectura') setSelectedTier(appState.tier, { instant: true });
  if (which === 'llamada') updateCallPriceLabels();
}

/* ── LIVE CALL WIZARD & SLOTS ── */
function syncSelectionHighlights() {
  document.querySelectorAll('#day-strip .day-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.day === appState.selectedDay);
  });
  document.querySelectorAll('#slots-grid .time-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.slotId === appState.selectedSlotId);
  });
}

function setWizardStep(step) {
  const prevStep = appState.wizardStep;
  const dirClass = step >= prevStep ? 'dir-forward' : 'dir-back';
  const stage = document.getElementById('wizard-stage');
  const prevHeight = stage ? stage.offsetHeight : 0;

  appState.wizardStep = step;

  [1, 2, 3].forEach(n => {
    const pane = document.getElementById(`wizard-panel-${n}`);
    if (!pane) return;
    pane.classList.remove('dir-forward', 'dir-back');
    const isActive = n === step;
    pane.classList.toggle('active', isActive);
    if (isActive && prevStep !== step && !prefersReducedMotion()) {
      void pane.offsetWidth;
      pane.classList.add(dirClass);
    }
  });

  document.querySelectorAll('.wizard-step').forEach(ind => {
    const n = Number(ind.getAttribute('data-step'));
    const isCurrent = n === step;
    ind.classList.toggle('active', isCurrent);
    ind.classList.toggle('done', n < step);
    const stepBtn = ind.querySelector('.wizard-step-btn');
    if (stepBtn) {
      if (isCurrent) {
        stepBtn.setAttribute('aria-current', 'step');
      } else {
        stepBtn.removeAttribute('aria-current');
      }
    }
  });

  const bar = document.getElementById('wizard-step-bar');
  if (bar) {
    bar.style.transform = `translateX(${(step - 1) * 100}%)`;
  }

  syncSelectionHighlights();

  if (stage && prevStep !== step && prevHeight > 0 && !prefersReducedMotion()) {
    if (appState.wizardHeightTimer) {
      window.clearTimeout(appState.wizardHeightTimer);
      appState.wizardHeightTimer = null;
    }
    stage.style.height = 'auto';
    const nextHeight = stage.offsetHeight;
    if (nextHeight > 0 && Math.abs(nextHeight - prevHeight) > 1) {
      stage.classList.add('is-animating');
      stage.style.height = `${prevHeight}px`;
      void stage.offsetHeight;
      stage.style.height = `${nextHeight}px`;
      appState.wizardHeightTimer = window.setTimeout(() => {
        stage.style.height = '';
        stage.classList.remove('is-animating');
        appState.wizardHeightTimer = null;
      }, 280);
    } else {
      stage.style.height = '';
      stage.classList.remove('is-animating');
    }
  }
}

async function loadSlots() {
  const loadingEl = document.getElementById('slots-loading');
  const dayGrid = document.getElementById('day-strip');
  if (loadingEl) loadingEl.textContent = 'Consultando horarios disponibles...';

  try {
    let slots = [];
    if (appState.adminCode) {
      const res = await fetch('/api/slots/admin-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_code: appState.adminCode })
      });
      const data = await res.json();
      slots = Array.isArray(data.slots) ? data.slots : [];
    } else {
      const res = await fetch('/api/slots');
      const data = await res.json();
      slots = Array.isArray(data.slots) ? data.slots : [];
    }

    // Keep the user's own active soft-locked slot selectable in the UI if they revisit Step 2
    if (
      !appState.adminCode &&
      appState.selectedSlot &&
      appState.lockToken &&
      Date.now() < appState.lockExpiresAt - 5000 &&
      !slots.some(s => s.id === appState.selectedSlot.id)
    ) {
      slots.push({ ...appState.selectedSlot, status: 'AVAILABLE' });
      slots.sort((a, b) => String(a.start_time || '').localeCompare(String(b.start_time || '')));
    }

    appState.slots = slots;
    const grouped = {};
    slots.forEach(s => {
      if (!grouped[s.date]) grouped[s.date] = [];
      grouped[s.date].push(s);
    });
    appState.slotsByDay = grouped;

    if (dayGrid) dayGrid.replaceChildren();
    const dates = Object.keys(grouped).sort();

    if (dates.length === 0) {
      if (loadingEl) loadingEl.textContent = 'Por ahora no hay horarios disponibles. Intenta más tarde.';
      return;
    }

    if (loadingEl) loadingEl.textContent = '';

    dates.forEach(dateKey => {
      const list = grouped[dateKey];
      const activeCount = list.filter(s => String(s.status).toUpperCase() !== 'CANCELLED').length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-btn';
      btn.dataset.day = dateKey;
      if (dateKey === appState.selectedDay) btn.classList.add('selected');

      const nameSpan = document.createElement('span');
      nameSpan.className = 'day-btn-name';
      nameSpan.textContent = formatDayShort(dateKey);

      const countSpan = document.createElement('span');
      countSpan.className = 'day-btn-count';
      countSpan.textContent = activeCount === 1 ? '1 horario' : `${activeCount} horarios`;

      btn.appendChild(nameSpan);
      btn.appendChild(countSpan);
      btn.addEventListener('click', () => {
        appState.selectedDay = dateKey;
        syncSelectionHighlights();
        renderTimeGrid(dateKey, { animate: true });
        setWizardStep(2);
      });
      dayGrid?.appendChild(btn);
    });

    if (appState.selectedDay && grouped[appState.selectedDay]) {
      renderTimeGrid(appState.selectedDay);
    }
  } catch {
    if (loadingEl) loadingEl.textContent = 'Error al cargar horarios. Recarga la página.';
  }
}

function renderTimeGrid(dateKey, opts) {
  const label = document.getElementById('chosen-day-label');
  const grid = document.getElementById('slots-grid');
  if (label) label.textContent = formatDayShort(dateKey);
  if (!grid) return;

  grid.replaceChildren();
  const daySlots = appState.slotsByDay[dateKey] || [];
  const shouldAnimate = Boolean(opts && opts.animate && !prefersReducedMotion());

  daySlots.forEach((slot, idx) => {
    const isCancelled = String(slot.status).toUpperCase() === 'CANCELLED';
    const timeBtn = document.createElement('button');
    timeBtn.type = 'button';
    timeBtn.className = 'time-btn';
    timeBtn.dataset.slotId = slot.id;
    if (slot.id === appState.selectedSlotId) timeBtn.classList.add('selected');
    if (isCancelled) timeBtn.classList.add('time-btn-removed');
    if (shouldAnimate) {
      timeBtn.classList.add('chip-enter');
      timeBtn.style.setProperty('--chip-delay', `${Math.min(idx * 18, 126)}ms`);
    }
    timeBtn.textContent = `${slot.time_start} hrs`;
    if (!isCancelled) {
      timeBtn.addEventListener('click', () => handleSlotSelection(slot.id));
    } else {
      timeBtn.disabled = true;
    }

    if (appState.adminCode) {
      const wrap = document.createElement('div');
      wrap.className = 'time-chip-admin';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'admin-toggle-btn';
      toggle.textContent = isCancelled ? '+' : '×';
      toggle.setAttribute('aria-label', isCancelled ? 'Restaurar horario' : 'Quitar horario');
      toggle.addEventListener('click', () => adminToggleSlot(slot.id, isCancelled));
      wrap.appendChild(timeBtn);
      wrap.appendChild(toggle);
      grid.appendChild(wrap);
    } else {
      grid.appendChild(timeBtn);
    }
  });
}

async function adminToggleSlot(slotId, currentlyCancelled) {
  const endpoint = currentlyCancelled ? `/api/slots/${slotId}/restore` : `/api/slots/${slotId}/remove`;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ admin_code: appState.adminCode })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'No se pudo actualizar el horario.');
      return;
    }
    showToast(currentlyCancelled ? 'Horario restaurado.' : 'Horario ocultado.');
    await loadSlots();
  } catch {
    showToast('Error al actualizar el horario.');
  }
}

function applySlotSummary(slot) {
  const slotInput = document.getElementById('selected-slot-id');
  if (slotInput) slotInput.value = slot.id;

  const dateEl = document.getElementById('summary-date');
  const timeEl = document.getElementById('summary-time');
  if (dateEl) dateEl.textContent = formatDayShort(slot.date);
  if (timeEl) timeEl.textContent = `${slot.time_start} a ${slot.time_end} hrs`;

  document.getElementById('slot-lock-banner')?.classList.remove('hidden');
  triggerTextSwap(document.querySelector('.chosen-slot-bar'));
  syncSelectionHighlights();
}

async function handleSlotSelection(slotId) {
  if (appState.isLockingSlot) return;

  const slot =
    appState.slots.find(s => s.id === slotId) ||
    (appState.selectedSlot && appState.selectedSlot.id === slotId ? appState.selectedSlot : null);
  if (!slot) return;

  // Idempotent fast-path: re-clicking the slot this user already holds
  if (
    appState.selectedSlotId === slot.id &&
    appState.lockToken &&
    Date.now() < appState.lockExpiresAt - 10000
  ) {
    applySlotSummary(slot);
    setWizardStep(3);
    return;
  }

  appState.isLockingSlot = true;
  const allTimeBtns = Array.from(document.querySelectorAll('#slots-grid .time-btn'));
  allTimeBtns.forEach(btn => {
    const isTarget = btn.dataset.slotId === slot.id;
    btn.classList.toggle('selected', isTarget);
    btn.classList.toggle('is-locking', isTarget);
    btn.classList.toggle('is-dimmed', !isTarget);
  });

  const prevSlotId = appState.selectedSlotId;
  const prevLockToken = appState.lockToken;

  try {
    const res = await fetch(`/api/slots/${slot.id}/lock`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) {
      syncSelectionHighlights();
      showToast(data.error || 'Ese horario se acaba de apartar. Elige otro.');
      await loadSlots();
      return;
    }

    appState.selectedSlotId = slot.id;
    appState.selectedSlot = slot;
    appState.lockToken = data.lock_token;
    appState.lockExpiresAt = data.expires_at ? Date.parse(data.expires_at) : Date.now() + 14 * 60 * 1000;

    if (prevSlotId && prevLockToken && prevSlotId !== slot.id) {
      fetch(`/api/slots/${prevSlotId}/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lock_token: prevLockToken })
      }).catch(() => {});
    }

    applySlotSummary(slot);
    setWizardStep(3);
  } catch {
    syncSelectionHighlights();
    showToast('No se pudo apartar el horario. Intenta de nuevo.');
  } finally {
    appState.isLockingSlot = false;
    document.querySelectorAll('#slots-grid .time-btn').forEach(btn => {
      btn.classList.remove('is-locking', 'is-dimmed');
    });
  }
}

window.handleSlotSelection = handleSlotSelection;

/* ── INTERRUPTIBLE MODAL TRANSITIONS ── */
function openModal(el) {
  if (!el) return;
  const pendingTimer = appState.modalTimers.get(el);
  if (pendingTimer) {
    window.clearTimeout(pendingTimer);
    appState.modalTimers.delete(el);
  }
  el.classList.remove('hidden');
  if (prefersReducedMotion()) {
    el.classList.add('is-open');
    return;
  }
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      el.classList.add('is-open');
    });
  });
}

function closeModal(el) {
  if (!el) return;
  const pendingTimer = appState.modalTimers.get(el);
  if (pendingTimer) {
    window.clearTimeout(pendingTimer);
    appState.modalTimers.delete(el);
  }
  el.classList.remove('is-open');
  if (prefersReducedMotion()) {
    el.classList.add('hidden');
    return;
  }
  const timer = window.setTimeout(() => {
    el.classList.add('hidden');
    appState.modalTimers.delete(el);
  }, 200);
  appState.modalTimers.set(el, timer);
}

/* ── CHECKOUT & CONFIRMATION ── */
function showConfirmationPane(paneId) {
  const backdrop = document.getElementById('confirmation-modal');
  openModal(backdrop);
  ['confirmation-polling', 'confirmation-success-async', 'confirmation-success-call', 'confirmation-overbooked'].forEach(id => {
    document.getElementById(id)?.classList.toggle('hidden', id !== paneId);
  });
}

function renderOrderConfirmation(orderData, isCall) {
  if (isCall) {
    if (orderData.status === 'OVERBOOKED_NEEDS_RESCHEDULING') {
      const textEl = document.getElementById('overbooked-text');
      if (textEl) textEl.textContent = 'El horario seleccionado se ocupó justo antes de confirmar tu orden. Claudia te escribirá para acordar otro horario.';
      showConfirmationPane('confirmation-overbooked');
      return;
    }
    const titleEl = document.getElementById('call-title');
    const idEl = document.getElementById('call-order-id');
    const dateEl = document.getElementById('call-date');
    const timeEl = document.getElementById('call-time');
    if (titleEl) titleEl.textContent = 'Sesión confirmada';
    if (idEl) idEl.textContent = `#${orderData.order_id || ''}`;
    if (dateEl) dateEl.textContent = (orderData.slot && orderData.slot.date) || 'Confirmada';
    if (timeEl) timeEl.textContent = (orderData.slot && orderData.slot.time_start) ? `${orderData.slot.time_start} hrs` : 'Horario apartado';
    showConfirmationPane('confirmation-success-call');
    return;
  }

  const titleEl = document.getElementById('async-title');
  const idEl = document.getElementById('async-order-id');
  if (titleEl) titleEl.textContent = 'Lectura confirmada';
  if (idEl) idEl.textContent = `#${orderData.order_id || ''}`;
  showConfirmationPane('confirmation-success-async');
}

async function submitOrder(payload, submitBtn, isCall) {
  if (appState.isSubmitting) return;
  appState.isSubmitting = true;
  const origDisabled = submitBtn ? submitBtn.disabled : false;
  if (submitBtn) submitBtn.disabled = true;

  try {
    const res = await fetch('/api/checkout/create-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      showToast(data.error || 'No se pudo iniciar el pago.');
      return;
    }

    if (data.free) {
      renderOrderConfirmation(data, isCall);
      return;
    }

    const url = data.init_point || data.sandbox_init_point;
    if (url) {
      window.location.href = url;
    } else {
      showToast('Enlace de pago no disponible.');
    }
  } catch {
    showToast('Error de conexión al procesar tu orden.');
  } finally {
    appState.isSubmitting = false;
    if (submitBtn) submitBtn.disabled = origDisabled;
  }
}

function handleLecturaSubmit(e) {
  e.preventDefault();
  const tierId = appState.tier;
  const cat = document.getElementById('category')?.value || 'Amor';
  const payload = {
    tier_id: tierId,
    category: VALID_CATEGORIES.includes(cat) ? cat : 'Otro',
    customer_name: document.getElementById('customer_name')?.value.trim() || '',
    customer_email: document.getElementById('customer_email')?.value.trim() || '',
    customer_phone: document.getElementById('customer_phone')?.value.trim() || '',
    customer_birthdate: document.getElementById('customer_birthdate')?.value || '',
    question: document.getElementById('question')?.value.trim() || ''
  };

  if (tierId === '3_cartas' || tierId === '5_cartas') {
    const inv = document.getElementById('involved_names')?.value.trim();
    if (inv) payload.involved_names = inv;
  }
  if (tierId === '5_cartas') {
    const core = document.getElementById('core_focus')?.value.trim();
    if (!core) {
      showToast('Indica qué es lo que más deseas saber para la lectura de 5 cartas.');
      return;
    }
    payload.core_focus = core;
  }

  const promo = document.getElementById('promo-lectura')?.value.trim().toUpperCase();
  if (promo) payload.promo_code = promo;

  submitOrder(payload, document.getElementById('submit-btn'), false);
}

function handleLlamadaSubmit(e) {
  e.preventDefault();
  if (!appState.selectedSlotId) {
    showToast('Elige un día y horario primero.');
    return;
  }
  const cat = document.getElementById('call_category')?.value || 'Otro';
  const payload = {
    tier_id: 'llamada',
    slot_id: appState.selectedSlotId,
    lock_token: appState.lockToken,
    category: VALID_CATEGORIES.includes(cat) ? cat : 'Otro',
    customer_name: document.getElementById('call_customer_name')?.value.trim() || '',
    customer_email: document.getElementById('call_customer_email')?.value.trim() || '',
    customer_phone: document.getElementById('call_customer_phone')?.value.trim() || '',
    customer_birthdate: document.getElementById('call_customer_birthdate')?.value || '',
    question: document.getElementById('call_question')?.value.trim() || ''
  };
  const promo = document.getElementById('promo-llamada')?.value.trim().toUpperCase();
  if (promo) payload.promo_code = promo;

  submitOrder(payload, document.getElementById('call-submit-btn'), true);
}

function checkOrderRedirect() {
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get('order_id');
  const status = params.get('status');
  if (!orderId) return;
  if (status === 'failure' || status === 'rejected') {
    showToast('El pago no se completó. Puedes intentar nuevamente cuando gustes.');
    return;
  }

  showConfirmationPane('confirmation-polling');
  let tries = 0;
  appState.pollTimer = window.setInterval(async () => {
    tries += 1;
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`);
      if (res.ok) {
        const order = await res.json();
        const st = String(order.status || '').toUpperCase();
        if (st === 'APPROVED' || st === 'PAID') {
          window.clearInterval(appState.pollTimer);
          const isCall = order.tier_id === 'llamada' || order.tier_id === 'call_session';
          renderOrderConfirmation({ order_id: order.order_id, status: st, slot: order.slot }, isCall);
          return;
        }
        if (st === 'OVERBOOKED_NEEDS_RESCHEDULING') {
          window.clearInterval(appState.pollTimer);
          showConfirmationPane('confirmation-overbooked');
          return;
        }
      }
    } catch {
      // Keep polling until max tries
    }
    if (tries >= 15) {
      window.clearInterval(appState.pollTimer);
      const heading = document.getElementById('modal-heading');
      if (heading) heading.textContent = 'Pago en proceso. Revisa tu correo en unos minutos.';
    }
  }, 2000);
}

function closeConfirmModal() {
  closeModal(document.getElementById('confirmation-modal'));
  window.history.replaceState({}, document.title, '/');
}

document.addEventListener('DOMContentLoaded', () => {
  // Primary CTA scrolls to the order form and focuses name input
  document.getElementById('continue-consulta')?.addEventListener('click', () => {
    const target = document.getElementById('consulta');
    const nameInput = document.getElementById('customer_name');
    target?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    window.setTimeout(() => nameInput?.focus({ preventScroll: true }), 260);
  });

  // Borderless velvet menu tier buttons + in-form tier switcher
  document.querySelectorAll('.salon-tier[data-tier], .summary-tier-btn[data-tier]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tier = btn.getAttribute('data-tier');
      if (tier) setSelectedTier(tier);
    });
  });

  // Hero "Llamada 30 min" link smooth scroll + subtle container swap highlight
  document.querySelector('.salon-tier-link')?.addEventListener('click', e => {
    const target = document.getElementById('llamada');
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    triggerTextSwap(document.getElementById('slots-container'));
  });

  // Keep sliding indicator aligned across resize and late font metrics
  window.addEventListener('resize', () => positionMenuIndicator(appState.tier, true));
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => positionMenuIndicator(appState.tier, true));
  }

  // Promo fields
  ['lectura', 'llamada'].forEach(which => {
    const input = document.getElementById(`promo-${which}`);
    input?.addEventListener('change', () => validatePromo(which));
    input?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        validatePromo(which);
      }
    });
  });

  // Forms
  document.getElementById('booking-form')?.addEventListener('submit', handleLecturaSubmit);
  document.getElementById('call-form')?.addEventListener('submit', handleLlamadaSubmit);

  // Wizard back buttons + interactive stepper tabs
  document.getElementById('back-day')?.addEventListener('click', () => setWizardStep(1));
  document.getElementById('back-time')?.addEventListener('click', () => {
    if (appState.selectedDay && appState.slotsByDay[appState.selectedDay]) {
      renderTimeGrid(appState.selectedDay, { animate: true });
    }
    setWizardStep(2);
  });

  document.querySelectorAll('.wizard-step-btn[data-step]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetStep = Number(btn.getAttribute('data-step'));
      if (targetStep === 1) {
        setWizardStep(1);
        return;
      }
      if (targetStep === 2) {
        const dates = Object.keys(appState.slotsByDay).sort();
        if (!appState.selectedDay || !appState.slotsByDay[appState.selectedDay]) {
          if (dates.length === 0) {
            showToast('Primero elige un día disponible.');
            return;
          }
          appState.selectedDay = dates[0];
        }
        renderTimeGrid(appState.selectedDay, { animate: true });
        setWizardStep(2);
        return;
      }
      if (targetStep === 3) {
        if (appState.selectedSlotId) {
          setWizardStep(3);
          return;
        }
        showToast('Elige primero un día y un horario disponible.');
        const dates = Object.keys(appState.slotsByDay).sort();
        if (appState.wizardStep === 1 && dates.length > 0) {
          appState.selectedDay = dates[0];
          renderTimeGrid(appState.selectedDay, { animate: true });
          setWizardStep(2);
        }
      }
    });
  });

  // FAQ accordion
  document.querySelectorAll('.faq-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.faq-row');
      if (!row) return;
      const isOpen = row.classList.contains('open');
      document.querySelectorAll('.faq-row').forEach(r => {
        r.classList.remove('open');
        r.querySelector('.faq-btn')?.setAttribute('aria-expanded', 'false');
      });
      if (!isOpen) {
        row.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });

  // Confirmation modal buttons
  ['close-async-modal', 'close-call-modal', 'close-overbooked-modal'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', closeConfirmModal);
  });
  document.getElementById('btn-upsell-call')?.addEventListener('click', () => {
    closeConfirmModal();
    document.getElementById('llamada')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  });

  // Privacy modal
  const privacyModal = document.getElementById('privacy-modal');
  const openPrivacy = () => openModal(privacyModal);
  const closePrivacy = () => closeModal(privacyModal);
  document.querySelectorAll('.open-privacy-btn').forEach(btn => btn.addEventListener('click', openPrivacy));
  document.getElementById('close-privacy-modal')?.addEventListener('click', closePrivacy);
  privacyModal?.addEventListener('click', e => {
    if (e.target === privacyModal) closePrivacy();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && privacyModal && !privacyModal.classList.contains('hidden')) {
      closePrivacy();
    }
  });

  // Deep-link ?tier=...
  const tierParam = new URLSearchParams(window.location.search).get('tier');
  if (tierParam === 'llamada' || tierParam === 'call_session') {
    setSelectedTier('consulta_rapida', { instant: true });
    document.getElementById('llamada')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  } else if (tierParam && TIER_METADATA[tierParam]) {
    setSelectedTier(tierParam, { instant: true });
  } else {
    setSelectedTier('consulta_rapida', { instant: true });
  }

  loadSlots();
  checkOrderRedirect();
});
