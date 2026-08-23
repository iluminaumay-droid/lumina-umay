import { db } from '../db/database.js';
import { config } from '../config.js';
import { SlotService } from './slot.service.js';
import { GoogleCalendarService, BusyRange } from './google-calendar.service.js';

/**
 * Availability Engine
 *
 * Derives bookable slots from Claudia's real availability instead of a fixed
 * seeded schedule:
 *
 *   working-hour templates  −  Google Calendar busy events  −  existing holds
 *   (with a buffer margin applied around every busy interval)
 *
 * Valid candidates are materialized as ordinary `slots` rows (deterministic
 * IDs, same scheme as the seeder), so soft-locking, checkout, webhooks and
 * calendar event creation all keep working unchanged.
 *
 * Claudia's workflow: she simply puts anything she is doing into her Google
 * Calendar. Anything left empty inside working hours is bookable on the site.
 */

export interface CandidateSlot {
  slotId: string;
  startUtcIso: string;
  endUtcIso: string;
  dateCdmx: string;
}

export interface ComputeCandidatesInput {
  templatesCdmx: string[];
  durationMinutes: number;
  bufferMinutes: number;
  workdaysIso: number[];
  daysAhead: number;
  minLeadTimeMinutes: number;
  now: Date;
  busyRanges: BusyRange[];
  existingHolds: BusyRange[];
}

/** CDMX is UTC-6 year-round (Mexico abolished DST in 2022). */
const CDMX_OFFSET_MS = 6 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Returns the CDMX calendar date (YYYY-MM-DD) for a UTC timestamp.
 */
export function cdmxDateOf(utcMs: number): string {
  return new Date(utcMs - CDMX_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Expands an interval by the buffer on both sides, then tests overlap.
 * A candidate may not start less than `buffer` after a busy end, nor end
 * less than `buffer` before a busy start.
 */
function overlapsWithBuffer(candidateStart: number, candidateEnd: number, busyStart: number, busyEnd: number, bufferMs: number): boolean {
  return candidateStart < busyEnd + bufferMs && candidateEnd > busyStart - bufferMs;
}

/**
 * Pure computation: given templates, busy intervals (calendar + DB holds) and
 * policy knobs, returns the deterministic set of bookable candidates.
 */
export function computeValidCandidates(input: ComputeCandidatesInput): CandidateSlot[] {
  const { templatesCdmx, durationMinutes, bufferMinutes, workdaysIso, daysAhead, minLeadTimeMinutes, now, busyRanges, existingHolds } = input;

  const bufferMs = bufferMinutes * 60 * 1000;
  const leadCutoffMs = now.getTime() + minLeadTimeMinutes * 60 * 1000;

  // Merge calendar busy ranges and DB holds into one blocking list.
  const blocking: BusyRange[] = [...busyRanges, ...existingHolds];

  const candidates: CandidateSlot[] = [];
  const todayCdmx = cdmxDateOf(now.getTime());

  for (let dayOffset = 0; dayOffset <= daysAhead; dayOffset++) {
    const dayMs = now.getTime() + dayOffset * 24 * 60 * 60 * 1000;
    const dateStr = cdmxDateOf(dayMs);
    const [y, m, d] = dateStr.split('-').map(Number);

    // Weekday filter (day-of-week of the CDMX calendar date).
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (!workdaysIso.includes(weekday)) continue;

    for (const template of templatesCdmx) {
      const [hourStr, minuteStr] = template.split(':');
      const hour = parseInt(hourStr, 10);
      const minute = parseInt(minuteStr, 10);

      const startUtcMs = Date.UTC(y, m - 1, d, hour + 6, minute); // +6h → UTC from CDMX
      const endUtcMs = startUtcMs + durationMinutes * 60 * 1000;

      // Same-day cutoff: respect the minimum lead time.
      if (dateStr === todayCdmx && startUtcMs < leadCutoffMs) continue;

      // Buffer-aware conflict check against every busy interval.
      const conflicts = blocking.some((b) =>
        overlapsWithBuffer(startUtcMs, endUtcMs, b.start.getTime(), b.end.getTime(), bufferMs)
      );
      if (conflicts) continue;

      candidates.push({
        slotId: `slot_${dateStr}_${pad(hour)}${pad(minute)}`,
        startUtcIso: new Date(startUtcMs).toISOString(),
        endUtcIso: new Date(endUtcMs).toISOString(),
        dateCdmx: dateStr,
      });
    }
  }

  return candidates;
}

/**
 * Orchestrator: refreshes the bookable window. Cached with a short TTL so
 * repeated client polling doesn't hammer the Google FreeBusy API.
 */
export class AvailabilityService {
  private static lastRefreshMs = 0;
  private static inFlight: Promise<void> | null = null;

  static isCalendarConfigured(): boolean {
    return GoogleCalendarService.isConfigured();
  }

  /**
   * Ensures the `slots` table reflects real availability. Safe to call on
   * every request (TTL-cached). Never throws — availability refresh is
   * best-effort and must not take down booking endpoints.
   */
  static async ensureUpcomingSlots(options: { force?: boolean } = {}): Promise<void> {
    if (!config.availabilityEnabled) return;

    const ttlMs = Math.max(5, config.availabilityCacheTtlSeconds) * 1000;
    if (!options.force && Date.now() - this.lastRefreshMs < ttlMs) return;
    if (this.inFlight) return this.inFlight;

    this.inFlight = this.refresh().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private static async refresh(): Promise<void> {
    try {
      const now = SlotService.getCurrentTime();

      // 1. Compute the refresh window in UTC.
      const windowStartIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(); // pad 1 day back for TZ edges
      const windowEndMs = now.getTime() + (config.availabilityDaysAhead + 1) * 24 * 60 * 60 * 1000;
      const windowEndIso = new Date(windowEndMs).toISOString();

      // 2. Fetch Claudia's busy events (empty when calendar not configured).
      let busyRanges: BusyRange[] = [];
      if (this.isCalendarConfigured()) {
        busyRanges = await GoogleCalendarService.getBusyRanges(windowStartIso, windowEndIso);
      }

      // 3. Existing holds (locked/booked) inside the window.
      const holdRows = db
        .prepare(
          `SELECT start_time, end_time FROM slots
           WHERE status NOT IN ('available', 'AVAILABLE')
             AND start_time >= ? AND start_time <= ?`
        )
        .all(windowStartIso, windowEndIso) as { start_time: string; end_time: string }[];
      const existingHolds: BusyRange[] = holdRows.map((r) => ({ start: new Date(r.start_time), end: new Date(r.end_time) }));

      // 4. Compute the valid candidate set.
      const candidates = computeValidCandidates({
        templatesCdmx: config.slotTemplatesCdmx,
        durationMinutes: config.slotDurationMinutes,
        bufferMinutes: config.slotBufferMinutes,
        workdaysIso: config.workdaysIso,
        daysAhead: config.availabilityDaysAhead,
        minLeadTimeMinutes: config.minLeadTimeMinutes,
        now,
        busyRanges,
        existingHolds,
      });
      const validIds = new Set(candidates.map((c) => c.slotId));

      // 5. Reconcile the table.
      const reconcile = db.transaction(() => {
        // Prune any available row that isn't in the current valid set —
        // this clears stale legacy schedules (e.g. old 45-min layouts)
        // even before the calendar is connected. Locked/booked rows are
        // never touched (different status).
        {
          const windowRows = db
            .prepare(
              `SELECT id FROM slots
               WHERE status IN ('available', 'AVAILABLE')
                 AND start_time >= ? AND start_time <= ?`
            )
            .all(windowStartIso, windowEndIso) as { id: string }[];
          const prune = db.prepare(`DELETE FROM slots WHERE id = ? AND status IN ('available', 'AVAILABLE')`);
          for (const row of windowRows) {
            if (!validIds.has(row.id)) prune.run(row.id);
          }
        }

        const insert = db.prepare(`
          INSERT OR IGNORE INTO slots (id, start_time, end_time, status)
          VALUES (?, ?, ?, 'available')
        `);
        for (const c of candidates) {
          insert.run(c.slotId, c.startUtcIso, c.endUtcIso);
        }
      });
      reconcile();

      this.lastRefreshMs = Date.now();
    } catch (err: any) {
      console.warn('[Availability] Refresh skipped:', err?.message || err);
    }
  }
}

export const availabilityService = AvailabilityService;
