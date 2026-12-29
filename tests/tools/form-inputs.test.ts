/**
 * @fileoverview Untouched form controls reach the MCP boundary as empty strings.
 * @module tests/tools/form-inputs.test
 */

import type { AnyToolDefinition } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { checkNetworkTool } from '@/mcp-server/tools/definitions/check-network.tool.js';
import { checkSystemTool } from '@/mcp-server/tools/definitions/check-system.tool.js';
import { encodeValueTool } from '@/mcp-server/tools/definitions/encode-value.tool.js';
import { generateIdTool } from '@/mcp-server/tools/definitions/generate-id.tool.js';
import { generateQrTool } from '@/mcp-server/tools/definitions/generate-qr.tool.js';
import { geolocateIpTool } from '@/mcp-server/tools/definitions/geolocate-ip.tool.js';
import { hashValueTool } from '@/mcp-server/tools/definitions/hash-value.tool.js';
import { inspectIdTool } from '@/mcp-server/tools/definitions/inspect-id.tool.js';
import { initGeoService } from '@/services/geo/geo-service.js';
import { initNetDiagService } from '@/services/network/net-diag-service.js';

const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const ulid = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

describe('optional blank controls', () => {
  beforeEach(() => {
    resetServerConfig();
    initGeoService();
    initNetDiagService();
  });

  it.each([
    [
      hashValueTool,
      {
        value: 'abc',
        expected: sha256,
        operation: '',
        algorithm: '',
        digestEncoding: '',
        inputEncoding: '',
        secretEncoding: '',
      },
      { matches: true, algorithm: 'sha256', operation: 'compare' },
    ],
    [
      hashValueTool,
      { value: '', expected: '', secret: '', operation: '' },
      {
        operation: 'generate',
        digest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
    ],
    [
      encodeValueTool,
      { value: '', operation: 'encode', encoding: 'hex', outputEncoding: '' },
      { result: '' },
    ],
    [generateIdTool, { count: '', type: '' }, { type: 'uuid_v4', count: 1 }],
    [
      generateQrTool,
      { data: 'x', format: '', errorCorrection: '', margin: '', scale: '' },
      { format: 'svg', version: 1, content: expect.stringContaining('width="116"') },
    ],
    [
      inspectIdTool,
      { id: ulid, ids: '' },
      { results: [{ id: ulid, format: 'ulid' }], failedCount: 0 },
    ],
  ] as const)(
    'uses omission semantics for %s with %o',
    async (definition: AnyToolDefinition, input, expected) => {
      const response = await runToolContract(definition, input);
      expect(response.structuredContent).toMatchObject(expected);
      expect(response.isError).not.toBe(true);
    },
  );

  it.each([
    [
      checkNetworkTool,
      { mode: 'ping', target: '', port: '', count: '', timeoutMs: '', family: '' },
      'missing_target',
    ],
    [checkNetworkTool, { mode: 'traceroute', target: '' }, 'missing_target'],
    [checkNetworkTool, { mode: 'connectivity', target: '' }, 'missing_target'],
    [geolocateIpTool, { target: '10.0.0.1', targets: '' }, 'private_target'],
  ] as const)(
    'reaches the domain guard for %s with %o',
    async (definition: AnyToolDefinition, input, reason) => {
      const response = await runToolContract(definition, input);
      expect(response.structuredContent).toMatchObject({ error: { data: { reason } } });
      expect(response.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining(reason),
      });
    },
  );

  it.each([
    [generateQrTool, { data: '' }, 'data'],
    [checkNetworkTool, { mode: '' }, 'mode'],
    [checkSystemTool, { what: '' }, 'what'],
    [encodeValueTool, { operation: '', encoding: 'hex', value: '' }, 'operation'],
    [hashValueTool, { value: 'abc', algorithm: 'no-such-algorithm', operation: '' }, 'algorithm'],
    [generateIdTool, { type: '', count: -1 }, 'count'],
  ] as const)(
    'keeps the validation error for %s with %o',
    async (definition: AnyToolDefinition, input, field) => {
      const response = await runToolContract(definition, input);
      expect(response.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'invalid_arguments',
            issues: expect.arrayContaining([expect.objectContaining({ path: [field] })]),
          },
        },
      });
    },
  );
});
