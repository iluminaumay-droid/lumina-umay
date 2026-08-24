import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { db } from '../db/database.js';
import { SlotService } from '../services/slot.service.js';
import { AvailabilityService } from '../services/availability.service.js';
import { isAdminCode } from '../services/promo.service.js';
import { syncSlotToSupabase } from '../db/supabase.js';
import { SlotError } from '../types/slot.types.js';
import { SlotIdParamSchema, ReleaseSlotBodySchema, GetSlotsQuerySchema } from '../validators/slot.validator.js';

export const slotsRouter = Router();

/**
 * GET /api/slots
 * Returns all currently available upcoming slots (auto-sweeping expired locks).
 * Refreshes bookable availability from Claudia's calendar first (TTL-cached).
 */
slotsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await AvailabilityService.ensureUpcomingSlots();
    const query = GetSlotsQuerySchema.parse(req.query);
    const filter = query.date || query.from;
    const slots = SlotService.getAvailableSlots(filter);

    return res.status(200).json({
      success: true,
      slots,
    });
  } catch (error) {
    return next(error);
  }
});

/**
 * POST /api/slots/:id/lock
 * Acquires a 15-minute soft lock on the specified slot.
 */
slotsRouter.post('/:id/lock', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Materialize candidates first so freshly-opened calendar windows are lockable.
    await AvailabilityService.ensureUpcomingSlots();
    const params = SlotIdParamSchema.parse(req.params);
    const lockResult = SlotService.acquireSoftLock(params.id);

    return res.status(200).json({
      success: true,
      message: 'Horario apartado temporalmente por 15 minutos',
      slot_id: lockResult.slot_id,
      lock_token: lockResult.lock_token,
      expires_at: lockResult.expires_at,
    });
  } catch (error) {
    if (error instanceof SlotError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        error: error.message,
      });
    }
    return next(error);
  }
});

/**
 * POST /api/slots/:id/remove
 * Owner-only convenience (code from ADMIN_SLOT_CODE): removes a specific time
 * from public availability without touching Claudia's calendar. The row is
 * marked 'cancelled' — the availability engine treats cancelled rows as holds,
 * so the deterministic candidate is never regenerated on later refreshes.
 * Confirmed bookings are refused; those need a refund/reschedule, not a hide.
 */
const removeSlotSchema = z.object({
  admin_code: z.string().trim().min(1),
});

slotsRouter.post('/:id/remove', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const params = SlotIdParamSchema.parse(req.params);
    const body = removeSlotSchema.parse(req.body || {});

    if (!isAdminCode(body.admin_code)) {
      return res.status(403).json({
        success: false,
        error: 'Código de administrador no válido.',
      });
    }

    const slot = SlotService.getSlotById(params.id);
    if (!slot) {
      return res.status(404).json({
        success: false,
        error: 'El horario no fue encontrado.',
      });
    }

    if (['BOOKED', 'booked'].includes(slot.status.toUpperCase())) {
      return res.status(409).json({
        success: false,
        error: 'Este horario ya tiene una reserva confirmada y no puede eliminarse desde el sitio.',
      });
    }

    const nowIso = SlotService.getCurrentIso();
    const result = db.prepare(`
      UPDATE slots
      SET status = 'cancelled',
          locked_at = NULL,
          lock_expires_at = NULL,
          lock_token = NULL,
          updated_at = ?
      WHERE id = ?
        AND status IN ('available', 'AVAILABLE', 'locked', 'SOFT_LOCKED')
    `).run(nowIso, params.id);

    if (result.changes === 0) {
      return res.status(409).json({
        success: false,
        error: 'El horario cambió de estado hace unos segundos. Refresca e intenta de nuevo.',
      });
    }

    const updated = SlotService.getSlotById(params.id);
    if (updated) {
      syncSlotToSupabase(updated as any).catch(() => {});
    }
    // Re-materialize immediately so the client grid reflects the removal.
    await AvailabilityService.ensureUpcomingSlots({ force: true });

    return res.status(200).json({ success: true, message: 'Horario eliminado correctamente.' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Solicitud inválida.' });
    }
    return next(error);
  }
});

/**
 * POST /api/slots/admin-list
 * Owner-only view (admin code required): upcoming slots INCLUDING removed
 * (cancelled) ones, so the on-site panel can toggle times back into
 * existence. Public GET /api/slots stays available-only.
 */
const adminListSchema = z.object({
  admin_code: z.string().trim().min(1),
});

slotsRouter.post('/admin-list', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = adminListSchema.parse(req.body || {});
    if (!isAdminCode(body.admin_code)) {
      return res.status(403).json({ success: false, error: 'Código de administrador no válido.' });
    }

    await AvailabilityService.ensureUpcomingSlots();
    const nowIso = SlotService.getCurrentIso();
    const rows = db.prepare(`
      SELECT * FROM slots
      WHERE start_time >= ?
        AND status IN ('available', 'AVAILABLE', 'cancelled', 'CANCELLED')
      ORDER BY start_time ASC
    `).all(nowIso) as any[];

    const slots = rows.map((s) => {
      // SlotService's CDMX parser is private; mirror its UTC-6 arithmetic here.
      const cdmxClock = (iso: string) => {
        const d = new Date(new Date(iso).getTime() - 6 * 60 * 60 * 1000);
        return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      };
      return {
        id: s.id,
        start_time: s.start_time,
        end_time: s.end_time,
        date: new Date(new Date(s.start_time).getTime() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10),
        time_start: cdmxClock(s.start_time),
        time_end: cdmxClock(s.end_time),
        status: String(s.status).toUpperCase(),
      };
    });

    return res.status(200).json({ success: true, slots });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Solicitud inválida.' });
    }
    return next(error);
  }
});

/**
 * POST /api/slots/:id/restore
 * Owner-only counterpart to /remove: brings a removed time back into public
 * availability. Calendar busy events still win — the next availability
 * refresh prunes the slot again if Claudia is busy then.
 */
slotsRouter.post('/:id/restore', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const params = SlotIdParamSchema.parse(req.params);
    const body = removeSlotSchema.parse(req.body || {});

    if (!isAdminCode(body.admin_code)) {
      return res.status(403).json({ success: false, error: 'Código de administrador no válido.' });
    }

    const nowIso = SlotService.getCurrentIso();
    const result = db.prepare(`
      UPDATE slots
      SET status = 'available',
          locked_at = NULL,
          lock_expires_at = NULL,
          lock_token = NULL,
          updated_at = ?
      WHERE id = ?
        AND status IN ('cancelled', 'CANCELLED')
    `).run(nowIso, params.id);

    if (result.changes === 0) {
      return res.status(409).json({
        success: false,
        error: 'El horario no está eliminado (puede que esté reservado o ya activo).',
      });
    }

    const updated = SlotService.getSlotById(params.id);
    if (updated) {
      syncSlotToSupabase(updated as any).catch(() => {});
    }
    await AvailabilityService.ensureUpcomingSlots({ force: true });

    return res.status(200).json({ success: true, message: 'Horario restaurado correctamente.' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: 'Solicitud inválida.' });
    }
    return next(error);
  }
});

/**
 * POST /api/slots/:id/release
 * Releases a soft lock with the matching lock token.
 */
slotsRouter.post('/:id/release', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const params = SlotIdParamSchema.parse(req.params);
    const body = ReleaseSlotBodySchema.parse(req.body);

    const released = SlotService.releaseSoftLock(params.id, body.lock_token);

    if (!released) {
      return res.status(404).json({
        success: false,
        error: 'El horario no está apartado o el token de bloqueo es inválido.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Horario liberado exitosamente',
    });
  } catch (error) {
    if (error instanceof SlotError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        error: error.message,
      });
    }
    return next(error);
  }
});
