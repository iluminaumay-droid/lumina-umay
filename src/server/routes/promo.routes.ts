import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { checkPromo } from '../services/promo.service.js';

export const promoRouter = Router();

const validateCodeSchema = z.object({
  code: z.string().trim().min(1, 'Escribe un código').max(64),
});

/**
 * POST /api/promo/validate
 * Read-only preview of a promo code for the client hint line. The discount
 * itself is enforced again (transactionally) at checkout time — this endpoint
 * never grants anything.
 */
promoRouter.post('/validate', (req: Request, res: Response, next: NextFunction) => {
  try {
    const { code } = validateCodeSchema.parse(req.body || {});
    return res.status(200).json({
      success: true,
      ...checkPromo(code),
    });
  } catch (error) {
    // Unknown/blank codes are a normal UX outcome, not a server error.
    if (error instanceof z.ZodError) {
      return res.status(200).json({
        success: true,
        valid: false,
        kind: null,
        message: 'Código no válido.',
      });
    }
    return next(error);
  }
});
