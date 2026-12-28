// Calendar-week math in a user's own time zone. Goal progress is "this
// Monday–Sunday", and Monday has to start at the user's midnight, not the
// server's (Vercel runs in UTC).

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** user_settings.timezone is user-writable, so never trust it blindly. */
export function safeTimeZone(tz: string | null | undefined): string {
  return isValidTimeZone(tz) ? tz : 'UTC'
}

type Parts = {
  year: number
  month: number // 1–12
  day: number
  hour: number
  minute: number
  second: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23', // midnight is 00, never 24
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formatters.set(tz, f)
  }
  return f
}

function partsInZone(date: Date, tz: string): Parts {
  const p: Record<string, number> = {}
  for (const part of formatterFor(tz).formatToParts(date)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value)
  }
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    hour: p.hour,
    minute: p.minute,
    second: p.second,
  }
}

// How far the zone's wall clock is ahead of UTC at this instant.
function zoneOffsetMs(date: Date, tz: string): number {
  const p = partsInZone(date, tz)
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return wallAsUtc - Math.floor(date.getTime() / 1000) * 1000
}

// The UTC instant of 00:00 on a calendar date in the zone. `day` may run past
// the end of the month (Date.UTC normalises it). The second pass corrects the
// offset when the date sits across a daylight-saving change.
function localMidnightUtc(year: number, month: number, day: number, tz: string): Date {
  const wall = Date.UTC(year, month - 1, day, 0, 0, 0)
  let t = wall - zoneOffsetMs(new Date(wall), tz)
  t = wall - zoneOffsetMs(new Date(t), tz)
  return new Date(t)
}

/**
 * Monday 00:00 → next Monday 00:00 in the zone, as UTC instants.
 * `end` is EXCLUSIVE: query with `>= start` and `< end`.
 */
export function getWeekRange(now: Date, tz: string): { start: Date; end: Date } {
  const p = partsInZone(now, tz)
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() // 0 = Sunday
  const diffToMonday = dow === 0 ? -6 : 1 - dow
  return {
    start: localMidnightUtc(p.year, p.month, p.day + diffToMonday, tz),
    end: localMidnightUtc(p.year, p.month, p.day + diffToMonday + 7, tz),
  }
}

/** 'YYYY-MM-DD' of the instant on the zone's calendar — one key per local day. */
export function localDateKey(date: Date, tz: string): string {
  const p = partsInZone(date, tz)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}