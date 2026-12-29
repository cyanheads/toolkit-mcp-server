/**
 * @fileoverview Time conversion and clock-change errors on both MCP surfaces.
 * @module tests/tools/convert-time.tool.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { convertTimeTool } from '@/mcp-server/tools/definitions/convert-time.tool.js';
import { readCommonMark } from '../helpers/commonmark.js';
import { runWireError } from '../helpers/wire-error.js';

const ny = 'America/New_York';
const lordHowe = 'Australia/Lord_Howe';
const now = '1970-01-01T00:00:01.123Z';

async function convert(input: Record<string, unknown>) {
  using _clock = vi.spyOn(Date, 'now').mockReturnValue(1123);
  const result = await runToolContract(convertTimeTool, input);
  const output = convertTimeTool.output.parse(result.structuredContent);
  const [block] = result.content;
  if (block?.type !== 'text') throw new Error('Missing text');
  expect(readCommonMark(block.text)).toBe(`⟨fence:${JSON.stringify(output)}⟩`);
  return output;
}

it.each([
  {},
  { time: '   ', timeZones: [] },
  { time: '', fromTimeZone: '  ', timeZones: [' ', ''] },
])('uses one UTC clock sample by default for %o', async (input) => {
  expect(await convert(input)).toStrictEqual({
    epochMs: 1123,
    epochSeconds: 1.123,
    iso: now,
    now,
    secondsFromNow: 0,
    zones: [{ timeZone: 'UTC', local: '1970-01-01T00:00:01.123', utcOffset: '+00:00' }],
  });
});

it('preserves order, duplicates and daylight offsets', async () => {
  const eastern = { timeZone: ny, local: '2011-03-22T14:43:00.000', utcOffset: '-04:00' };
  expect(
    await convert({
      time: ' 1300819380 ',
      fromTimeZone: ' ',
      epochUnit: '',
      timeZones: [ny, '', ' Asia/Kathmandu ', ny],
    }),
  ).toStrictEqual({
    epochMs: 1300819380000,
    epochSeconds: 1300819380,
    iso: '2011-03-22T18:43:00.000Z',
    now,
    secondsFromNow: 1300819378.877,
    epochUnit: 'seconds',
    zones: [
      eastern,
      { timeZone: 'Asia/Kathmandu', local: '2011-03-23T00:28:00.000', utcOffset: '+05:45' },
      eastern,
    ],
  });
});

it.each([
  ['99999999999.9999', 'seconds', 99999999999999],
  ['-100000000000', 'milliseconds', -100000000000],
  ['99999999999999', 'milliseconds', 99999999999999],
  ['100000000000000', 'microseconds', 100000000000],
  ['99999999999999999', 'microseconds', 99999999999999],
  ['-100000000000000000', 'nanoseconds', -100000000000],
  ['1645557742000999999', 'nanoseconds', 1645557742000],
  ['-1645557742000000001', 'nanoseconds', -1645557742001],
  ['+00000000000000001.001', 'seconds', 1001],
  [-0.0001, 'seconds', -1],
  [0, 'seconds', 0],
  [0.999, 'seconds', 999],
  [-0.001, 'seconds', -1],
  [1e-8, 'seconds', 0],
  [-1e-8, 'seconds', -1],
  [1000, 'seconds', 1000000],
] as const)('infers the unit of %s without rounding', async (time, epochUnit, epochMs) => {
  expect(await convert({ time })).toMatchObject({ epochMs, epochUnit });
});

it('returns 500 output zones in order and refuses a longer list', async () => {
  const cycle = [ny, 'UTC', lordHowe];
  const timeZones = Array.from({ length: 500 }, (_, index) => cycle[index % 3]);
  const { zones } = await convert({ time: '0', timeZones });
  expect(zones).toHaveLength(500);
  expect(zones.map(({ timeZone }) => timeZone)).toStrictEqual(timeZones);

  const { error } = await runWireError(convertTimeTool, {
    time: '0',
    timeZones: [...timeZones, 'UTC'],
  });
  expect(error.data.reason).toBe('invalid_arguments');
  expect(error.message).toContain('timeZones');
});

it.each([
  ['seconds', 1000000],
  ['milliseconds', 1000],
  ['microseconds', 1],
  ['nanoseconds', 0],
] as const)('honors explicit %s for small values', async (epochUnit, epochMs) => {
  expect(await convert({ time: '1000', epochUnit })).toMatchObject({ epochMs, epochUnit });
});

it.each([
  [{ time: '0001-01-01T00:00Z' }, '0001-01-01T00:00:00.000Z'],
  [{ time: '0099-12-31', fromTimeZone: 'UTC' }, '0099-12-31T00:00:00.000Z'],
  [{ time: '0000-02-29T12:00', fromTimeZone: 'UTC' }, '0000-02-29T12:00:00.000Z'],
  [{ time: '1900-01-01T00:00', fromTimeZone: 'Europe/Paris' }, '1899-12-31T23:50:39.000Z'],
  [{ time: '1969-12-31T23:59:59.999999Z' }, '1969-12-31T23:59:59.999Z'],
  [{ time: '2024-11-03T01:30-04:00' }, '2024-11-03T05:30:00.000Z'],
  [{ time: '2024-11-03T01:30-0500' }, '2024-11-03T06:30:00.000Z'],
  [{ time: '2024-03-10 03:00:00.123', fromTimeZone: ny }, '2024-03-10T07:00:00.123Z'],
  [{ time: '2024-10-06T02:30', fromTimeZone: lordHowe }, '2024-10-05T15:30:00.000Z'],
  [{ time: '+010889-08-02T05:31:50.655Z' }, '+010889-08-02T05:31:50.655Z'],
])('converts %o independently of the host zone', async (input, iso) => {
  const result = await convert(input);
  expect(result.iso).toBe(iso);
  expect(result).not.toHaveProperty('epochUnit');
});

it.each([
  [{ time: '2024-02-01', fromTimeZone: ' ' }, 'missing_time_zone'],
  [{ time: '2024-01-01T03:00Z', fromTimeZone: ny }, 'from_time_zone_not_applicable'],
  [{ time: '0', fromTimeZone: ny }, 'from_time_zone_not_applicable'],
  [{ fromTimeZone: ny }, 'from_time_zone_not_applicable'],
  [{ time: '2024-02-01T00:00Z', epochUnit: 'seconds' }, 'epoch_unit_not_applicable'],
  [{ time: '2024-03-10T02:30', fromTimeZone: ny }, 'nonexistent_local_time'],
  [{ time: '2024-10-06T02:15', fromTimeZone: lordHowe }, 'nonexistent_local_time'],
  [{ time: '2011-12-30', fromTimeZone: 'Pacific/Apia' }, 'nonexistent_local_time'],
  [{ time: '2024-11-03T01:30', fromTimeZone: ny }, 'ambiguous_local_time', '-04:00', '-05:00'],
  [
    { time: '2024-04-07T01:45', fromTimeZone: lordHowe },
    'ambiguous_local_time',
    '+11:00',
    '+10:30',
  ],
  [{ timeZones: ['UTC', 'Foo/No_Such_Place'] }, 'unknown_time_zone', 'Foo/No_Such_Place'],
  [{ time: '2024-02-29', fromTimeZone: 'Mars/Base' }, 'unknown_time_zone', 'Mars/Base'],
  [{ timeZones: ['+01:00'] }, 'unknown_time_zone', '+01:00'],
  [{ time: '8640000000000001', epochUnit: 'milliseconds' }, 'invalid_time'],
  [{ time: 1e18 }, 'invalid_time'],
] as const)('rejects %o with recovery', async (input, reason, ...details) => {
  const { error, text } = await runWireError(convertTimeTool, input);
  expect(error.data.reason).toBe(reason);
  expect(text).toContain(error.data.recovery.hint);
  expect(text).toContain(error.message);
  for (const detail of details) expect(error.message).toContain(detail);
});

it.each([
  '2023-02-29',
  '1900-02-29',
  '2024-04-31T00:00Z',
  '2024-01-01T24:00',
  '2024-02-29T12:00+24:00',
  '2024-02-29T12:00+0130:00',
  'yesterday',
  '0x10',
  '1e11',
])('refuses invalid calendar dates and unsupported syntax %s', async (time) => {
  const { error } = await runWireError(convertTimeTool, { time });
  expect(error.data.reason).toBe('invalid_time');
});
