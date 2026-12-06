/**
 * @fileoverview toolkit_encode_value — encode or decode a value across
 * base64 / base64url / hex / URL / form. Pure compute over Buffer + URI
 * functions; always-on.
 * @module mcp-server/tools/definitions/encode-value.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdown } from '@cyanheads/mcp-ts-core/utils';
import { type BinaryEncoding, decodeStrict } from '@/utils/strict-decode.js';

const ENCODINGS = ['base64', 'base64url', 'hex', 'url', 'form'] as const;
type Encoding = (typeof ENCODINGS)[number];

/** How decoded bytes are returned: UTF-8 text, or the raw bytes re-encoded (base64url unpadded). */
const OUTPUT_ENCODINGS = ['utf8', 'hex', 'base64', 'base64url'] as const;
type OutputEncoding = (typeof OUTPUT_ENCODINGS)[number];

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
 * Recover the raw bytes of a hex / base64 / base64url value. Whitespace is
 * stripped first, so line-wrapped (MIME, PEM) and spaced input decodes; throws
 * on anything still malformed.
 */
function decodeBytes(value: string, encoding: BinaryEncoding): Buffer {
  const bytes = decodeStrict(value.replace(/\s+/g, ''), encoding);
  if (!bytes) throw new RangeError(`not valid ${encoding}`);
  return bytes;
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
    if (outputEncoding === 'utf8') {
      // decodeURIComponent keeps literal characters exactly as sent. With the
      // escape syntax checked first, its only remaining failure is an escape
      // sequence that is not UTF-8.
      if (/%(?![0-9a-fA-F]{2})/.test(percentEncoded)) throw new RangeError(`not valid ${encoding}`);
      try {
        return decodeURIComponent(percentEncoded);
      } catch {
        throw new NotUtf8Error();
      }
    }
    return percentDecodeBytes(percentEncoded).toString(outputEncoding);
  }
  const bytes = decodeBytes(value, encoding);
  if (outputEncoding !== 'utf8') return bytes.toString(outputEncoding);
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    throw new NotUtf8Error();
  }
}

export const encodeValueTool = tool('toolkit_encode_value', {
  title: 'toolkit-mcp-server: encode value',
  description:
    'Encode or decode a value across base64, base64url, hex, URL (percent), or form (application/x-www-form-urlencoded) encoding, in either direction. Set operation to "encode" to transform well-formed UTF-8 text into the chosen encoding (unpaired UTF-16 surrogates are rejected with invalid_text rather than substituting U+FFFD), or "decode" to recover the original bytes from an encoded value. Decoded bytes come back as UTF-8 text by default; set outputEncoding to "hex", "base64", or "base64url" (unpadded, the form JWK members, JWS signatures, and PKCE code challenges use) to receive them re-encoded instead, which is lossless for binary data and transcodes between encodings (a base64 digest to hex, or hex key bytes to base64url, for example). Decoding never substitutes replacement characters: bytes that are not valid UTF-8 text are reported as a recoverable error that points at outputEncoding. Whitespace in hex, base64, and base64url values is ignored, so line-wrapped MIME bodies and PEM bodies decode as-is (drop PEM\'s -----BEGIN/END----- lines, which are not base64). base64url uses the URL-safe alphabet (- and _ instead of + and /); url applies encodeURIComponent and pure percent-decoding where "+" stays literal; use form for query strings and HTML form bodies where space encodes as "+", "+" decodes to space (with "%2B" for a literal "+"), and "!\'()~" are percent-escaped. A value that is malformed for the chosen encoding is reported as a recoverable error, not a silent best-effort.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z.object({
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
      .describe(
        'The value to transform — well-formed UTF-8 text for encode, an encoded string for decode. Whitespace is ignored when decoding hex, base64, or base64url; url and form values keep whitespace literal.',
      ),
    outputEncoding: z
      .enum(OUTPUT_ENCODINGS)
      .optional()
      .describe(
        'Decode only: how the recovered bytes are returned. utf8 (used when omitted) returns text and fails when the bytes are not valid UTF-8; hex, base64, and base64url (unpadded) return the raw bytes re-encoded, losslessly. Rejected when operation is "encode".',
      ),
  }),
  /**
   * The payload key is `value` here and `data` on toolkit_generate_qr, so a
   * caller arriving from either side — or reaching for the generic word —
   * lands on the one declared key rather than an unknown-key rejection.
   */
  inputAliases: { input: 'value', text: 'value', data: 'value' },
  output: z.object({
    encoding: z.enum(ENCODINGS).describe('The encoding that was applied.'),
    operation: z.enum(['encode', 'decode']).describe('The operation that was performed.'),
    outputEncoding: z
      .enum(OUTPUT_ENCODINGS)
      .optional()
      .describe(
        'How result renders the decoded bytes: utf8 text, hex, base64, or unpadded base64url. Present for operation "decode".',
      ),
    result: z
      .string()
      .describe(
        'The transformed value: encoded text for encode; for decode, the recovered bytes as UTF-8 text, hex, base64, or unpadded base64url per outputEncoding.',
      ),
  }),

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
        "The decoded bytes are binary, not UTF-8 text. Retry with outputEncoding 'hex' or 'base64' to receive the raw bytes losslessly.",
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
    if (input.operation === 'encode') {
      if (input.outputEncoding !== undefined) {
        throw ctx.fail(
          'output_encoding_not_applicable',
          'outputEncoding is only valid when operation is "decode".',
        );
      }
      if (!input.value.isWellFormed()) {
        throw ctx.fail(
          'invalid_text',
          'value contains an unpaired UTF-16 surrogate and cannot be encoded as UTF-8.',
        );
      }
      ctx.log.info('Encode', { encoding: input.encoding });
      return {
        encoding: input.encoding,
        operation: input.operation,
        result: encode(input.value, input.encoding),
      };
    }
    const outputEncoding = input.outputEncoding ?? 'utf8';
    let result: string;
    try {
      result = decode(input.value, input.encoding, outputEncoding);
    } catch (err) {
      if (err instanceof NotUtf8Error) {
        throw ctx.fail(
          'decode_not_utf8',
          `value decodes to ${input.encoding} bytes that are not valid UTF-8 text.`,
        );
      }
      throw ctx.fail('decode_failed', `value is not valid ${input.encoding}.`);
    }
    ctx.log.info('Decode', { encoding: input.encoding, outputEncoding });
    return { encoding: input.encoding, operation: input.operation, outputEncoding, result };
  },

  format: (result) => {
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
