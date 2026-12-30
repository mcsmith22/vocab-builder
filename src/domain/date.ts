import type { StudySession } from './types';

const UTC_ISO_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;

/**
 * Validates strict UTC ISO-8601 timestamps (`YYYY-MM-DDTHH:mm:ssZ` or `.sssZ`)
 * and rejects rolled-over calendar dates such as `2026-02-30T00:00:00.000Z`.
 */
export function isValidUtcIsoTimestamp(value: string): boolean {
  const match = UTC_ISO_PATTERN.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7]) : 0;

  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second &&
    date.getUTCMilliseconds() === ms
  );
}

/**
 * Returns the canonical millisecond UTC ISO-8601 representation (`YYYY-MM-DDTHH:mm:ss.sssZ`),
 * or `undefined` if `value` is not a valid UTC ISO-8601 timestamp.
 */
export function normalizeUtcIsoTimestamp(value: string): string | undefined {
  if (!isValidUtcIsoTimestamp(value)) return undefined;
  return new Date(Date.parse(value)).toISOString();
}

/**
 * Converts a UTC ISO-8601 timestamp to a local calendar date string (`YYYY-MM-DD`)
 * for OKR-5 streak/habit rollups.
 *
 * When `timezoneOffsetMinutes` is provided, it follows `Date.prototype.getTimezoneOffset()`
 * sign convention (`UTC - local` in minutes, e.g. `480` for UTC-8, `-540` for UTC+9).
 */
export function toLocalCalendarDate(utcIso: string, timezoneOffsetMinutes?: number): string {
  if (!isValidUtcIsoTimestamp(utcIso)) {
    throw new RangeError(`Expected a valid UTC ISO-8601 timestamp, received "${utcIso}"`);
  }

  const instantMs = Date.parse(utcIso);

  if (timezoneOffsetMinutes !== undefined) {
    if (!Number.isFinite(timezoneOffsetMinutes)) {
      throw new RangeError(
        `Expected a finite timezoneOffsetMinutes value, received ${String(timezoneOffsetMinutes)}`,
      );
    }
    const shifted = new Date(instantMs - timezoneOffsetMinutes * 60_000);
    const year = shifted.getUTCFullYear();
    const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const local = new Date(instantMs);
  const year = local.getFullYear();
  const month = String(local.getMonth() + 1).padStart(2, '0');
  const day = String(local.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns sorted distinct local calendar dates (`YYYY-MM-DD`) with at least one
 * completed `StudySession`, using `completedAt` when present and falling back to `startedAt`.
 */
export function getDistinctLocalActiveDays(
  sessions: ReadonlyArray<Pick<StudySession, 'status' | 'startedAt' | 'completedAt'>>,
  timezoneOffsetMinutes?: number,
): string[] {
  const days = new Set<string>();
  for (const session of sessions) {
    if (session.status !== 'completed') continue;
    const timestamp = session.completedAt ?? session.startedAt;
    days.add(toLocalCalendarDate(timestamp, timezoneOffsetMinutes));
  }
  return Array.from(days).sort();
}
