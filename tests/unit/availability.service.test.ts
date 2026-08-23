import { describe, it, expect } from 'vitest';
import { computeValidCandidates, cdmxDateOf, CandidateSlot } from '../../src/server/services/availability.service.js';

/**
 * Fixed reference clock: Monday 2026-08-24, 09:00 CDMX (15:00 UTC).
 * 2026-08-24 is a Monday; default templates are 10:00, 11:30, 14:00, 15:30, 17:00.
 */
const NOW = new Date('2026-08-24T15:00:00Z');

const BASE = {
  templatesCdmx: ['10:00', '11:30', '14:00', '15:30', '17:00'],
  durationMinutes: 45,
  bufferMinutes: 10,
  workdaysIso: [1, 2, 3, 4, 5],
  daysAhead: 7,
  minLeadTimeMinutes: 120,
  busyRanges: [],
  existingHolds: [],
};

function ids(result: CandidateSlot[]): string[] {
  return result.map((c) => c.slotId);
}

describe('Availability Engine — computeValidCandidates', () => {
  it('generates deterministic template slots with seed-compatible IDs', () => {
    const result = computeValidCandidates({ ...BASE, now: NOW });
    // Monday: 10:00 hidden by 2h lead time (16:00Z < 17:00Z cutoff), rest visible
    expect(ids(result)).toContain('slot_2026-08-24_1130');
    expect(ids(result)).toContain('slot_2026-08-24_1700');
    expect(ids(result)).not.toContain('slot_2026-08-24_1000');

    const slot = result.find((c) => c.slotId === 'slot_2026-08-24_1130')!;
    expect(slot.startUtcIso).toBe('2026-08-24T17:30:00.000Z');
    expect(slot.endUtcIso).toBe('2026-08-24T18:15:00.000Z');
    expect(slot.dateCdmx).toBe('2026-08-24');
  });

  it('excludes days outside the configured workdays', () => {
    // BASE configures Mon-Fri only; weekends must vanish
    const saturday = new Date('2026-08-22T15:00:00Z'); // Saturday 09:00 CDMX
    const result = computeValidCandidates({ ...BASE, now: saturday, daysAhead: 1 });
    const dates = new Set(result.map((c) => c.dateCdmx));
    expect(dates.has('2026-08-22')).toBe(false);
    expect(dates.has('2026-08-23')).toBe(false); // Sunday

    // With all 7 days enabled (current production setting), Saturday appears
    const allDays = computeValidCandidates({
      ...BASE,
      workdaysIso: [0, 1, 2, 3, 4, 5, 6],
      now: saturday,
      daysAhead: 1,
    });
    expect(new Set(allDays.map((c) => c.dateCdmx)).has('2026-08-22')).toBe(true);
  });

  it('hides slots starting before the minimum lead time today, shows them on later days', () => {
    const result = computeValidCandidates({ ...BASE, now: NOW });
    // Today (Mon): only slots >= 17:00Z survive; tomorrow all 5 templates appear
    const today = result.filter((c) => c.dateCdmx === '2026-08-24');
    const tuesday = result.filter((c) => c.dateCdmx === '2026-08-25');
    expect(today.map((c) => c.slotId)).toEqual([
      'slot_2026-08-24_1130',
      'slot_2026-08-24_1400',
      'slot_2026-08-24_1530',
      'slot_2026-08-24_1700',
    ]);
    expect(tuesday).toHaveLength(5);
  });

  it('blocks a slot overlapping a calendar busy event', () => {
    const result = computeValidCandidates({
      ...BASE,
      now: NOW,
      daysAhead: 1,
      busyRanges: [{ start: new Date('2026-08-25T17:00:00Z'), end: new Date('2026-08-25T18:00:00Z') }],
    });
    const tuesdayIds = ids(result).filter((id) => id.startsWith('slot_2026-08-25'));
    expect(tuesdayIds).not.toContain('slot_2026-08-25_1130'); // 17:30-18:15Z overlaps busy 17:00-18:00Z
    expect(tuesdayIds).toContain('slot_2026-08-25_1400'); // 20:00Z is clear
  });

  it('enforces the buffer AFTER a busy event ends', () => {
    const result = computeValidCandidates({
      ...BASE,
      now: NOW,
      daysAhead: 1,
      busyRanges: [{ start: new Date('2026-08-25T15:30:00Z'), end: new Date('2026-08-25T15:51:00Z') }],
    });
    const tuesdayIds = ids(result).filter((id) => id.startsWith('slot_2026-08-25'));
    // Busy ends 09:51 CDMX; 10:00 slot leaves only a 9-minute gap → blocked
    expect(tuesdayIds).not.toContain('slot_2026-08-25_1000');
  });

  it('allows exactly-buffer-sized gaps after a busy event', () => {
    const result = computeValidCandidates({
      ...BASE,
      now: NOW,
      daysAhead: 1,
      busyRanges: [{ start: new Date('2026-08-25T15:30:00Z'), end: new Date('2026-08-25T15:50:00Z') }],
    });
    const tuesdayIds = ids(result).filter((id) => id.startsWith('slot_2026-08-25'));
    // Busy ends 09:50 CDMX; 10:00 start leaves exactly 10 minutes → allowed
    expect(tuesdayIds).toContain('slot_2026-08-25_1000');
  });

  it('enforces the buffer BEFORE a busy event starts', () => {
    const result = computeValidCandidates({
      ...BASE,
      now: NOW,
      daysAhead: 1,
      busyRanges: [{ start: new Date('2026-08-25T18:20:00Z'), end: new Date('2026-08-25T19:00:00Z') }],
    });
    const tuesdayIds = ids(result).filter((id) => id.startsWith('slot_2026-08-25'));
    // 11:30 slot ends 12:15 CDMX (18:15Z); busy starts 12:20 CDMX — only 5 min gap → blocked
    expect(tuesdayIds).not.toContain('slot_2026-08-25_1130');
  });

  it('treats existing DB holds like calendar busy time', () => {
    const result = computeValidCandidates({
      ...BASE,
      now: NOW,
      daysAhead: 1,
      existingHolds: [{ start: new Date('2026-08-25T20:00:00Z'), end: new Date('2026-08-25T20:45:00Z') }],
    });
    const tuesdayIds = ids(result).filter((id) => id.startsWith('slot_2026-08-25'));
    expect(tuesdayIds).not.toContain('slot_2026-08-25_1400'); // already held/booked
    expect(tuesdayIds).toContain('slot_2026-08-25_1530'); // 90-min gap, buffer satisfied
  });

  it('cdmxDateOf converts UTC instants to the CDMX calendar date', () => {
    // 2026-08-25T02:00:00Z is still 2026-08-24 in CDMX (UTC-6)
    expect(cdmxDateOf(Date.parse('2026-08-25T02:00:00Z'))).toBe('2026-08-24');
    expect(cdmxDateOf(Date.parse('2026-08-25T05:59:00Z'))).toBe('2026-08-24');
    expect(cdmxDateOf(Date.parse('2026-08-25T06:00:00Z'))).toBe('2026-08-25');
  });
});
