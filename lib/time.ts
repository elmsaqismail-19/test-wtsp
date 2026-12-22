// Time-zone and working-hours helpers. No external dependencies.

export type Schedule = {
  timezone: string; // IANA name, e.g. "Africa/Casablanca"
  workDays: number[]; // 0 = Sunday … 6 = Saturday
  workStart: string; // "09:00"
  workEnd: string; // "18:00" (if earlier than workStart, the shift runs past midnight)
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Offset of `tz` from UTC at instant `ms`, in milliseconds. */
export function tzOffsetMs(ms: number, tz: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** "YYYY-MM-DD" of the instant in the given time zone. */
export function localDateString(date: Date, tz: string): string {
  const local = new Date(date.getTime() + tzOffsetMs(date.getTime(), tz));
  return local.toISOString().slice(0, 10);
}

/** "HH:MM" of the instant in the given time zone. */
export function localTimeString(date: Date, tz: string): string {
  const local = new Date(date.getTime() + tzOffsetMs(date.getTime(), tz));
  return local.toISOString().slice(11, 16);
}

/** UTC instant of local midnight at the start of `dateStr` in `tz`. */
export function startOfLocalDay(dateStr: string, tz: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const off1 = tzOffsetMs(guess, tz);
  let t = guess - off1;
  const off2 = tzOffsetMs(t, tz);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function hhmmToMinutes(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
}

/**
 * Seconds between `start` and `end` that fall inside the working schedule.
 * A customer who writes at 21:00 and gets a reply at 09:05 next morning
 * (shift starting 09:00) has waited 5 working minutes, not 12 hours.
 */
export function businessSeconds(start: Date, end: Date, s: Schedule): number {
  let t = start.getTime();
  const stop = Math.min(end.getTime(), t + 31 * 86_400_000); // cap at 31 days
  if (stop <= t) return 0;

  const open = hhmmToMinutes(s.workStart);
  const close = hhmmToMinutes(s.workEnd);
  const overnight = close <= open;
  const days = new Set(s.workDays);
  const offsetCache = new Map<number, number>(); // offsets change at most on 15-minute boundaries

  let total = 0;
  while (t < stop) {
    const next = Math.min(Math.floor(t / 60_000) * 60_000 + 60_000, stop);
    const block = Math.floor(t / 900_000);
    let off = offsetCache.get(block);
    if (off === undefined) {
      off = tzOffsetMs(block * 900_000, s.timezone);
      offsetCache.set(block, off);
    }
    const local = new Date(t + off);
    const minuteOfDay = local.getUTCHours() * 60 + local.getUTCMinutes();
    const inHours = overnight
      ? minuteOfDay >= open || minuteOfDay < close
      : minuteOfDay >= open && minuteOfDay < close;
    if (inHours && days.has(local.getUTCDay())) total += next - t;
    t = next;
  }
  return total / 1000;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  const min = Math.round(seconds / 60);
  if (min < 1) return "< 1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}
