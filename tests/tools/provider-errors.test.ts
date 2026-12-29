/**
 * @fileoverview Geo and egress provider replies at the fetch boundary.
 * @module tests/tools/provider-errors.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { checkNetworkTool } from '@/mcp-server/tools/definitions/check-network.tool.js';
import { geolocateIpTool } from '@/mcp-server/tools/definitions/geolocate-ip.tool.js';
import { initGeoService } from '@/services/geo/geo-service.js';
import { initNetDiagService } from '@/services/network/net-diag-service.js';
import { readCommonMark } from '../helpers/commonmark.js';

beforeEach(() => {
  vi.stubEnv('TOOLKIT_GEO_BASE_URL', 'https://geo.example');
  vi.stubEnv('TOOLKIT_GEO_API_KEY', 'test-key');
  resetServerConfig();
  initGeoService();
  initNetDiagService();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetServerConfig();
});

const rendered = (result: Awaited<ReturnType<typeof runToolContract>>) =>
  readCommonMark(result.content.map((block) => (block.type === 'text' ? block.text : '')).join(''));

it.each([401, 403, 400, 501])(
  'classifies HTTP %i independently of error body on both surfaces',
  async (status) => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error_id: status === 400 ? 403 : 400, message: 'private-detail' },
        { status },
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const scalar = await runToolContract(geolocateIpTool, { target: '8.8.8.8' });
    const batch = await runToolContract(geolocateIpTool, { targets: ['8.8.8.8', '10.0.0.1'] });
    const denied = status === 401 || status === 403;
    const reason = denied ? 'provider_access_denied' : 'provider_unavailable';
    const hint = denied ? 'TOOLKIT_GEO_API_KEY' : 'shortly';
    const failure = {
      reason,
      retryable: !denied,
      recovery: { hint: expect.stringContaining(hint) },
    };
    expect(scalar.structuredContent).toMatchObject({ error: { code: -32000, data: failure } });
    expect(batch.structuredContent).toMatchObject({
      results: [{ error: failure }, { error: { reason: 'private_target' } }],
    });
    for (const result of [scalar, batch]) {
      expect(rendered(result)).toContain(reason);
      expect(rendered(result)).toContain(hint);
      expect(rendered(result)).toContain(denied ? 'not retryable' : 'retryable');
      expect(JSON.stringify(result)).not.toMatch(
        /geo\.example|test-key|private-detail|401|403|501|400/,
      );
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);

it.each(
  [
    null,
    {},
    { status: 'unknown' },
    { status: 'success', query: '1.1.1.1' },
    { status: 'success', country: 42 },
  ].map((body) => [body]),
)('refuses invalid scalar replies without caching %j', async (body) => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(body))
    .mockResolvedValueOnce(Response.json({ status: 'success', query: '8.8.8.8' }));
  vi.stubGlobal('fetch', fetch);
  const result = await runToolContract(geolocateIpTool, { target: '::ffff:808:808' });
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'provider_unavailable', retryable: true } },
  });
  expect(rendered(result)).toContain('provider_unavailable');
  const retry = await runToolContract(geolocateIpTool, { target: '::ffff:808:808' });
  expect(retry.structuredContent).toMatchObject({ resolvedIp: '::ffff:808:808' });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps a single reported coordinate on both surfaces', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ status: 'success', lat: 0, lon: null }))
      .mockResolvedValueOnce(Response.json([{ status: 'success', lon: -123.25 }])),
  );
  const scalar = await runToolContract(geolocateIpTool, { target: '8.8.8.8' });
  const batch = await runToolContract(geolocateIpTool, { targets: ['1.1.1.1'] });
  expect(scalar.structuredContent).toMatchObject({ latitude: 0 });
  expect(batch.structuredContent).toMatchObject({ results: [{ longitude: -123.25 }] });
  expect(rendered(scalar)).toContain('0, ⟨em⟩unknown⟨/em⟩');
  expect(rendered(batch)).toContain('⟨em⟩unknown⟨/em⟩, -123.25');
});

it.each(
  [null, {}, { ip: 'private-detail' }, { ip: '::1' }, { ip: 123 }, 'non-OK'].map((body) => [body]),
)('classifies public_ip echo failure %j', async (body) => {
  vi.stubGlobal('fetch', async () =>
    Response.json(body, { status: body === 'non-OK' ? 403 : 200 }),
  );
  const result = await runToolContract(checkNetworkTool, { mode: 'public_ip' });
  expect(result.structuredContent).toMatchObject({
    error: {
      code: -32000,
      data: {
        reason: 'egress_echo_unavailable',
        retryable: true,
        recovery: { hint: expect.stringContaining('shortly') },
      },
    },
  });
  expect(rendered(result)).toContain('egress_echo_unavailable');
  expect(rendered(result)).toContain('shortly');
  expect(JSON.stringify(result)).not.toMatch(/ipify|private-detail|403/);
});
