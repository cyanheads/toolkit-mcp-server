/**
 * @fileoverview toolkit_hash_value — generate a cryptographic digest or HMAC,
 * or constant-time-compare a value against an expected digest. Pure compute
 * over node:crypto; always-on (no SSRF or info-disclosure surface).
 * @module mcp-server/tools/definitions/hash-value.tool
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { type BinaryEncoding, decodeStrict, decodeWrapped } from '@/utils/strict-decode.js';

const ALGORITHMS = ['sha256', 'sha384', 'sha512', 'sha1', 'md5'] as const;
type Algorithm = (typeof ALGORITHMS)[number];

/** Digest size in bytes per algorithm — sizes every accepted `expected` shape. */
const DIGEST_BYTES: Record<Algorithm, number> = {
  sha256: 32,
  sha384: 48,
  sha512: 64,
  sha1: 20,
  md5: 16,
};

/** The algorithms Subresource Integrity defines; `<algorithm>-<base64>` exists only for these. */
const SRI_ALGORITHMS: ReadonlySet<Algorithm> = new Set(['sha256', 'sha384', 'sha512']);

/**
 * The bytes `value` holds in `encoding`, or `undefined` when it is not valid in
 * that encoding (including unpaired UTF-16 surrogates under `utf8`).
 */
function decodeBytes(value: string, encoding: 'utf8' | BinaryEncoding): Buffer | undefined {
  if (encoding === 'utf8') return value.isWellFormed() ? Buffer.from(value, 'utf8') : undefined;
  return decodeWrapped(value, encoding);
}

/**
 * How an `expected` digest was read. `digests` holds every candidate at the
 * algorithm's length (several when an SRI value carries more than one entry
 * for it); the other kinds name the ways it can fail to be read. `found`
 * describes a mismatched length in the shape's own unit, for the error
 * message; `fits` names the algorithm an unlabeled digest of that length
 * belongs to, when there is one. `plainWithSecret` names a form that holds
 * only plain digests, met on an HMAC compare; `hmacWithoutSecret` is an
 * `HMAC-`-tagged line met without `secret`. `unknownPrefix` is an
 * unrecognized label before an `algorithm`-sized digest. `splitHex` is hex in
 * whitespace-separated groups that `isChecksumLine` does not read as a line.
 */
type ParsedExpected =
  | { kind: 'digests'; digests: Buffer[] }
  | { kind: 'malformed' }
  | { kind: 'multiline' }
  | { kind: 'splitHex' }
  | { kind: 'unknownPrefix'; prefix: string }
  | {
      kind: 'plainWithSecret';
      form:
        | 'an SRI value'
        | 'a tagged checksum line'
        | 'a fingerprint line'
        | 'an HTTP digest field';
    }
  | { kind: 'hmacWithoutSecret' }
  | { kind: 'lengthMismatch'; found: string; fits?: Algorithm | undefined }
  | { kind: 'algorithmMismatch'; named: Algorithm[] };

/** The supported algorithm whose digest is `size` bytes, if any. */
const algorithmOfSize = (size: number): Algorithm | undefined =>
  ALGORITHMS.find((candidate) => DIGEST_BYTES[candidate] === size);

/** One SRI entry: `<algorithm>-<base64>`, for the algorithms SRI defines, the name in any case. */
const SRI_ENTRY = /^(sha256|sha384|sha512)-(.+)$/i;

/**
 * A tagged checksum or HMAC line: BSD `md5`, `--tag` output, `openssl dgst`
 * (`SHA256 (<file>) = <digest>`, `SHA2-256(<file>)= <digest>`), and `openssl
 * dgst -hmac` / `-mac hmac` (`HMAC-SHA2-256(<file>)= <digest>`,
 * `HMAC-SHA256(<file>)= <digest>`), with GNU's leading `\` for an escaped file
 * name. The greedy `.*` runs the file name to the last `)` before the digest,
 * so a name holding `(`, `)`, or ` = ` parses. The digest class excludes `)`,
 * `=` (bar trailing padding), and whitespace, which keeps the match linear:
 * each candidate `) =` is followed by a run that stops at the next delimiter.
 */
const TAGGED_LINE =
  /^\\?(hmac-)?(md5|sha1|sha256|sha384|sha512|sha2-(?:256|384|512)) ?\(.*\) ?= ?([A-Za-z0-9+/_-]+={0,2})$/i;

/**
 * An untagged checksum line: `sha256sum`, `shasum`, `md5 -r`, `openssl dgst
 * -r` — a hex digest, spaces or tabs, then a file name (with any `*`, `U`, or
 * `^` mode marker) that is discarded. Hex only, so a run of words is not read
 * as a base64 digest of the wrong length. A file name of only hex digits has
 * the shape of a digest split into groups, so `isChecksumLine` decides it.
 */
const CHECKSUM_LINE = /^\\?([0-9a-fA-F]+)[ \t]+\S/;

/** A run of hex digits and nothing else. */
const HEX_DIGITS = /^[0-9a-fA-F]+$/;

/** The hex lengths of the supported digests: 32, 40, 64, 96, and 128 characters. */
const DIGEST_HEX_LENGTHS: ReadonlySet<number> = new Set(
  ALGORITHMS.map((candidate) => DIGEST_BYTES[candidate] * 2),
);

/**
 * Whether a `CHECKSUM_LINE` match is a checksum line, given its hex `digest`
 * (without any leading `\`) and its file name `name` (the tokens after it). A
 * name holding anything besides hex digits always is. A name of only hex
 * digits is one only when `digest` has a supported digest's length and neither
 * the name's tokens joined nor all the tokens joined have one; otherwise the
 * line reads as one digest in pieces. The whole-line rule refuses one digest
 * cut into pieces, which join back to its length (sha512 as 64 + 64, sha1 as
 * 32 + 8); the name rule refuses a digest pasted twice and two digests side by
 * side. `digest` need not fit the call's algorithm, so a line for another
 * algorithm reaches the length check, which names the algorithm it fits. An
 * md5 line for an 8-character name falls to the whole-line rule too: no length
 * rule can tell it from sha1 as 32 + 8. The checks are a set lookup on the
 * digest's length and a sum of token lengths, so they add no pass over the
 * characters.
 */
function isChecksumLine(digest: string, name: string[]): boolean {
  if (!name.every((token) => HEX_DIGITS.test(token))) return true;
  if (!DIGEST_HEX_LENGTHS.has(digest.length)) return false;
  const nameLength = name.reduce((sum, token) => sum + token.length, 0);
  return !DIGEST_HEX_LENGTHS.has(nameLength) && !DIGEST_HEX_LENGTHS.has(digest.length + nameLength);
}

/**
 * A prefixed digest: `sha256:<digest>` (OCI, release assets), `sha256=<digest>`
 * (signature headers), or hyphenated vendor forms such as `SHA-256: <digest>`.
 */
const PREFIXED = /^(md5|sha-?(?:1|256|384|512))[:=][ \t]*(\S+)$/i;

/**
 * An unrecognized label before a non-whitespace payload (such as Slack's `v0=`,
 * Stripe's `v1=`, or unsupported algorithm prefixes like `sha3-256:`). Bounded
 * label length plus disjoint `[ \t]*` and `\S+` classes keeps matching linear.
 */
const UNKNOWN_PREFIX = /^([A-Za-z][A-Za-z0-9._-]{0,31})([:=,])[ \t]*(\S+)$/;

/** A fingerprint has a colon between every pair, unlike whitespace-split hex. */
const FINGERPRINT =
  /^(?:(md5|sha-?(?:1|256|384|512))([ \t]+fingerprint=|[:=])[ \t]*)?([a-f\d]{2}(?::[a-f\d]{2})+)$/i;

/** The algorithm a tag or prefix names, matched in any case; `SHA-256` and OpenSSL's `SHA2-256` are sha256. */
const algorithmNamed = (name: string): Algorithm =>
  // The patterns admit only the supported names, their hyphenated SHA- spellings, and OpenSSL's SHA2- spellings.
  name.toLowerCase().replace(/^sha2?-/, 'sha') as Algorithm;

/**
 * Decode one bare digest by its shape: all hex digits is hex; otherwise
 * standard base64, otherwise base64url. Hex comes first, so a hex digest of
 * the wrong algorithm is a length mismatch even when its length is valid
 * base64 for this one (64 hex characters are the base64 length of a sha384
 * digest). A string valid in both base64 alphabets decodes to the same bytes
 * in each. `size` is in bytes (fractional for odd-length hex); `found` states
 * the length in the shape's own unit.
 */
function decodeDigest(token: string): { bytes: Buffer; size: number; found: string } | undefined {
  if (HEX_DIGITS.test(token)) {
    return {
      bytes: Buffer.from(token, 'hex'),
      size: token.length / 2,
      found: `${token.length} hex characters`,
    };
  }
  for (const alphabet of ['base64', 'base64url'] as const) {
    const bytes = decodeStrict(token, alphabet);
    if (bytes) return { bytes, size: bytes.length, found: `${alphabet} of ${bytes.length} bytes` };
  }
  return;
}

/**
 * Read one digest for `algorithm`. `named` is the algorithm a surrounding tag
 * or prefix names: one other than `algorithm` fails before the length is
 * checked, and a labeled digest of the wrong length gets no `fits`, since its
 * label contradicts the algorithm its length belongs to.
 */
function readDigest(token: string, algorithm: Algorithm, named?: Algorithm): ParsedExpected {
  const digest = decodeDigest(token);
  if (!digest) return { kind: 'malformed' };
  if (named !== undefined && named !== algorithm) {
    return { kind: 'algorithmMismatch', named: [named] };
  }
  if (digest.size !== DIGEST_BYTES[algorithm]) {
    return {
      kind: 'lengthMismatch',
      found: digest.found,
      fits: named === undefined ? algorithmOfSize(digest.size) : undefined,
    };
  }
  return { kind: 'digests', digests: [digest.bytes] };
}

/**
 * Read SRI metadata: every whitespace-separated token must be an entry, the
 * entries naming `algorithm` are the candidates, and entries for other
 * algorithms are skipped, as SRI metadata allows.
 */
function readSri(tokens: string[], algorithm: Algorithm): ParsedExpected {
  const entries: { named: Algorithm; body: Buffer }[] = [];
  for (const token of tokens) {
    const match = SRI_ENTRY.exec(token);
    const body = match && decodeStrict(match[2] as string, 'base64');
    if (!match || !body) return { kind: 'malformed' };
    entries.push({ named: algorithmNamed(match[1] as string), body });
  }
  const selected = entries.filter((entry) => entry.named === algorithm);
  if (selected.length === 0) {
    return { kind: 'algorithmMismatch', named: [...new Set(entries.map((entry) => entry.named))] };
  }
  const wrong = selected.find((entry) => entry.body.length !== DIGEST_BYTES[algorithm]);
  if (wrong) {
    return { kind: 'lengthMismatch', found: `an SRI digest of ${wrong.body.length} bytes` };
  }
  return { kind: 'digests', digests: selected.map((entry) => entry.body) };
}

/**
 * RFC 9530 Content-Digest and Repr-Digest byte sequences. Unlike SRI, a
 * structured dictionary keeps only the last value of a repeated key. Never
 * guess hex here, even when every character in the base64 payload fits it.
 */
function readDigestField(expected: string, algorithm: Algorithm): ParsedExpected {
  const named = new Set<Algorithm>();
  const fieldKey = algorithm === 'sha1' ? 'sha' : algorithm.replace(/^sha/, 'sha-');
  let canonical: Buffer | undefined;
  let alias: Buffer | undefined;
  for (const member of expected.split(',')) {
    const match = /^[ \t]*([a-z*][a-z0-9_.*-]*)=:([A-Za-z0-9+/]*={0,2}):[ \t]*$/i.exec(member);
    if (!match) return { kind: 'malformed' };
    const bytes = decodeStrict(match[2] as string, 'base64');
    if (!bytes) return { kind: 'malformed' };
    const key = (match[1] as string).toLowerCase();
    const name = key === 'sha' ? 'sha1' : key.replace(/^sha-/, 'sha');
    const supported = ALGORITHMS.find((candidate) => candidate === name);
    if (supported) named.add(supported);
    // An alias is a different dictionary key and cannot overwrite the field's own member.
    if (key === fieldKey) canonical = bytes;
    else if (name === algorithm) alias = bytes;
  }
  const selected = canonical ?? alias;
  if (!selected) return { kind: 'algorithmMismatch', named: [...named] };
  if (selected.length !== DIGEST_BYTES[algorithm]) {
    return { kind: 'lengthMismatch', found: `an HTTP digest of ${selected.length} bytes` };
  }
  return { kind: 'digests', digests: [selected] };
}

/**
 * Read a trimmed `expected`, first form that fits: SRI (when the first token
 * is an entry); a line break (a whole checksum file, refused); a tagged
 * checksum or HMAC line; an untagged checksum line, as `isChecksumLine` reads
 * one, the hex groups it refuses being split hex; an HTTP digest field;
 * a colon-separated fingerprint; a prefixed digest; an
 * unrecognized prefix label before an `algorithm`-sized digest; a bare digest.
 * On an HMAC compare (`hmac`), SRI and a plain tagged line are refused before
 * their digest is read; on a plain compare (`!hmac`), an `HMAC-`-tagged line
 * is refused before its digest is read. Every pattern here runs over caller
 * text with no length cap, so each pairs adjacent quantifiers over disjoint
 * classes and stays linear.
 */
function parseExpected(expected: string, algorithm: Algorithm, hmac: boolean): ParsedExpected {
  const tokens = expected.split(/\s+/);
  if (SRI_ENTRY.test(tokens[0] as string)) {
    return hmac ? { kind: 'plainWithSecret', form: 'an SRI value' } : readSri(tokens, algorithm);
  }
  if (/[\r\n]/.test(expected)) return { kind: 'multiline' };
  const tagged = TAGGED_LINE.exec(expected);
  if (tagged) {
    const isHmacTag = tagged[1] !== undefined;
    if (isHmacTag && !hmac) return { kind: 'hmacWithoutSecret' };
    if (!isHmacTag && hmac) return { kind: 'plainWithSecret', form: 'a tagged checksum line' };
    return readDigest(tagged[3] as string, algorithm, algorithmNamed(tagged[2] as string));
  }
  const line = CHECKSUM_LINE.exec(expected);
  if (line) {
    const digest = line[1] as string;
    return isChecksumLine(digest, tokens.slice(1))
      ? readDigest(digest, algorithm)
      : { kind: 'splitHex' };
  }
  if (expected.includes('=:')) {
    return hmac
      ? { kind: 'plainWithSecret', form: 'an HTTP digest field' }
      : readDigestField(expected, algorithm);
  }
  const fingerprint = FINGERPRINT.exec(expected);
  if (fingerprint) {
    if (hmac && fingerprint[2]?.trimStart().toLowerCase() === 'fingerprint=') {
      return { kind: 'plainWithSecret', form: 'a fingerprint line' };
    }
    return readDigest(
      (fingerprint[3] as string).replaceAll(':', ''),
      algorithm,
      fingerprint[1] ? algorithmNamed(fingerprint[1]) : undefined,
    );
  }
  const prefixed = PREFIXED.exec(expected);
  if (prefixed) {
    return readDigest(prefixed[2] as string, algorithm, algorithmNamed(prefixed[1] as string));
  }
  const unknown = UNKNOWN_PREFIX.exec(expected);
  if (unknown) {
    const digest = decodeDigest(unknown[3] as string);
    if (digest && digest.size === DIGEST_BYTES[algorithm]) {
      return { kind: 'unknownPrefix', prefix: `${unknown[1]}${unknown[2]}` };
    }
  }
  return tokens.length > 1 ? { kind: 'malformed' } : readDigest(expected, algorithm);
}

export const hashValueTool = tool('toolkit_hash_value', {
  title: 'toolkit-mcp-server: hash value',
  description:
    'Generate a cryptographic digest or HMAC of a value, or verify a value against an expected digest. Set operation to "generate" for a digest, or "compare" to constant-time-check value against the expected digest — compare is timing-safe and avoids manual string equality checks. Omitting operation compares when expected is supplied and generates otherwise. Algorithm defaults to sha256; sha384 and sha512 are also secure, while md5 and sha1 are exposed ONLY for checksum and file-integrity compatibility and for verifying existing HMAC-SHA1 signatures, and must not be used for passwords, new signatures, or any other security purpose. Set secret to compute HMAC(algorithm, secret, value) instead of a plain digest, for generate and compare alike — the check behind webhook signatures such as GitHub\'s X-Hub-Signature-256 (pass the header value as expected) and HS256 JWT signatures; secretEncoding says how secret is written (utf8 default, hex, base64, or base64url for a JWK k), the result carries hmac: true, and the secret is never echoed back. digestEncoding selects the generated digest form: lowercase hex (default), base64, base64url (unpadded, the JWS signature form), or sri (<algorithm>-<base64>, the npm lockfile integrity and Subresource Integrity form, sha256/sha384/sha512 only, plain digests only). expected is recognized by its shape at the algorithm\'s digest length, so a published checksum can be pasted as-is: a bare hex, base64, or base64url digest; SRI, which may hold several space-separated entries as an npm integrity field can and matches when any entry for algorithm does; one checksum-file or HMAC line as sha256sum, shasum, md5, or openssl dgst prints it (<hex>  <file>, SHA256 (<file>) = <digest>, or HMAC-SHA2-256(<file>)= <digest>); or a digest prefixed sha256:, sha256=, or SHA-256: (OCI and release-asset digests, vendor pages, webhook signature headers). Also accepted: colon-separated hex byte pairs (bare, prefixed or from an OpenSSL Fingerprint= line), and Content-Digest or Repr-Digest field values (sha-256=:<base64>:). Fingerprint= lines and HTTP digest fields require a plain compare without secret. A tag or prefix naming another algorithm fails rather than being ignored, a multi-line checksum file must be cut to the one line for the file, an HMAC-tagged line fails without secret, and with secret an SRI value or a plain tagged line fails, since both carry plain digests. inputEncoding controls how value is read before hashing (utf8 default, or hex/base64 for raw binary data with whitespace ignored) so binary blobs need no decode round-trip. The canonical use is matching a download against a vendor-published checksum or a lockfile integrity entry.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z.object({
    operation: z
      .enum(['generate', 'compare'])
      .optional()
      .describe(
        '"generate" produces a digest; "compare" constant-time-checks value against expected. When omitted, resolves to "compare" if expected is supplied and "generate" otherwise.',
      ),
    value: z
      .string()
      .describe('The data to hash. Whitespace is literal in utf8 and ignored in hex and base64.'),
    algorithm: z
      .enum(ALGORITHMS)
      .default('sha256')
      .describe(
        'Digest algorithm. sha256 (default), sha384, or sha512 for security; md5/sha1 are for checksums and for verifying existing HMAC-SHA1 signatures only — not for new security use.',
      ),
    digestEncoding: z
      .enum(['hex', 'base64', 'base64url', 'sri'])
      .default('hex')
      .describe(
        'Form of the generated digest: lowercase hex (default), standard base64, base64url (URL-safe alphabet, unpadded — the JWS signature form), or sri (<algorithm>-<base64>, sha256/sha384/sha512 only, and not with secret). Applies to operation "generate".',
      ),
    secret: z
      .string()
      .optional()
      .describe(
        'HMAC key. When non-empty, the digest is HMAC(algorithm, secret, value) instead of a plain hash, for generate and compare alike, so a compare then takes the HMAC itself as expected: an SRI value or a plain tagged checksum line carries a plain digest and is rejected, whereas an HMAC-tagged openssl dgst -hmac line (HMAC-SHA2-256(<file>)= <digest>) is accepted only when secret is supplied. An empty string counts as absent. UTF-8 keys retain every character. Encoded keys ignore whitespace and must contain bytes. Drop secret when comparing a Fingerprint= line or HTTP digest field. Never echoed in the result or in error messages.',
      ),
    secretEncoding: z
      .enum(['utf8', 'hex', 'base64', 'base64url'])
      .default('utf8')
      .describe(
        'How secret is written: utf8 text (default, as a webhook signing secret is), hex, base64, or base64url (as a JWK k member is). Read only when secret is non-empty. Whitespace is literal for utf8 and ignored for all other encodings.',
      ),
    expected: z
      .string()
      .optional()
      .describe(
        'The digest to compare against, recognized from its shape at the algorithm\'s digest length: hex (any case), standard base64, or base64url, bare or prefixed as <algorithm>:<digest> or <algorithm>=<digest> (including hyphenated SHA-1/SHA-256/SHA-384/SHA-512 prefixes); SRI (<algorithm>-<base64>); or one checksum-file or HMAC line, <hex>  <file> (sha256sum, shasum, md5 -r), SHA256 (<file>) = <digest> (BSD, --tag, openssl dgst), or HMAC-SHA2-256(<file>)= <digest> (openssl dgst -hmac). Also accepts colon-separated hex byte pairs bare or with those prefixes, <algorithm> Fingerprint=<pairs>, and Content-Digest or Repr-Digest fields as comma-separated <algorithm>=:<base64>: entries (sha means sha1, registered keys take precedence over shorthand, last value wins for repeated keys). Fingerprint= lines and HTTP digest fields require secret to be absent. A bare string of only hex digits is read as hex, and hex split by whitespace is rejected. A <hex>  <file> line whose file name is only hex digits is read as a line only when <hex> has a supported digest\'s length (32, 40, 64, 96, or 128 characters) and neither the name nor <hex> plus the name, whitespace removed, has one; otherwise it reads as split hex and is rejected, as an md5 line for an 8-character name is (pass its bare digest, or put * before the name). An SRI value may carry several space-separated entries: entries for other algorithms are skipped, and it matches when any entry for algorithm matches. A tag or prefix naming another algorithm is rejected, as is a whole multi-line checksum file; an HMAC-tagged line is rejected without a non-empty secret, and with a non-empty secret SRI and plain tagged lines are rejected, since they carry plain digests. Supplying it with operation omitted runs a compare; it is rejected with operation "generate".',
      ),
    inputEncoding: z
      .enum(['utf8', 'hex', 'base64'])
      .default('utf8')
      .describe(
        'How value is decoded before hashing: exact utf8 text or whitespace-tolerant hex or base64.',
      ),
  }),
  /**
   * The payload key is `value` here and `data` on toolkit_generate_qr; these
   * three name the thing being hashed, never the `expected` digest it is
   * compared against.
   */
  inputAliases: { input: 'value', text: 'value', data: 'value' },
  // Flat object; generate populates digest+lengthInBytes, compare populates matches.
  output: z.object({
    algorithm: z.enum(ALGORITHMS).describe('The algorithm used.'),
    operation: z
      .enum(['generate', 'compare'])
      .describe('The operation performed, after resolving an omitted operation.'),
    hmac: z
      .literal(true)
      .optional()
      .describe(
        'Present (true) when the digest is an HMAC keyed by secret; absent for a plain digest.',
      ),
    digest: z
      .string()
      .optional()
      .describe(
        'Digest of value in the requested digestEncoding: lowercase hex, base64, unpadded base64url, or <algorithm>-<base64>; the HMAC when hmac is true. Present for operation "generate".',
      ),
    matches: z
      .boolean()
      .optional()
      .describe(
        'Constant-time equality of the computed digest (the HMAC when hmac is true) against expected. Present for operation "compare".',
      ),
    lengthInBytes: z
      .number()
      .optional()
      .describe(
        'Digest size in bytes (32 for sha256, 48 for sha384, 64 for sha512, 20 for sha1, 16 for md5). Present for "generate".',
      ),
  }),

  errors: [
    {
      reason: 'missing_expected',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "compare" but no expected digest was supplied.',
      recovery: 'Provide expected (the digest to compare against) when operation is "compare".',
    },
    {
      reason: 'expected_without_compare',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "generate" but an expected digest was also supplied, so it would be ignored.',
      recovery:
        'Set operation to "compare" (or omit it) to check value against expected, or drop expected to generate a digest.',
    },
    {
      reason: 'expected_malformed',
      code: JsonRpcErrorCode.ValidationError,
      when: 'expected is not a digest in any form the tool reads, carries an unrecognized prefix label before a digest, spans several lines (a whole checksum file), or is an SRI value holding a token that is not an SRI entry, a colon-separated fingerprint with a broken byte pair, or an HTTP digest field with a malformed member.',
      recovery:
        'Pass expected as one digest: hex, base64, or base64url, SRI entries such as sha512-<base64>, one line of a checksum file, a prefixed digest such as sha256:<hex>, a colon-separated fingerprint, or an HTTP digest field such as sha-256=:<base64>:.',
    },
    {
      reason: 'expected_length_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'expected is a recognized digest form but its length does not match the algorithm, so compare would always fail.',
      recovery:
        "The expected digest length doesn't match the algorithm. Set algorithm to the one that length belongs to, or check the expected value.",
    },
    {
      reason: 'expected_algorithm_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A checksum tag, fingerprint, prefix, SRI value or HTTP digest field names only other algorithms.',
      recovery:
        'Set algorithm to the one expected names, or pass a digest made with the chosen algorithm.',
    },
    {
      reason: 'expected_plain_with_secret',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A secret was supplied with a plain digest in SRI, a plain tagged checksum line, a Fingerprint= line or an HTTP digest field.',
      recovery:
        'Drop secret to check the plain digest, or pass the HMAC signature itself as expected, bare or prefixed as <algorithm>=<hex>.',
    },
    {
      reason: 'expected_hmac_without_secret',
      code: JsonRpcErrorCode.ValidationError,
      when: 'operation is "compare", no secret was supplied, and expected is an HMAC-tagged line (HMAC-SHA2-256(<file>)= <digest>), which carries an HMAC, not a plain digest.',
      recovery:
        'Supply secret (and secretEncoding if the key is not UTF-8) to check the HMAC, or pass a plain digest instead.',
    },
    {
      reason: 'sri_unsupported_algorithm',
      code: JsonRpcErrorCode.ValidationError,
      when: 'digestEncoding is "sri" and algorithm is md5 or sha1, which SRI does not define.',
      recovery:
        'Use algorithm sha256, sha384, or sha512 for an SRI digest, or set digestEncoding to base64 or hex.',
    },
    {
      reason: 'invalid_input_encoding',
      code: JsonRpcErrorCode.ValidationError,
      when: 'value is not valid for the declared inputEncoding (e.g. non-hex characters with inputEncoding "hex", or an unpaired UTF-16 surrogate with inputEncoding "utf8").',
      recovery:
        'Input is not valid for the declared inputEncoding. Verify the encoding matches the byte representation, or pass well-formed UTF-8 text without unpaired UTF-16 surrogates.',
    },
    {
      reason: 'invalid_secret_encoding',
      code: JsonRpcErrorCode.ValidationError,
      when: 'secret is not valid for the declared secretEncoding (e.g. non-hex characters with secretEncoding "hex", or an unpaired UTF-16 surrogate with secretEncoding "utf8").',
      recovery:
        'Set secretEncoding to how secret is written: utf8 for well-formed plain-text webhook secrets (no unpaired UTF-16 surrogates), base64url for a JWK k value, or hex or base64 for raw key bytes.',
    },
    {
      reason: 'sri_with_secret',
      code: JsonRpcErrorCode.ValidationError,
      when: 'digestEncoding is "sri" on operation "generate" and a secret was supplied; SRI carries plain digests, not HMACs.',
      recovery:
        'Set digestEncoding to hex, base64, or base64url for an HMAC, or drop secret to generate a plain SRI digest.',
    },
  ],

  handler(input, ctx) {
    // A form client sends an untouched optional field as "", so an empty or
    // whitespace-only expected counts as absent rather than as a digest, and an
    // empty secret as no secret. Validate a supplied key even if it contains only whitespace.
    const expected = input.expected?.trim() || undefined;
    const secret = input.secret || undefined;
    const operation = input.operation ?? (expected === undefined ? 'generate' : 'compare');
    const { algorithm } = input;

    if (operation === 'generate' && expected !== undefined) {
      throw ctx.fail(
        'expected_without_compare',
        'expected was supplied with operation "generate", which does not compare.',
      );
    }
    if (operation === 'generate' && input.digestEncoding === 'sri') {
      // Checked first: its hint (another digestEncoding) also clears an md5/sha1 SRI request.
      if (secret !== undefined) {
        throw ctx.fail(
          'sri_with_secret',
          'digestEncoding "sri" carries a plain digest, and secret makes this an HMAC.',
        );
      }
      if (!SRI_ALGORITHMS.has(algorithm)) {
        throw ctx.fail(
          'sri_unsupported_algorithm',
          `digestEncoding "sri" is not defined for ${algorithm}.`,
        );
      }
    }

    const data = decodeBytes(input.value, input.inputEncoding);
    if (!data) {
      throw ctx.fail(
        'invalid_input_encoding',
        input.inputEncoding === 'utf8'
          ? 'value is not valid utf8 text (contains an unpaired UTF-16 surrogate).'
          : `value is not valid ${input.inputEncoding}.`,
      );
    }
    let key: Buffer | undefined;
    if (secret !== undefined) {
      key = decodeBytes(secret, input.secretEncoding);
      // The message names the encoding only: the secret never reaches an error.
      if (!key?.length) {
        throw ctx.fail(
          'invalid_secret_encoding',
          input.secretEncoding === 'utf8'
            ? 'secret is not valid utf8 text (contains an unpaired UTF-16 surrogate).'
            : `secret is not valid ${input.secretEncoding}.`,
        );
      }
    }

    const digest = (key ? createHmac(algorithm, key) : createHash(algorithm)).update(data).digest();
    const hmac = key !== undefined;

    if (operation === 'compare') {
      if (expected === undefined) {
        throw ctx.fail('missing_expected');
      }
      const parsed = parseExpected(expected, algorithm, hmac);
      if (parsed.kind === 'plainWithSecret') {
        throw ctx.fail(
          'expected_plain_with_secret',
          `expected is ${parsed.form}, which carries a plain digest, and secret makes this an HMAC.`,
          {
            recovery: {
              hint: `Drop secret to check the plain digest, or pass the HMAC signature itself as expected, bare or prefixed as ${algorithm}=<hex>.`,
            },
          },
        );
      }
      if (parsed.kind === 'hmacWithoutSecret') {
        throw ctx.fail(
          'expected_hmac_without_secret',
          'expected is an HMAC-tagged line, which carries an HMAC, and no secret was supplied.',
        );
      }
      if (parsed.kind === 'unknownPrefix') {
        throw ctx.fail(
          'expected_malformed',
          `expected starts with unrecognized prefix "${parsed.prefix}" before a ${algorithm}-sized digest; only md5, sha1, sha256, sha384, and sha512 prefixes are stripped.`,
          {
            recovery: {
              hint: `If "${parsed.prefix}" wraps a ${algorithm} digest, pass only the digest after "${parsed.prefix}". Otherwise, this tool only strips md5, sha1, sha256, sha384, and sha512 prefixes.`,
            },
          },
        );
      }
      if (parsed.kind === 'malformed') {
        throw ctx.fail(
          'expected_malformed',
          `expected is not a ${algorithm} digest in any form this tool reads (hex, base64, base64url, SRI, a checksum line, a prefixed digest, a colon-separated fingerprint, or an HTTP digest field).`,
        );
      }
      if (parsed.kind === 'multiline') {
        throw ctx.fail(
          'expected_malformed',
          'expected spans several lines; it is read as one digest or one checksum line.',
          {
            recovery: {
              hint: 'Pass only the line for this file from the checksum file, or just its digest.',
            },
          },
        );
      }
      if (parsed.kind === 'splitHex') {
        throw ctx.fail(
          'expected_malformed',
          'expected is hex digits in whitespace-separated groups, which this tool reads as one digest split apart, not as a checksum line.',
          {
            recovery: {
              hint: 'If expected is one digest split by whitespace, remove the whitespace. If it is a checksum line for a file named only in hex digits, pass its bare digest, or put * before the file name: <hex> *<file>.',
            },
          },
        );
      }
      if (parsed.kind === 'algorithmMismatch') {
        if (!parsed.named.length) {
          throw ctx.fail(
            'expected_algorithm_mismatch',
            `The HTTP digest field contains no supported algorithm for ${algorithm}.`,
            {
              recovery: {
                hint: `Pass a digest field containing a ${algorithm} member or its bare digest.`,
              },
            },
          );
        }
        const named = parsed.named.join(' or ');
        throw ctx.fail(
          'expected_algorithm_mismatch',
          `expected names ${named}, but algorithm is ${algorithm}.`,
          {
            recovery: {
              hint: `expected names ${named}. Retry with algorithm ${named}, or pass a ${algorithm} digest.`,
            },
          },
        );
      }
      if (parsed.kind === 'lengthMismatch') {
        const { fits } = parsed;
        throw ctx.fail(
          'expected_length_mismatch',
          `expected is ${parsed.found}, but a ${algorithm} digest is ${DIGEST_BYTES[algorithm]} bytes (${DIGEST_BYTES[algorithm] * 2} hex characters).`,
          {
            recovery: {
              hint: fits
                ? `expected has the length of a ${fits} digest. Retry with algorithm ${fits}, or pass a ${algorithm} digest.`
                : `The expected digest length doesn't match ${algorithm}. Check the algorithm or the expected value.`,
            },
          },
        );
      }
      const matches = parsed.digests.some((candidate) => timingSafeEqual(digest, candidate));
      ctx.log.info('Hash compare', { algorithm, hmac, matches });
      return { algorithm, operation, ...(hmac && { hmac }), matches };
    }

    const rendered =
      input.digestEncoding === 'sri'
        ? `${algorithm}-${digest.toString('base64')}`
        : digest.toString(input.digestEncoding);
    ctx.log.info('Hash generate', { algorithm, hmac, digestEncoding: input.digestEncoding });
    return {
      algorithm,
      operation,
      ...(hmac && { hmac }),
      digest: rendered,
      lengthInBytes: digest.length,
    };
  },

  // Renders whichever fields the operation populated. The linter synthesizes
  // all fields at once, so each is rendered when present.
  format: (result) => {
    const head = [`**Algorithm:** ${result.algorithm}`, `**Operation:** ${result.operation}`];
    if (result.hmac) head.push('**HMAC:** yes, keyed with secret');
    const lines = [head.join(' | ')];
    if (result.digest !== undefined) lines.push(`**Digest:** \`${result.digest}\``);
    if (result.lengthInBytes !== undefined) lines.push(`**Length:** ${result.lengthInBytes} bytes`);
    if (result.matches !== undefined) {
      lines.push(
        `**Matches:** ${result.matches ? 'yes — digest equals expected' : 'no — digest does NOT equal expected'}`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
