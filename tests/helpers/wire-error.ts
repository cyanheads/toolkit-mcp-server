/**
 * @fileoverview Runs a tool through the contract runner expecting a typed
 * domain error and returns the parsed failure envelope alongside the rendered
 * CommonMark text of `content[]` (error text renders Markdown-escaped).
 * @module tests/helpers/wire-error
 */

import { type AnyToolDefinition, z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect } from 'vitest';
import { readCommonMark } from './commonmark.js';

const WireErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.number(),
    message: z.string(),
    data: z.object({
      reason: z.string(),
      recovery: z.object({ hint: z.string() }),
    }),
  }),
});

/**
 * Invoke `definition` with `input` via `runToolContract`, assert `isError`,
 * and return the parsed `structuredContent.error` and CommonMark-read
 * `content[]` text.
 */
export async function runWireError(definition: AnyToolDefinition, input: Record<string, unknown>) {
  const result = await runToolContract(definition, input as never);
  expect(result.isError).toBe(true);
  const { error } = WireErrorEnvelopeSchema.parse(result.structuredContent);
  const text = result.content
    .filter((block) => block.type === 'text')
    .map((block) => readCommonMark(block.text))
    .join('\n');
  return { error, text };
}
