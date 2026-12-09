/**
 * LUMINA UMAY /v2 — "Imprenta de Tarot" Client Controller
 * Wired directly to /api/* endpoints without touching /.
 */

const V2_TIERS = {
  consulta_rapida: {
    name: 'Pregunta Rápida',
    price: 50,
    desc: 'Una pregunta directa y concreta. Respuesta breve y clara en audio de WhatsApp.'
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
  llamada: {
    name: 'Sesión por Llamada',
    price: 450,
    desc: 'Conversación en vivo 1 a 1 de 30 minutos con preguntas ilimitadas.'
  }
};

const v2State = {
  tier: 'consulta_rapida',
  slots: [],
  slotsByDay: {},
  selectedDay: null,
  selectedSlotId: null,
  lockToken: null,
  promo: { lectura: null, llamada: null },
  adminCode: null,
  isSubmitting: false,
  pollTimer: null
};

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTH_NAMES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function formatDayShort(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DAY_NAMES[dt.getUTCDay()]} ${d} ${MONTH_NAMES[m - 1]}`;
}

function showToast(msg) {
  const el = document.getElementById('v2-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  window.setTimeout(() => el.classList.remove('visible'), 4200);
}

function setSelectedTier(tierId) {
  if (!V2_TIERS[tierId] || tierId === 'llamada') return;
  v2State.tier = tierId;

  const tierInput = document.getElementById('v2-tier-input');
  if (tierInput) tierInput.value = tierId;

  document.querySelectorAll('.ledger-row[data-tier]').forEach(btn => {
    const active = btn.getAttribute('data-tier') === tierId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });

  const info = V2_TIERS[tierId];
  const priceLabel = v2State.promo.lectura ? '$0 MXN' : `$${info.price} MXN`;

  const titleEl = document.getElementById('v2-selected-tier-title');
  const priceEl = document.getElementById('v2-selected-tier-price');
  const descEl = document.getElementById('v2-selected-tier-desc');
  const btnPriceEl = document.getElementById('v2-lectura-btn-price');
  const continuePriceEl = document.getElementById('v2-continue-price');

  if (titleEl) titleEl.textContent = info.name;
  if (priceEl) priceEl.textContent = priceLabel;
  if (descEl) descEl.textContent = info.desc;
  if (btnPriceEl) btnPriceEl.textContent = priceLabel;
  if (continuePriceEl) continuePriceEl.textContent = priceLabel;

  const involvedWrap = document.getElementById('v2-field-involved');
  const coreWrap = document.getElementById('v2-field-core');
  const coreInput = document.getElementById('v2-core');

  const showInvolved = tierId === '3_cartas' || tierId === '5_cartas';
  const showCore = tierId === '5_cartas';
  involvedWrap?.classList.toggle('hidden', !showInvolved);
  coreWrap?.classList.toggle('hidden', !showCore);
  if (coreInput) {
    if (showCore) coreInput.setAttribute('required', 'true');
    else coreInput.removeAttribute('required');
  }
}

function updateCallPriceLabels() {
  const isFree = Boolean(v2State.promo.llamada);
  const chip = document.getElementById('v2-call-price-chip');
  const btnPrice = document.getElementById('v2-call-btn-price');
  if (chip) chip.textContent = isFree ? '$0 MXN con tu código' : '$450 MXN';
  if (btnPrice) btnPrice.textContent = isFree ? '$0 MXN' : '$450 MXN';
}

function setPromoHint(which, text, stateKind) {
  const el = document.getElementById(`v2-promo-hint-${which}`);
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hint-ok', 'hint-err');
  if (stateKind === 'ok') el.classList.add('hint-ok');
  if (stateKind === 'err') el.classList.add('hint-err');
}

async function validatePromo(which) {
  const input = document.getElementById(`v2-promo-${which}`);
  const code = input ? input.value.trim().toUpperCase() : '';

  if (!code) {
    v2State.promo[which] = null;
    setPromoHint(which, 'Si tienes un código, escríbelo aquí.', '');
    if (which === 'lectura') setSelectedTier(v2State.tier);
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
      v2State.promo[which] = null;
      v2State.adminCode = code;
      setPromoHint(which, data.message || 'Modo administración activado.', 'ok');
      await loadSlots();
    } else if (data.valid && data.kind === 'free') {
      v2State.promo[which] = code;
      setPromoHint(which, data.message || 'Código aplicado.', 'ok');
    } else {
      v2State.promo[which] = null;
      setPromoHint(which, data.message || 'Código no válido.', 'err');
    }
  } catch {
    setPromoHint(which, 'No pudimos verificar el código ahora.', 'err');
  }

  if (which === 'lectura') setSelectedTier(v2State.tier);
  if (which === 'llamada') updateCallPriceLabels();
}

/* ── LIVE CALL WIZARD & SLOTS ── */
function setWizardStep(step) {
  [1, 2, 3].forEach(n => {
    document.getElementById(`v2-wiz-${n}`)?.classList.toggle('active', n === step);
  });
  document.querySelectorAll('.wizard-step').forEach(ind => {
    const n = Number(ind.getAttribute('data-step'));
    ind.classList.toggle('active', n === step);
    ind.classList.toggle('done', n < step);
  });
}

async function loadSlots() {
  const loadingEl = document.getElementById('v2-slots-loading');
  const dayGrid = document.getElementById('v2-day-grid');
  if (loadingEl) loadingEl.textContent = 'Consultando horarios disponibles...';

  try {
    let slots = [];
    if (v2State.adminCode) {
      const res = await fetch('/api/slots/admin-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_code: v2State.adminCode })
      });
      const data = await res.json();
      slots = Array.isArray(data.slots) ? data.slots : [];
    } else {
      const res = await fetch('/api/slots');
      const data = await res.json();
      slots = Array.isArray(data.slots) ? data.slots : [];
    }

    v2State.slots = slots;
    const grouped = {};
    slots.forEach(s => {
      if (!grouped[s.date]) grouped[s.date] = [];
      grouped[s.date].push(s);
    });
    v2State.slotsByDay = grouped;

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

      const nameSpan = document.createElement('span');
      nameSpan.className = 'day-btn-name';
      nameSpan.textContent = formatDayShort(dateKey);

      const countSpan = document.createElement('span');
      countSpan.className = 'day-btn-count';
      countSpan.textContent = activeCount === 1 ? '1 horario' : `${activeCount} horarios`;

      btn.appendChild(nameSpan);
      btn.appendChild(countSpan);
      btn.addEventListener('click', () => {
        v2State.selectedDay = dateKey;
        renderTimeGrid(dateKey);
        setWizardStep(2);
      });
      dayGrid?.appendChild(btn);
    });

    if (v2State.selectedDay && grouped[v2State.selectedDay]) {
      renderTimeGrid(v2State.selectedDay);
    }
  } catch {
    if (loadingEl) loadingEl.textContent = 'Error al cargar horarios. Recarga la página.';
  }
}

function renderTimeGrid(dateKey) {
  const label = document.getElementById('v2-chosen-day-label');
  const grid = document.getElementById('v2-time-grid');
  if (label) label.textContent = formatDayShort(dateKey);
  if (!grid) return;

  grid.replaceChildren();
  const daySlots = v2State.slotsByDay[dateKey] || [];

  daySlots.forEach(slot => {
    const isCancelled = String(slot.status).toUpperCase() === 'CANCELLED';
    const timeBtn = document.createElement('button');
    timeBtn.type = 'button';
    timeBtn.className = 'time-btn';
    if (slot.id === v2State.selectedSlotId) timeBtn.classList.add('selected');
    if (isCancelled) timeBtn.classList.add('time-btn-removed');
    timeBtn.textContent = `${slot.time_start} hrs`;
    if (!isCancelled) {
      timeBtn.addEventListener('click', () => selectAndLockSlot(slot));
    } else {
      timeBtn.disabled = true;
    }

    if (v2State.adminCode) {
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
      body: JSON.stringify({ admin_code: v2State.adminCode })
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

async function selectAndLockSlot(slot) {
  if (v2State.selectedSlotId && v2State.lockToken && v2State.selectedSlotId !== slot.id) {
    fetch(`/api/slots/${v2State.selectedSlotId}/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lock_token: v2State.lockToken })
    }).catch(() => {});
  }

  try {
    const res = await fetch(`/api/slots/${slot.id}/lock`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Ese horario se acaba de apartar. Elige otro.');
      await loadSlots();
      return;
    }

    v2State.selectedSlotId = slot.id;
    v2State.lockToken = data.lock_token;

    const slotInput = document.getElementById('v2-selected-slot-id');
    if (slotInput) slotInput.value = slot.id;

    const dateEl = document.getElementById('v2-summary-date');
    const timeEl = document.getElementById('v2-summary-time');
    if (dateEl) dateEl.textContent = formatDayShort(slot.date);
    if (timeEl) timeEl.textContent = `${slot.time_start} a ${slot.time_end} hrs`;

    document.getElementById('v2-lock-banner')?.classList.remove('hidden');
    setWizardStep(3);
  } catch {
    showToast('No se pudo apartar el horario. Intenta de nuevo.');
  }
}

/* ── CHECKOUT & CONFIRMATION ── */
function showConfirmationPane(paneId) {
  const backdrop = document.getElementById('v2-confirmation-modal');
  backdrop?.classList.remove('hidden');
  ['v2-modal-polling', 'v2-modal-async', 'v2-modal-call', 'v2-modal-overbooked'].forEach(id => {
    document.getElementById(id)?.classList.toggle('hidden', id !== paneId);
  });
}

function renderFreeConfirmation(data, isCall) {
  const orderLabel = `#${data.order_id || ''}`;
  if (isCall) {
    if (data.status === 'OVERBOOKED_NEEDS_RESCHEDULING') {
      const textEl = document.getElementById('v2-overbooked-text');
      if (textEl) textEl.textContent = 'El horario seleccionado se ocupó justo antes de confirmar tu orden. Claudia te escribirá para acordar otro horario.';
      showConfirmationPane('v2-modal-overbooked');
      return;
    }
    const titleEl = document.getElementById('v2-call-title');
    const idEl = document.getElementById('v2-call-order-id');
    const dateEl = document.getElementById('v2-call-date');
    const timeEl = document.getElementById('v2-call-time');
    if (titleEl) titleEl.textContent = 'Sesión confirmada';
    if (idEl) idEl.textContent = orderLabel;
    if (dateEl) dateEl.textContent = (data.slot && data.slot.date) || 'Confirmada';
    if (timeEl) timeEl.textContent = (data.slot && data.slot.time_start) ? `${data.slot.time_start} hrs` : 'Horario apartado';
    showConfirmationPane('v2-modal-call');
    return;
  }

  const titleEl = document.getElementById('v2-async-title');
  const idEl = document.getElementById('v2-async-order-id');
  if (titleEl) titleEl.textContent = 'Lectura confirmada';
  if (idEl) idEl.textContent = orderLabel;
  showConfirmationPane('v2-modal-async');
}

async function submitOrder(payload, submitBtn, isCall) {
  if (v2State.isSubmitting) return;
  v2State.isSubmitting = true;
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
      renderFreeConfirmation(data, isCall);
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
    v2State.isSubmitting = false;
    if (submitBtn) submitBtn.disabled = origDisabled;
  }
}

function handleLecturaSubmit(e) {
  e.preventDefault();
  const tierId = v2State.tier;
  const payload = {
    tier_id: tierId,
    category: document.getElementById('v2-category')?.value || 'Amor',
    customer_name: document.getElementById('v2-name')?.value.trim() || '',
    customer_email: document.getElementById('v2-email')?.value.trim() || '',
    customer_phone: document.getElementById('v2-phone')?.value.trim() || '',
    customer_birthdate: document.getElementById('v2-birthdate')?.value || '',
    question: document.getElementById('v2-question')?.value.trim() || ''
  };

  if (tierId === '3_cartas' || tierId === '5_cartas') {
    const inv = document.getElementById('v2-involved')?.value.trim();
    if (inv) payload.involved_names = inv;
  }
  if (tierId === '5_cartas') {
    const core = document.getElementById('v2-core')?.value.trim();
    if (!core) {
      showToast('Indica qué es lo que más deseas saber para la lectura de 5 cartas.');
      return;
    }
    payload.core_focus = core;
  }

  const promo = document.getElementById('v2-promo-lectura')?.value.trim().toUpperCase();
  if (promo) payload.promo_code = promo;

  submitOrder(payload, document.getElementById('v2-lectura-submit'), false);
}

function handleLlamadaSubmit(e) {
  e.preventDefault();
  if (!v2State.selectedSlotId) {
    showToast('Elige un día y horario primero.');
    return;
  }
  const payload = {
    tier_id: 'llamada',
    slot_id: v2State.selectedSlotId,
    lock_token: v2State.lockToken,
    category: document.getElementById('v2-call-category')?.value || 'Otro',
    customer_name: document.getElementById('v2-call-name')?.value.trim() || '',
    customer_email: document.getElementById('v2-call-email')?.value.trim() || '',
    customer_phone: document.getElementById('v2-call-phone')?.value.trim() || '',
    customer_birthdate: document.getElementById('v2-call-birthdate')?.value || '',
    question: document.getElementById('v2-call-question')?.value.trim() || ''
  };
  const promo = document.getElementById('v2-promo-llamada')?.value.trim().toUpperCase();
  if (promo) payload.promo_code = promo;

  submitOrder(payload, document.getElementById('v2-call-submit'), true);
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

  showConfirmationPane('v2-modal-polling');
  let tries = 0;
  v2State.pollTimer = window.setInterval(async () => {
    tries += 1;
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`);
      if (res.ok) {
        const order = await res.json();
        const st = String(order.status || '').toUpperCase();
        if (st === 'APPROVED' || st === 'PAID') {
          window.clearInterval(v2State.pollTimer);
          const isCall = order.tier_id === 'llamada' || order.tier_id === 'call_session';
          renderFreeConfirmation({ order_id: order.order_id, status: st, slot: order.slot }, isCall);
          return;
        }
        if (st === 'OVERBOOKED_NEEDS_RESCHEDULING') {
          window.clearInterval(v2State.pollTimer);
          showConfirmationPane('v2-modal-overbooked');
          return;
        }
      }
    } catch {
      // Keep polling until max tries
    }
    if (tries >= 15) {
      window.clearInterval(v2State.pollTimer);
      const heading = document.getElementById('v2-modal-heading');
      if (heading) heading.textContent = 'Pago en proceso. Revisa tu correo en unos minutos.';
    }
  }, 2000);
}

function closeConfirmModal() {
  document.getElementById('v2-confirmation-modal')?.classList.add('hidden');
  window.history.replaceState({}, document.title, window.location.pathname);
}

document.addEventListener('DOMContentLoaded', () => {
  // Primary CTA jumps directly from broadsheet ledger to order form and focuses name field
  document.getElementById('v2-continue-consulta')?.addEventListener('click', () => {
    const target = document.getElementById('consulta');
    const nameInput = document.getElementById('v2-name');
    target?.scrollIntoView({ behavior: 'smooth' });
    window.setTimeout(() => nameInput?.focus({ preventScroll: true }), 260);
  });

  // Ledger radio buttons
  document.querySelectorAll('.ledger-row[data-tier]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tier = btn.getAttribute('data-tier');
      if (tier) setSelectedTier(tier);
    });
  });

  // Promo fields
  ['lectura', 'llamada'].forEach(which => {
    const input = document.getElementById(`v2-promo-${which}`);
    input?.addEventListener('change', () => validatePromo(which));
    input?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        validatePromo(which);
      }
    });
  });

  // Forms
  document.getElementById('v2-lectura-form')?.addEventListener('submit', handleLecturaSubmit);
  document.getElementById('v2-llamada-form')?.addEventListener('submit', handleLlamadaSubmit);

  // Wizard back buttons
  document.getElementById('v2-back-day')?.addEventListener('click', () => setWizardStep(1));
  document.getElementById('v2-back-time')?.addEventListener('click', () => setWizardStep(2));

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
  ['v2-close-async', 'v2-close-call', 'v2-close-overbooked'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', closeConfirmModal);
  });
  document.getElementById('v2-btn-upsell-call')?.addEventListener('click', () => {
    closeConfirmModal();
    document.getElementById('llamada')?.scrollIntoView({ behavior: 'smooth' });
  });

  // Privacy modal
  const privacyModal = document.getElementById('v2-privacy-modal');
  const openPrivacy = () => privacyModal?.classList.remove('hidden');
  const closePrivacy = () => privacyModal?.classList.add('hidden');
  document.querySelectorAll('.v2-open-privacy').forEach(btn => btn.addEventListener('click', openPrivacy));
  document.getElementById('v2-close-privacy')?.addEventListener('click', closePrivacy);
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
    document.getElementById('llamada')?.scrollIntoView({ behavior: 'smooth' });
  } else if (tierParam && V2_TIERS[tierParam]) {
    setSelectedTier(tierParam);
  } else {
    setSelectedTier('consulta_rapida');
  }

  loadSlots();
  checkOrderRedirect();
});
