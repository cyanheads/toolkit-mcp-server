/**
 * @fileoverview Shared ULID encoding alphabet.
 * @module mcp-server/tools/crockford
 */

/** ULIDs exclude I, L, O and U even when decoding. */
export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
