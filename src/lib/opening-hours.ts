/**
 * A restaurant's week in Belgrade time, Monday first: [open, close] in minutes after midnight, or null when closed.
 * Closing at or before opening is not supported (no hours past midnight); such a day counts as closed.
 */
export type WeekHours = ([number, number] | null)[];

export const DAYS = ["Ponedeljak", "Utorak", "Sreda", "Četvrtak", "Petak", "Subota", "Nedelja"] as const;

const ZONE = "Europe/Belgrade";
const DAY_MS = 86_400_000;
const PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Belgrade's wall clock for a moment, as if it were UTC; the difference is the zone's offset then. */
function wallClock(at: Date) {
  const p = Object.fromEntries(PARTS.formatToParts(at).map((part) => [part.type, Number(part.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** The moment it is `minute` minutes after midnight in Belgrade, on the Belgrade date `dayStart` (UTC midnight of that date). */
function belgradeMoment(dayStart: number, minute: number) {
  const guess = dayStart + minute * 60_000;
  const first = guess - (wallClock(new Date(guess)) - guess);
  // A second pass uses the offset at the found moment, which differs from the guess's around a clock change.
  return guess - (wallClock(new Date(first)) - first);
}

/** Reads hours saved as JSON, ignoring anything malformed; null means always open. */
export function parseHours(value: unknown): WeekHours | null {
  if (!Array.isArray(value) || value.length !== 7) return null;
  return value.map((day) =>
    Array.isArray(day) && day.length === 2 && day.every((n) => Number.isInteger(n) && n >= 0 && n <= 1440) && day[1] > day[0]
      ? [day[0], day[1]]
      : null,
  );
}

/**
 * When a restaurant must confirm an order that reached it at `from`: `minutes` of its opening hours later.
 * An order at 21:55 for a place closing at 22:00 is due 10 minutes after it opens next day.
 */
export function confirmDeadline(from: Date, hours: WeekHours | null, minutes = 15): Date {
  if (!hours || hours.every((day) => day === null)) return new Date(from.getTime() + minutes * 60_000);
  const local = wallClock(from);
  let dayStart = local - (local % DAY_MS);
  let left = minutes * 60_000;
  let cursor = from.getTime();
  for (let i = 0; i < 8; i++, dayStart += DAY_MS) {
    // 1970-01-01 was a Thursday; Monday is day 0 here.
    const day = hours[(Math.floor(dayStart / DAY_MS) + 3) % 7];
    if (!day) continue;
    const open = belgradeMoment(dayStart, day[0]);
    const close = belgradeMoment(dayStart, day[1]);
    const start = Math.max(cursor, open);
    if (start >= close) continue;
    if (close - start >= left) return new Date(start + left);
    left -= close - start;
    cursor = close;
  }
  return new Date(from.getTime() + minutes * 60_000);
}

/** "08:00" ↔ 480 for the admin form. */
export const toTime = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
export function fromTime(text: string) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute <= 1440 ? minute : null;
}
