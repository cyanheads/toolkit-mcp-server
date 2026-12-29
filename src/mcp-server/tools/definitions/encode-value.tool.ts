/**
 * @fileoverview toolkit_encode_value — encode or decode a value across
 * base64 / base64url / hex / URL / form. Pure compute over Buffer + URI
 * functions; always-on.
 * @module mcp-server/tools/definitions/encode-value.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdown } from '@cyanheads/mcp-ts-core/utils';
import { decodeWrapped } from '@/utils/strict-decode.js';

const ENCODINGS = ['base64', 'base64url', 'hex', 'url', 'form'] as const;
type Encoding = (typeof ENCODINGS)[number];

/** How decoded bytes are returned: UTF-8 text, or the raw bytes re-encoded (base64url unpadded). */
const OUTPUT_ENCODINGS = ['utf8', 'hex', 'base64', 'base64url', 'windows-1252'] as const;
type OutputEncoding = (typeof OUTPUT_ENCODINGS)[number];

const BATCH_LIMIT = 1000;
const rowReason = z.enum(['decode_failed', 'decode_not_utf8', 'invalid_text']);
const transformed = z.string().describe('Encoded text or the decoded result in outputEncoding.');
const batchRow = z.union([
  z.object({ result: transformed }).describe('Successfully transformed value.'),
  z
    .object({
      value: z.string().describe('The input that failed, unchanged.'),
      error: z
        .object({
          reason: rowReason.describe('Failure reason for this position.'),
          message: z.string().describe('Why the transformation failed.'),
          recovery: z
            .object({ hint: z.string().describe('How to retry this value.') })
            .describe('Recovery guidance.'),
        })
        .describe('The failure for this input.'),
    })
    .describe('One failed transformation.'),
]);

/** WHATWG windows-1252 index, 0x80–0x9F. Node 24.0.0 TextDecoder treats this range as Latin-1. */
const WINDOWS_C1 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

function windowsCharacter(byte: number): string {
  return byte >= 0x80 && byte <= 0x9f ? WINDOWS_C1.charAt(byte - 0x80) : String.fromCharCode(byte);
}

/**
 * Fatal, so bytes that are not UTF-8 throw instead of becoming U+FFFD, and
 * BOM-preserving, so a leading EF BB BF survives as U+FEFF rather than being
 * silently dropped.
 */
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Raised when the source bytes decode cleanly but are not valid UTF-8 text. */
class NotUtf8Error extends Error {}

/**
 * WHATWG `application/x-www-form-urlencoded` byte serializer: `0x20` → `+`,
 * ASCII alphanumerics and `*-._` stay unescaped, and every other UTF-8 byte
 * (including `!'()~`, which `encodeURIComponent` leaves literal) is uppercase
 * `%XX`.
 */
function encodeForm(value: string): string {
  return encodeURIComponent(value)
    .replaceAll('%20', '+')
    .replace(/[!'()~]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Encode well-formed UTF-8 text into the target encoding. */
function encode(value: string, encoding: Encoding): string {
  if (encoding === 'url') return encodeURIComponent(value);
  if (encoding === 'form') return encodeForm(value);
  return Buffer.from(value, 'utf8').toString(encoding);
}

/**
 * Percent-decode to raw bytes: each `%XX` escape is one byte, every other
 * character contributes its UTF-8 bytes. Throws on a `%` not followed by two
 * hex digits, and on an unpaired surrogate, which has no UTF-8 bytes and would
 * otherwise be written as U+FFFD.
 */
function percentDecodeBytes(value: string): Buffer {
  if (!value.isWellFormed()) throw new RangeError('not valid url');
  const parts: Buffer[] = [];
  let literalStart = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== '%') continue;
    const hexPair = value.slice(i + 1, i + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hexPair)) throw new RangeError('not valid url');
    parts.push(Buffer.from(value.slice(literalStart, i), 'utf8'), Buffer.from(hexPair, 'hex'));
    i += 2;
    literalStart = i + 1;
  }
  parts.push(Buffer.from(value.slice(literalStart), 'utf8'));
  return Buffer.concat(parts);
}

/**
 * Decode a value from the source encoding and render the recovered bytes per
 * `outputEncoding`. Throws `RangeError` when the value is malformed for the
 * source encoding, and `NotUtf8Error` when the bytes are well-formed but
 * `outputEncoding` is utf8 and they are not valid UTF-8.
 */
function decode(value: string, encoding: Encoding, outputEncoding: OutputEncoding): string {
  if (encoding === 'url' || encoding === 'form') {
    const percentEncoded = encoding === 'form' ? value.replaceAll('+', ' ') : value;
    if (outputEncoding === 'utf8' || outputEncoding === 'windows-1252') {
      // decodeURIComponent keeps literal characters exactly as sent. With the
      // escape syntax checked first, its only remaining failure is an escape
      // sequence that is not UTF-8.
      if (/%(?![0-9a-fA-F]{2})/.test(percentEncoded)) throw new RangeError(`not valid ${encoding}`);
      if (outputEncoding === 'windows-1252') {
        // Only escapes denote bytes. Re-encoding literal text would corrupt mixed input.
        return percentEncoded.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) =>
          windowsCharacter(Number.parseInt(hex, 16)),
        );
      }
      try {
        return decodeURIComponent(percentEncoded);
      } catch {
        throw new NotUtf8Error();
      }
    }
    return percentDecodeBytes(percentEncoded).toString(outputEncoding);
  }
  const bytes = decodeWrapped(value, encoding);
  if (!bytes) throw new RangeError(`not valid ${encoding}`);
  if (outputEncoding === 'windows-1252') {
    return bytes
      .toString('latin1')
      .replace(/[\u0080-\u009f]/g, (ch) => windowsCharacter(ch.charCodeAt(0)));
  }
  if (outputEncoding !== 'utf8') return bytes.toString(outputEncoding);
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    throw new NotUtf8Error();
  }
}

/** The scalar and batch contracts differ only in how a failure is delivered. */
function transform(
  value: string,
  encoding: Encoding,
  outputEncoding: OutputEncoding | undefined,
): { result: string } | { reason: z.infer<typeof rowReason>; message: string } {
  if (!outputEncoding) {
    if (!value.isWellFormed()) {
      return {
        reason: 'invalid_text',
        message: 'value contains an unpaired UTF-16 surrogate and cannot be encoded as UTF-8.',
      };
    }
    return { result: encode(value, encoding) };
  }
  try {
    return { result: decode(value, encoding, outputEncoding) };
  } catch (error) {
    if (error instanceof NotUtf8Error) {
      return {
        reason: 'decode_not_utf8',
        message: `value decodes to ${encoding} bytes that are not valid UTF-8 text.`,
      };
    }
    if (error instanceof RangeError)
      return { reason: 'decode_failed', message: `value is not valid ${encoding}.` };
    throw error;
  }
}

export const encodeValueTool = tool('toolkit_encode_value', {
  title: 'toolkit-mcp-server: encode value',
  description: `Encode or decode one value or an ordered batch of values across base64, base64url, hex, URL percent-encoding or form encoding. Batches process the first ${BATCH_LIMIT} positions, preserve duplicates, report per-row failures and return the rest in unprocessedValues. Encode rejects unpaired UTF-16 surrogates with invalid_text. Malformed encoded input returns decode_failed with recovery guidance. Decode returns UTF-8 text by default and reports invalid bytes without substituting replacement characters. Set outputEncoding to windows-1252 for legacy Western text or to hex, base64 or unpadded base64url to transcode raw bytes losslessly. base64url uses - and _ instead of + and /. Hex and both base64 decoders ignore whitespace, including MIME and PEM wrapping. Drop PEM BEGIN and END lines. URL keeps "+" literal. Use form for query strings and HTML forms where "+" represents a space and "%2B" represents "+".`,
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z
    .object({
      operation: z
        .enum(['encode', 'decode'])
        .describe(
          '"encode" transforms text into the encoding; "decode" recovers the bytes from an encoded value.',
        ),
      encoding: z
        .enum(ENCODINGS)
        .describe(
          'The encoding to apply: base64, URL-safe base64url, hex, url (encodeURIComponent / pure percent-encoding; "+" stays literal), or form (application/x-www-form-urlencoded for query strings and form bodies; space is "+" and "!\'()~" are percent-escaped).',
        ),
      value: z
        .string()
        .optional()
        .describe(
          'Single input instead of values. An empty string is data unless values is populated. Whitespace is ignored when decoding hex, base64, or base64url; url and form values keep whitespace literal.',
        ),
      values: z
        .array(z.string().describe('One input, including empty text.'))
        .optional()
        .describe(
          `Batch instead of value. Transform the first ${BATCH_LIMIT} positions in order and return all remaining inputs in unprocessedValues.`,
        ),
      outputEncoding: z
        .enum(OUTPUT_ENCODINGS)
        .optional()
        .describe(
          'Decode only. utf8 (default) requires valid UTF-8. windows-1252 reads legacy Western text and preserves unescaped URL and form characters. hex, base64 and unpadded base64url re-encode raw bytes losslessly.',
        ),
    })
    .refine(({ value, values }) => (values?.length ? !value : value !== undefined), {
      message: 'Supply one value or a nonempty values array, not both.',
    }),
  /**
   * The payload key is `value` here and `data` on toolkit_generate_qr, so a
   * caller arriving from either side — or reaching for the generic word —
   * lands on the one declared key rather than an unknown-key rejection.
   */
  inputAliases: { input: 'value', text: 'value', data: 'value' },
  output: z
    .object({
      encoding: z.enum(ENCODINGS).describe('The encoding that was applied.'),
      operation: z.enum(['encode', 'decode']).describe('The operation that was performed.'),
      outputEncoding: z
        .enum(OUTPUT_ENCODINGS)
        .optional()
        .describe('How each result renders decoded bytes. Present only for decode.'),
      result: transformed.optional().describe('The transformed value for a single input.'),
      results: z
        .array(batchRow.describe('Result or failure for one position.'))
        .optional()
        .describe('Ordered batch results, preserving duplicates.'),
      failedCount: z
        .int()
        .optional()
        .describe('Number of failed positions among processed inputs.'),
      unprocessedValues: z
        .array(z.string().describe('One remaining input.'))
        .optional()
        .describe('Remaining batch inputs in order. Resubmit as values.'),
    })
    .refine(({ result, results, failedCount, unprocessedValues }) =>
      result === undefined
        ? results !== undefined && failedCount !== undefined && unprocessedValues !== undefined
        : results === undefined && failedCount === undefined && unprocessedValues === undefined,
    ),

  errors: [
    {
      reason: 'decode_failed',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "decode" but value is malformed for the chosen encoding.',
      recovery:
        "Value isn't valid for the chosen encoding. Verify the encoding matches the input, or switch operation to 'encode'.",
    },
    {
      reason: 'decode_not_utf8',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "decode", outputEncoding is utf8 (or omitted), and the decoded bytes are not valid UTF-8 text.',
      recovery:
        "Retry with outputEncoding 'hex' or 'base64' to receive the raw bytes losslessly, or 'windows-1252' for text from an older Western European system.",
    },
    {
      reason: 'invalid_text',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "encode" and value contains an unpaired UTF-16 surrogate, which has no UTF-8 encoding.',
      recovery:
        'Pass well-formed UTF-8 text without unpaired UTF-16 surrogates, or verify the source string was not truncated mid-codepoint.',
    },
    {
      reason: 'output_encoding_not_applicable',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "encode" and outputEncoding was supplied; it selects how decoded bytes are returned.',
      recovery:
        "outputEncoding applies only to decode. Drop outputEncoding to encode text, or set operation to 'decode'.",
    },
  ],

  handler(input, ctx) {
    const { operation, encoding, values = [] } = input;
    if (operation === 'encode' && input.outputEncoding !== undefined) {
      throw ctx.fail(
        'output_encoding_not_applicable',
        'outputEncoding is only valid when operation is "decode".',
      );
    }
    const outputEncoding = operation === 'decode' ? (input.outputEncoding ?? 'utf8') : undefined;
    const fields = { operation, encoding, ...(outputEncoding && { outputEncoding }) };
    if (!values.length && input.value !== undefined) {
      const row = transform(input.value, encoding, outputEncoding);
      if ('reason' in row) throw ctx.fail(row.reason, row.message);
      ctx.log.info(operation === 'encode' ? 'Encode' : 'Decode', fields);
      return { ...fields, ...row };
    }
    let failedCount = 0;
    const results = values.slice(0, BATCH_LIMIT).map((value) => {
      ctx.signal.throwIfAborted();
      const row = transform(value, encoding, outputEncoding);
      if ('result' in row) return row;
      failedCount++;
      return { value, error: { ...row, ...ctx.recoveryFor(row.reason) } };
    });
    ctx.log.info('Batch transformation', { ...fields, processed: results.length, failedCount });
    return { ...fields, results, failedCount, unprocessedValues: values.slice(BATCH_LIMIT) };
  },

  format: (result) => {
    // CommonMark normalizes CR and NUL. JSON also escapes lone surrogates for text clients.
    if (
      result.results ||
      result.result === undefined ||
      result.result.includes('\r') ||
      result.result.includes('\0') ||
      !result.result.isWellFormed()
    ) {
      return [{ type: 'text', text: `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` }];
    }
    const params = [`operation: ${result.operation}`, `encoding: ${result.encoding}`];
    if (result.outputEncoding !== undefined)
      params.push(`outputEncoding: ${result.outputEncoding}`);
    return [
      {
        type: 'text',
        text: `**${result.operation === 'encode' ? 'Encoded' : 'Decoded'}** (${params.join(', ')}):\n${markdown().codeBlock(result.result).build()}`,
      },
    ];
  },
});
