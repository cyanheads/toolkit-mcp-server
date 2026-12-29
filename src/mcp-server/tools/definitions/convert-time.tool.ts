/**
 * @fileoverview Clock, epoch and zoned ISO date-time conversion.
 * @module mcp-server/tools/definitions/convert-time.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  epochUnits,
  offsetAt,
  parseEpoch,
  parseIso,
  resolveLocal,
  zoneFormatter,
} from '../time.js';

const epochUnit = z.enum(epochUnits);

/** Convert one instant, sampling the server clock once for the entire response. */
export const convertTimeTool = tool('toolkit_convert_time', {
  title: 'toolkit-mcp-server: convert time',
  description:
    'Read the current time or convert a Unix timestamp or ISO 8601 date and time to UTC and named time zones. Compare JWT and webhook seconds or toolkit_inspect_id milliseconds to the server clock. Supply fromTimeZone only for a date or time without an offset. A skipped or repeated local time requires a new choice.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: false },
  input: z.object({
    time: z
      .union([
        z.string().describe('ISO date or decimal epoch, including large integers.'),
        z.number().describe('Unix epoch within the safe numeric range.'),
      ])
      .optional()
      .describe(
        'Omit or leave blank for now. Send a decimal epoch (quote large integers), or YYYY-MM-DD with optional THH:mm[:ss[.sss]] and Z or ±HH:mm. Fractions are floored to milliseconds.',
      ),
    epochUnit: epochUnit
      .optional()
      .describe(
        'Numeric time only. Absolute values below 1e11, 1e14 and 1e17 default to seconds, milliseconds and microseconds respectively, then nanoseconds. Set explicitly for early dates.',
      ),
    fromTimeZone: z
      .string()
      .optional()
      .describe(
        'IANA zone required for local input without an offset, e.g. America/New_York. Blank counts as omitted.',
      ),
    timeZones: z
      .array(z.string().describe('IANA time zone, e.g. Asia/Tokyo.'))
      .max(500)
      .optional()
      .describe(
        'Output zones in order, up to 500. Blank entries are ignored. Defaults to UTC if none remain.',
      ),
  }),
  output: z.object({
    epochSeconds: z.number().describe('Unix seconds including fractional milliseconds.'),
    epochMs: z.int().describe('Unix milliseconds.'),
    iso: z.string().describe('Instant in UTC ISO 8601.'),
    epochUnit: epochUnit.optional().describe('Unit used to read a numeric time.'),
    now: z.string().describe('Server clock in UTC ISO 8601.'),
    secondsFromNow: z
      .number()
      .describe('Seconds from the server clock to the instant, negative for past times.'),
    zones: z
      .array(
        z
          .object({
            timeZone: z.string().describe('Requested IANA zone.'),
            local: z.string().describe('ISO local date and time with milliseconds.'),
            utcOffset: z
              .string()
              .describe('Signed UTC offset at this instant, ±HH:mm with seconds when needed.'),
          })
          .describe('Local reading of the instant.'),
      )
      .describe('One reading per requested zone in order.'),
  }),
  errors: [
    {
      reason: 'invalid_time',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The time is malformed, out of range or an unsafe numeric value.',
      recovery:
        'Use a valid ISO date and time or a decimal epoch string with the correct epochUnit.',
    },
    {
      reason: 'epoch_unit_not_applicable',
      code: JsonRpcErrorCode.ValidationError,
      when: 'epochUnit requires a numeric time.',
      recovery: 'Omit epochUnit or supply a decimal epoch.',
    },
    {
      reason: 'from_time_zone_not_applicable',
      code: JsonRpcErrorCode.ValidationError,
      when: 'fromTimeZone requires a local date or time without an offset.',
      recovery: 'Omit fromTimeZone and use timeZones to select the output zones.',
    },
    {
      reason: 'missing_time_zone',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A local date or time requires fromTimeZone.',
      recovery: 'Set fromTimeZone or include Z or a numeric UTC offset in time.',
    },
    {
      reason: 'unknown_time_zone',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A zone name is not recognized.',
      recovery: 'Supply an IANA zone such as America/New_York or UTC.',
    },
    {
      reason: 'nonexistent_local_time',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The clock skipped this local time.',
      recovery: 'Choose a local time outside the clock change gap.',
    },
    {
      reason: 'ambiguous_local_time',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The clock repeated this local time.',
      recovery: 'Append the desired UTC offset to time and omit fromTimeZone.',
    },
  ],
  handler({ time, epochUnit, fromTimeZone, timeZones }, ctx) {
    const nowMs = Date.now();
    const source = fromTimeZone?.trim();
    const value = time?.toString().trim() ?? '';
    const zone = (name: string) => {
      const formatter = zoneFormatter(name);
      if (!formatter) throw ctx.fail('unknown_time_zone', `Unknown time zone "${name}".`);
      return formatter;
    };
    if (typeof time === 'number' && Math.abs(time) > Number.MAX_SAFE_INTEGER) {
      throw ctx.fail('invalid_time', 'Send large epoch numbers as strings to preserve precision.');
    }
    const epoch = parseEpoch(typeof time === 'number' ? time : value, epochUnit);
    if (!epoch && epochUnit) throw ctx.fail('epoch_unit_not_applicable');
    let epochMs = epoch?.epochMs ?? nowMs;
    if (value && !epoch) {
      const iso = parseIso(value);
      if (!iso) throw ctx.fail('invalid_time');
      if (iso.offset === undefined) {
        if (!source) throw ctx.fail('missing_time_zone');
        const candidates = resolveLocal(zone(source), iso.wallMs);
        const first = candidates.keys().next().value;
        if (first === undefined) throw ctx.fail('nonexistent_local_time');
        if (candidates.size > 1) {
          throw ctx.fail(
            'ambiguous_local_time',
            `This time occurs in ${source} at UTC offsets ${[...candidates.values()].join(' and ')}.`,
          );
        }
        epochMs = first;
      } else {
        if (source) throw ctx.fail('from_time_zone_not_applicable');
        epochMs = iso.wallMs - iso.offset;
      }
    } else if (source) throw ctx.fail('from_time_zone_not_applicable');

    const instant = new Date(epochMs);
    if (!Number.isFinite(instant.getTime())) throw ctx.fail('invalid_time');
    const names = timeZones?.map((name) => name.trim()).filter(Boolean);
    const zones = (names?.length ? names : ['UTC']).map((timeZone) => {
      const { utcOffset, milliseconds } = offsetAt(zone(timeZone), epochMs);
      const local = new Date(epochMs + milliseconds);
      if (!Number.isFinite(local.getTime())) throw ctx.fail('invalid_time');
      return { timeZone, local: local.toISOString().slice(0, -1), utcOffset };
    });
    return {
      epochSeconds: epochMs / 1000,
      epochMs,
      iso: instant.toISOString(),
      ...(epoch && { epochUnit: epoch.epochUnit }),
      now: new Date(nowMs).toISOString(),
      secondsFromNow: (epochMs - nowMs) / 1000,
      zones,
    };
  },
  format: (result) => [{ type: 'text', text: `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` }],
});
