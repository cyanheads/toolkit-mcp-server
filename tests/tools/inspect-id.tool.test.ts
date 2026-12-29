/**
 * @fileoverview ID inspection through both MCP result surfaces.
 * @module tests/tools/inspect-id.tool.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { generateIdTool } from '@/mcp-server/tools/definitions/generate-id.tool.js';
import { inspectIdTool } from '@/mcp-server/tools/definitions/inspect-id.tool.js';
import { readCommonMark } from '../helpers/commonmark.js';

const v7 = '017F22E2-79B0-7CC3-98C4-DC0C0C07398F'; // RFC 9562 A.6
const compact = '017f22e279b07cc398c4dc0c0c07398f';
const rfc = { format: 'uuid', version: 7, variant: 'rfc9562' };
const example = { timestampMs: 1645557742000, timestampIso: '2022-02-22T19:22:22.000Z' };
const epoch = { timestampMs: 0, timestampIso: '1970-01-01T00:00:00.000Z' };
const max = { timestampMs: 281474976710655, timestampIso: '+010889-08-02T05:31:50.655Z' };
const malformed = '  ***\n```\r\n[link](https://example.org)\u0000\ud800  ';

async function check(
  input: { id?: string; ids?: string[] },
  results: unknown[],
  failedCount = 0,
  unprocessedIds: string[] = [],
) {
  const result = await runToolContract(inspectIdTool, input);
  const expected = { results, failedCount, unprocessedIds };
  expect(result.structuredContent).toStrictEqual(expected);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Missing text block');
  const rendered = readCommonMark(block.text);
  expect(rendered.startsWith('⟨fence:')).toBe(true);
  expect(JSON.parse(rendered.slice('⟨fence:'.length, -1))).toStrictEqual(expected);
}

it('accepts canonical and compact forms, with either wrapper', async () => {
  const ids = [v7, compact, `{${v7}}`, `{${compact}}`, `URN:Uuid:${v7}`, `urn:uuid:${compact}`];
  await check(
    { ids },
    ids.map((id) => ({ id, ...rfc, ...example })),
  );
});

it('returns all version and variant nibbles for zero-valued time fields', async () => {
  const rows = [];
  for (let version = 0; version < 16; version++) {
    for (const [variant, digits] of Object.entries({
      ncs: '01234567',
      rfc9562: '89ab',
      microsoft: 'cd',
      future: 'ef',
    })) {
      for (const digit of digits) {
        const id = `00000000-0000-${version.toString(16)}000-${digit}000-000000000000`;
        rows.push({
          id,
          format: 'uuid',
          version,
          variant,
          ...(version === 7 && variant === 'rfc9562' && epoch),
        });
      }
    }
  }
  await check({ ids: rows.map((row) => row.id) }, rows);
});

it('covers the 48-bit range and the full ULID alphabet in either case', async () => {
  const rows = [
    { id: 'ffffffff-ffff-7fff-bfff-ffffffffffff', ...rfc, ...max },
    { id: '00000000000000000000000000', format: 'ulid', ...epoch },
    { id: '7ZZZZZZZZZZZZZZZZZZZZZZZZZ', format: 'ulid', ...max },
    {
      id: '00000000010123456789ABCDEF',
      format: 'ulid',
      timestampMs: 1,
      timestampIso: '1970-01-01T00:00:00.001Z',
    },
    { id: '0000000000ghjkmnpqrstvwxyz', format: 'ulid', ...epoch },
  ];
  await check({ ids: rows.map((row) => row.id) }, rows);
});

it('keeps malformed strings as failed rows, including singletons', async () => {
  const ids = [
    '',
    '  ',
    `{ ${v7}}`,
    `urn:uuid: ${v7}`,
    v7.replace('-', ' -'),
    '01ARZ3NDEKTS V4RRFFQ69G5FAV',
    malformed,
    `{${v7}`,
    `${v7}}`,
    `{{${v7}}}`,
    `urn:uuid:{${v7}}`,
    v7.replace('-', ''),
    v7.replace('F', 'g'),
    '0'.repeat(25),
    '0'.repeat(27),
    ...Array.from('89AZ', (c) => `${c}${'0'.repeat(25)}`),
    ...Array.from('iIlLoOuUſK', (c) => `${'0'.repeat(25)}${c}`),
    `${'0'.repeat(24)}ß`,
    `${'0'.repeat(25)}\n`,
  ];
  await check({ id: malformed }, [{ id: malformed, reason: 'invalid_id' }], 1);
  await check(
    { ids },
    ids.map((id) => ({ id, reason: 'invalid_id' })),
    ids.length,
  );
});

it.each([999, 1000, 1001, 4097])(
  'preserves all %i positions and counts only inspected failures',
  async (count) => {
    const ids = Array.from({ length: count }, (_, i) =>
      i % 3 === 0 ? v7 : i % 3 === 1 ? malformed : String(i),
    );
    const rows = ids
      .slice(0, 1000)
      .map((id) => (id === v7 ? { id, ...rfc, ...example } : { id, reason: 'invalid_id' }));
    await check({ ids }, rows, 666, ids.slice(1000));
  },
);

it.each(['', '  '])('treats blank id %j as absent', async (id) => {
  await check({ id, ids: [v7] }, [{ id: v7, ...rfc, ...example }]);
});

it('matches trimmed values and preserves original spelling', async () => {
  const ids = [`${v7}\n`, ` \t{${compact}} `, ` urn:uuid:${v7} `];
  const id = `${'0'.repeat(26)}\n`;
  await check({ id }, [{ id, format: 'ulid', ...epoch }]);
  await check(
    { ids },
    ids.map((id) => ({ id, ...rfc, ...example })),
  );
});

it('decodes RFC 9562 A.1 and A.5, flooring Gregorian ticks at millisecond precision', async () => {
  const rows = [
    { id: 'C232AB00-9414-11EC-B3C8-9F6BDECED846', ...rfc, version: 1, ...example },
    { id: '1EC9414C-232A-6B00-B3C8-9F6BDECED846', ...rfc, version: 6, ...example },
    {
      id: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
      ...rfc,
      version: 1,
      timestampMs: 886630433151,
      timestampIso: '1998-02-04T22:13:53.151Z',
    },
    { id: '0000180d-0000-1000-8000-00805f9b34fb', ...rfc, version: 1 },
    { id: '13813fff-1dd2-11b2-8000-000000000000', ...rfc, version: 1 },
    { id: '13814000-1dd2-11b2-8000-000000000000', ...rfc, version: 1, ...epoch },
    { id: '1b21dd21-3816-670f-8000-000000000000', ...rfc, version: 6, ...epoch },
    {
      id: 'ffffffff-ffff-6fff-c000-000000000000',
      format: 'uuid',
      version: 6,
      variant: 'microsoft',
    },
    { id: 'ffffffff-ffff-1fff-0000-000000000000', format: 'uuid', version: 1, variant: 'ncs' },
  ];
  await check({ ids: rows.map((row) => row.id) }, rows);
});

it.each([{}, { id: '' }, { id: '  ' }, { id: v7, ids: [v7] }, { ids: [] }, { id: v7, ids: [] }])(
  'rejects invalid selectors %o',
  async (input) => {
    const result = await runToolContract(inspectIdTool, input);
    expect(result.isError).toBe(true);
    if (!input.ids)
      expect(JSON.stringify(result.structuredContent)).toContain(
        'Supply exactly one of id or ids.',
      );
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_arguments' } },
    });
    expect(result.content).toContainEqual({
      type: 'text',
      text: expect.stringContaining('invalid_arguments'),
    });
  },
);

it.each(['uuid_v7', 'ulid', 'uuid_v4'] as const)(
  'reads a minted %s at a known instant',
  async (type) => {
    using _clock = vi.spyOn(Date, 'now').mockReturnValue(example.timestampMs);
    const minted = await runToolContract(generateIdTool, { type, count: 1 });
    const { ids } = generateIdTool.output.parse(minted.structuredContent);
    const [id] = ids;
    if (id === undefined) throw new Error('Missing generated ID');
    const fields =
      type === 'ulid'
        ? { format: 'ulid', ...example }
        : type === 'uuid_v7'
          ? { ...rfc, ...example }
          : { ...rfc, version: 4 };
    await check({ id }, [{ id, ...fields }]);
  },
);
