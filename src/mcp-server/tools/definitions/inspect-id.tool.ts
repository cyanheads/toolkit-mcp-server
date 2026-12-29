/**
 * @fileoverview Read UUID fields and ULID timestamps without minting IDs.
 * @module mcp-server/tools/definitions/inspect-id.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CROCKFORD } from '../crockford.js';

const LIMIT = 1000;
const UUID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;
const ULID = new RegExp(`^[0-7][${CROCKFORD}]{25}$`, 'i');

const id = z.string().describe('Original identifier, including its spelling and any wrappers.');
const timestamp = {
  timestampMs: z.int().describe('Embedded Unix time in milliseconds.'),
  timestampIso: z
    .string()
    .describe('Embedded time in UTC ISO 8601, with expanded years past 9999.'),
};
const uuid = z.object({
  id,
  format: z.literal('uuid').describe('UUID.'),
  version: z.int().describe('Raw version nibble, including reserved values.'),
  variant: z
    .enum(['ncs', 'rfc9562', 'microsoft', 'future'])
    .describe('Variant from the leading bits of octet 8.'),
  timestampMs: timestamp.timestampMs
    .optional()
    .describe('Unix milliseconds for RFC-variant UUIDv1, v6 and v7 at or after the Unix epoch.'),
  timestampIso: timestamp.timestampIso
    .optional()
    .describe('UTC ISO 8601 for RFC-variant UUIDv1, v6 and v7 at or after the Unix epoch.'),
});
const row = z.union([
  uuid.describe('UUID fields.'),
  z
    .object({ id, format: z.literal('ulid').describe('ULID.'), ...timestamp })
    .describe('ULID timestamp.'),
  z
    .object({
      id,
      reason: z
        .literal('invalid_id')
        .describe('Check UUID spelling or the ULID alphabet and range.'),
    })
    .describe('Invalid identifier.'),
]);

function time(timestampMs: number) {
  return { timestampMs, timestampIso: new Date(timestampMs).toISOString() };
}

function uuidTime(hex: string, version: number) {
  if (version === 7) return time(Number.parseInt(hex.slice(0, 12), 16));
  if (version !== 1 && version !== 6) return;

  // RFC 9562 §5.1 and §5.6 store the same 60-bit Gregorian tick count in different orders.
  const ticks =
    version === 1
      ? `0x${hex.slice(13, 16)}${hex.slice(8, 12)}${hex.slice(0, 8)}`
      : `0x${hex.slice(0, 12)}${hex.slice(13, 16)}`;
  const unixTicks = BigInt(ticks) - 0x01b21dd213814000n;
  return unixTicks >= 0n ? time(Number(unixTicks / 10_000n)) : undefined;
}

function inspect(id: string): z.infer<typeof row> {
  const value = id.trim();
  // Validate before uppercasing so Unicode case mappings cannot create valid digits.
  if (ULID.test(value)) {
    let ms = 0;
    for (const digit of value.slice(0, 10).toUpperCase()) ms = ms * 32 + CROCKFORD.indexOf(digit);
    return { id, format: 'ulid', ...time(ms) };
  }

  const body =
    value.startsWith('{') && value.endsWith('}')
      ? value.slice(1, -1)
      : value.replace(/^urn:uuid:/i, '');
  if (!UUID.test(body)) return { id, reason: 'invalid_id' };
  const hex = body.replaceAll('-', '');
  const version = Number.parseInt(hex.charAt(12), 16);
  const nibble = Number.parseInt(hex.charAt(16), 16);
  const variant =
    nibble < 8 ? 'ncs' : nibble < 12 ? 'rfc9562' : nibble < 14 ? 'microsoft' : 'future';
  return {
    id,
    format: 'uuid',
    version,
    variant,
    ...(variant === 'rfc9562' && uuidTime(hex, version)),
  };
}

/** Inspect up to one generator batch, retaining every excess input for resubmission. */
export const inspectIdTool = tool('toolkit_inspect_id', {
  title: 'toolkit-mcp-server: inspect id',
  description: `Inspect existing UUIDs and ULIDs, including output from toolkit_generate_id. Supply exactly one of id or ids. Matching ignores ASCII case and surrounding whitespace. UUIDs accept hyphenated or compact hex, optionally in braces or prefixed with urn:uuid:. A ULID needs 26 Crockford digits, excluding I, L, O and U, with a first digit of 0–7. Every UUID returns version and variant. ULIDs and RFC-variant UUIDv1, v6 and v7 return timestamps at or after the Unix epoch. Encoded times do not prove provenance. Invalid strings yield invalid_id rows. Resubmit unprocessedIds as ids for batches beyond ${LIMIT} positions.`,
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z
    .object({
      id: z.string().optional().describe('One UUID or ULID. Blank counts as omitted. Omit ids.'),
      ids: z
        .array(z.string().describe('One UUID or ULID.'))
        .min(1)
        .optional()
        .describe(
          `Nonempty list in input order. Omit id. Only the first ${LIMIT} positions are inspected.`,
        ),
    })
    .refine(({ id, ids }) => Boolean(id?.trim()) !== (ids !== undefined), {
      message: 'Supply exactly one of id or ids.',
    }),
  output: z.object({
    results: z
      .array(row.describe('UUID metadata, ULID time or invalid_id.'))
      .describe('One row per inspected position, preserving order and duplicates.'),
    failedCount: z.int().describe('Number of invalid strings among inspected positions.'),
    unprocessedIds: z
      .array(id)
      .describe('Remaining inputs in order. Pass these as ids if nonempty.'),
  }),
  handler({ id, ids = [] }) {
    if (id?.trim()) ids = [id];
    const results = ids.slice(0, LIMIT).map(inspect);
    return {
      results,
      failedCount: results.filter((row) => 'reason' in row).length,
      unprocessedIds: ids.slice(LIMIT),
    };
  },
  // JSON keeps arbitrary malformed values reversible, including newlines and Markdown fences.
  format: (result) => [{ type: 'text', text: `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` }],
});
