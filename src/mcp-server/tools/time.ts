/**
 * @fileoverview Unix and ISO time parsing and IANA wall-clock resolution.
 * @module mcp-server/tools/time
 */

/** Decimal places to move the epoch's decimal point to obtain milliseconds. */
const epochShifts = { seconds: 3, milliseconds: 0, microseconds: -3, nanoseconds: -6 };
type EpochUnit = keyof typeof epochShifts;
/** Supported units for numeric input and the corresponding interpretation in the result. */
export const epochUnits = Object.keys(epochShifts) as EpochUnit[];

/** Parse decimal digits before converting to Number so nanosecond values never round up. */
export function parseEpoch(value: string | number, unit?: EpochUnit) {
  // These values can stringify in exponential notation and are sub-ms in every unit.
  if (typeof value === 'number' && Math.abs(value) < 0.001) {
    return { epochMs: value < 0 ? -1 : 0, epochUnit: unit ?? 'seconds' };
  }
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match?.[2]) return;
  const whole = match[2].replace(/^0+/, '');
  const length = whole.length;
  const epochUnit =
    unit ??
    (length <= 11
      ? 'seconds'
      : length <= 14
        ? 'milliseconds'
        : length <= 17
          ? 'microseconds'
          : 'nanoseconds');
  const point = Math.max(0, length + epochShifts[epochUnit]);
  const digits = whole + (match[3] ?? '');
  const magnitude = Number(digits.slice(0, point).padEnd(point, '0'));
  const negative = match[1] === '-';
  const remainder = negative && /[1-9]/.test(digits.slice(point));
  const epochMs = negative && (magnitude || remainder) ? -magnitude - Number(remainder) : magnitude;
  return { epochMs, epochUnit };
}

function offsetMs(offset: string) {
  const hours = Number(offset.slice(1, 3));
  const minutes = Number(offset.slice(4, 6));
  const seconds = Number(offset.slice(7));
  return (offset[0] === '-' ? -1000 : 1000) * (hours * 3600 + minutes * 60 + seconds);
}

/** Treat local fields as UTC only for arithmetic. Reject dates that Date would roll forward. */
export function parseIso(value: string) {
  const match =
    /^(\d{4}|[+-]\d{6})-(\d\d)-(\d\d)(?:[Tt ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?([Zz]|[+-](?:[01]\d|2[0-3])(?:[0-5]\d|:[0-5]\d(?::[0-5]\d)?))?$/.exec(
      value,
    );
  if (!match) return;
  const [, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', zone] =
    match;
  const local = `${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.slice(0, 3).padEnd(3, '0')}`;
  const wallMs = Date.parse(`${local}Z`);
  if (!Number.isFinite(wallMs) || new Date(wallMs).toISOString() !== `${local}Z`) return;
  if (!zone) return { wallMs };
  const offset = zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone;
  return { wallMs, offset: zone.length === 1 ? 0 : offsetMs(offset) };
}

/** Intl also accepts fixed offsets on newer runtimes. Require a named zone on every runtime. */
export function zoneFormatter(timeZone: string) {
  if (!/^[A-Za-z][A-Za-z0-9_+./-]*$/.test(timeZone)) return;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return;
  }
}

/** Keep historical offsets with second precision. ICU prints zero as GMT or GMT+00:00. */
export function offsetAt(format: Intl.DateTimeFormat, epochMs: number) {
  const part = format.formatToParts(epochMs).find(({ type }) => type === 'timeZoneName');
  if (!part) throw new Error('Intl did not return a time zone offset.');
  const utcOffset = part.value.slice(3) || '+00:00';
  return { utcOffset, milliseconds: offsetMs(utcOffset) };
}

/** Probe both sides of a possible transition, then round-trip each candidate through the zone. */
export function resolveLocal(format: Intl.DateTimeFormat, wallMs: number) {
  const dayMs = 86_400_000;
  const candidates = new Map<number, string>();
  for (const probe of [wallMs - dayMs, wallMs, wallMs + dayMs]) {
    if (!Number.isFinite(new Date(probe).getTime())) continue;
    const { milliseconds, utcOffset } = offsetAt(format, probe);
    const epochMs = wallMs - milliseconds;
    if (
      Number.isFinite(new Date(epochMs).getTime()) &&
      offsetAt(format, epochMs).milliseconds === milliseconds
    ) {
      candidates.set(epochMs, utcOffset);
    }
  }
  return candidates;
}
