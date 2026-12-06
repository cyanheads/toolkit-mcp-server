/**
 * @fileoverview toolkit_generate_qr — encode text or a URL into a QR code as SVG
 * markup, base64-encoded PNG bytes, or a terminal-renderable string. Pure compute
 * via the qrcode library; always-on. The artifact a model cannot type out itself.
 * @module mcp-server/tools/definitions/generate-qr.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdown } from '@cyanheads/mcp-ts-core/utils';
import QRCode, { type BitMatrix, type QRCode as QrSymbol } from 'qrcode';

/**
 * Ceiling on the rendered PNG's edge in pixels. Three caller-supplied inputs
 * multiply into one raster — `data` (via the symbol version), `margin`, and
 * `scale` — so bounding any one of them alone leaves the product unbounded: a
 * ~3 KB request would otherwise render a ~6000 px square and hold the RGBA
 * buffer behind it for the length of the call. At this edge the worst case is
 * ~16 MB, and every realistic scale still fits.
 */
export const QR_MAX_PNG_EDGE_PX = 2048;

/** Modules per side for a QR symbol version (RFC-fixed: 21 at v1, +4 per version). */
const modulesForVersion = (version: number): number => version * 4 + 17;

/** Whether `data` fits in a version-40 symbol at the lowest error-correction level (`L`). */
function fitsAtLevelL(data: string): boolean {
  try {
    QRCode.create(data, { errorCorrectionLevel: 'L' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Draw the symbol as Unicode half-blocks, two module rows per text line, with
 * no escape sequences. Light modules — the quiet zone included — are ink and
 * dark modules are blank, so the grid reads with correct polarity on a dark
 * background without setting one. A trailing half-row past an odd edge is
 * left blank.
 */
function renderTerminal(modules: BitMatrix, margin: number): string {
  const edge = modules.size + 2 * margin;
  const isLight = (x: number, y: number): boolean => {
    if (y >= edge) return false;
    const row = y - margin;
    const col = x - margin;
    if (row < 0 || col < 0 || row >= modules.size || col >= modules.size) return true;
    return !modules.data[row * modules.size + col];
  };
  const lines: string[] = [];
  for (let y = 0; y < edge; y += 2) {
    let line = '';
    for (let x = 0; x < edge; x++) {
      const top = isLight(x, y);
      const bottom = isLight(x, y + 1);
      line += top ? (bottom ? '█' : '▀') : bottom ? '▄' : ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

export const generateQrTool = tool('toolkit_generate_qr', {
  title: 'toolkit-mcp-server: generate QR code',
  description: `Encode text or a URL into a QR code. data is the content to encode (a link, a generated identifier such as toolkit_generate_id's ids[0], or any string). format selects the output: svg returns inline SVG markup sized in pixels, png_base64 returns base64-encoded PNG bytes (with mimeType and byteLength), and terminal returns plain Unicode half-block characters (no escape codes) for a monospace display, drawn for a dark background: light modules, quiet zone included, are blocks and dark modules are spaces. errorCorrection (L/M/Q/H) trades data capacity for damage tolerance, margin sets the quiet-zone width in modules, and scale sets pixels per module for svg and png_base64, so both are (modules + 2 × margin) × scale pixels per side. The returned version (1–40) reflects how dense the encoded data is. png_base64 rejects an image past ${QR_MAX_PNG_EDGE_PX} px per side with a typed raster_too_large error, so a dense symbol needs a lower scale; svg is vector markup and carries no such limit.`,
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z.object({
    data: z
      .string()
      .min(1)
      .max(7089)
      .describe(
        'The text or URL to encode (well-formed UTF-8). QR capacity depends on mode and errorCorrection: at level L (version 40), ceilings are 7089 digits (numeric), 4296 characters from 0-9 A-Z $%*+-./: and space (alphanumeric), or 2953 UTF-8 bytes (byte mode, where a non-ASCII character takes 2–4 bytes). Mixed payloads split across modes automatically. The 7089-character schema cap is only the numeric upper bound; over-capacity data is rejected with a typed data_too_large error.',
      ),
    format: z
      .enum(['svg', 'png_base64', 'terminal'])
      .default('svg')
      .describe(
        'Output format: svg markup, png_base64 (raster bytes), or terminal (plain Unicode half-blocks, drawn for a dark background).',
      ),
    errorCorrection: z
      .enum(['L', 'M', 'Q', 'H'])
      .default('M')
      .describe(
        'Error-correction level: L (~7% recoverable) to H (~30%). Higher tolerance lowers data capacity.',
      ),
    margin: z
      .number()
      .int()
      .min(0)
      .max(20)
      .default(4)
      .describe('Quiet-zone width in modules around the symbol. The spec recommends 4.'),
    scale: z
      .number()
      .int()
      .min(1)
      .max(32)
      .default(4)
      .describe(
        `Pixels per module for svg (its width and height) and png_base64. Ignored for terminal. png_base64 also bounds the whole image at ${QR_MAX_PNG_EDGE_PX} px per side, so a dense symbol or a wide margin admits a lower scale than 32 there.`,
      ),
  }),
  /**
   * The payload key is `data` here and `value` on toolkit_encode_value and
   * toolkit_hash_value; all three name the string to encode. `content` is the
   * output field's name, which a caller round-tripping a result reaches for.
   */
  inputAliases: { text: 'data', content: 'data', value: 'data' },
  // Flat object; mimeType is set for svg/png, byteLength only for png_base64.
  output: z.object({
    format: z.enum(['svg', 'png_base64', 'terminal']).describe('The format that was produced.'),
    content: z
      .string()
      .describe(
        'The QR artifact: SVG markup, the terminal half-block grid (newline-separated rows), or base64 PNG bytes for png_base64.',
      ),
    mimeType: z
      .enum(['image/svg+xml', 'image/png'])
      .optional()
      .describe('MIME type of content for image formats. Absent for the terminal format.'),
    byteLength: z
      .number()
      .optional()
      .describe('Decoded byte size of the PNG. Present only for png_base64.'),
    version: z
      .number()
      .describe(
        'QR symbol version (1–40); higher versions hold denser data and indicate denser content.',
      ),
  }),

  errors: [
    {
      reason: 'invalid_text',
      code: JsonRpcErrorCode.ValidationError,
      when: 'data contains an unpaired UTF-16 surrogate, which has no UTF-8 encoding.',
      recovery:
        'Pass well-formed UTF-8 text without unpaired UTF-16 surrogates, or verify data was not truncated mid-codepoint.',
    },
    {
      reason: 'data_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'data exceeds the QR capacity for the chosen errorCorrection level and encoding mode.',
      recovery: 'Shorten data, or lower errorCorrection (H→Q→M→L) to raise capacity, then retry.',
    },
    {
      reason: 'raster_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'format is png_base64 and (modules + 2 × margin) × scale exceeds the pixel budget.',
      recovery: `Lower scale (and margin if needed) so the rendered image stays within ${QR_MAX_PNG_EDGE_PX} px per side, or request format svg, which has no raster budget.`,
    },
  ],

  async handler(input, ctx) {
    if (!input.data.isWellFormed()) {
      throw ctx.fail(
        'invalid_text',
        'data contains an unpaired UTF-16 surrogate and cannot be encoded as UTF-8.',
      );
    }
    const errorCorrectionLevel = input.errorCorrection;
    // create() picks the encoding mode(s) and symbol version and is the single
    // chokepoint that rejects over-capacity data: the schema's 7089 cap is the
    // level-L numeric ceiling, so alphanumeric, byte-mode, or higher-EC payloads
    // can still exceed capacity. Translate that library error into data_too_large.
    let symbol: QrSymbol;
    try {
      symbol = QRCode.create(input.data, { errorCorrectionLevel });
    } catch (err) {
      if (err instanceof Error && /too big/i.test(err.message)) {
        // Report UTF-8 byte count (not UTF-16 code units: one "✓" is three bytes).
        // Probe level L when not already at L so the hint only suggests lowering
        // errorCorrection when level L can actually hold the payload.
        const canLowerEc = errorCorrectionLevel !== 'L' && fitsAtLevelL(input.data);
        const message = `data is ${Buffer.byteLength(input.data, 'utf8')} bytes (UTF-8), which exceeds the QR capacity at error-correction level ${input.errorCorrection}.`;
        throw canLowerEc
          ? ctx.fail('data_too_large', message)
          : ctx.fail('data_too_large', message, {
              recovery: {
                hint: 'Shorten data to fit within QR version-40 level-L capacity (up to 7089 digits, 4296 alphanumeric characters, or 2953 UTF-8 bytes), then retry.',
              },
            });
      }
      throw err;
    }
    const { version } = symbol;
    const modules = modulesForVersion(version);
    const edgePx = (modules + 2 * input.margin) * input.scale;
    ctx.log.info('Generated QR', { format: input.format, version });

    if (input.format === 'svg') {
      // width/height are presentational attributes on vector markup, so they
      // honor scale without rasterizing anything — no pixel budget applies.
      const content = await QRCode.toString(input.data, {
        type: 'svg',
        errorCorrectionLevel,
        margin: input.margin,
        width: edgePx,
      });
      return { format: 'svg' as const, content, mimeType: 'image/svg+xml' as const, version };
    }

    if (input.format === 'terminal') {
      const content = renderTerminal(symbol.modules, input.margin);
      return { format: 'terminal' as const, content, version };
    }

    // png_base64 is the only format that rasterizes, so it is the only one that
    // needs a budget: svg is vector markup and terminal is a character grid.
    // The check runs before toBuffer(), so an over-budget request costs nothing.
    if (edgePx > QR_MAX_PNG_EDGE_PX) {
      const maxScale = Math.floor(QR_MAX_PNG_EDGE_PX / (modules + 2 * input.margin));
      throw ctx.fail(
        'raster_too_large',
        `this request renders a ${edgePx}×${edgePx} px image, over the ${QR_MAX_PNG_EDGE_PX} px budget.`,
        {
          recovery: {
            hint: `Retry with scale ${maxScale} or lower (margin ${input.margin}, version ${version} → ${modules} modules), or request format svg, which has no ${QR_MAX_PNG_EDGE_PX} px raster budget.`,
          },
        },
      );
    }

    const png = await QRCode.toBuffer(input.data, {
      type: 'png',
      errorCorrectionLevel,
      margin: input.margin,
      scale: input.scale,
    });
    const content = png.toString('base64');
    // The bytes ride content[] as a standard MCP image block so clients reading
    // that surface can render the code; structuredContent.content keeps the
    // same base64 for callers bound to the declared output contract.
    ctx.content.image(content, 'image/png');
    return {
      format: 'png_base64' as const,
      content,
      mimeType: 'image/png' as const,
      byteLength: png.length,
      version,
    };
  },

  // One combined block so every field (content, mimeType, byteLength, version)
  // is always rendered — the linter synthesizes all fields at once.
  format: (result) => {
    const meta = [
      `format ${result.format}`,
      `version ${result.version}`,
      result.mimeType ? `mimeType ${result.mimeType}` : undefined,
      result.byteLength != null ? `${result.byteLength} bytes` : undefined,
    ]
      .filter(Boolean)
      .join(', ');
    // svg/terminal embed the renderable artifact; png is summarized, since its
    // bytes already reach content[] as an image block and structuredContent.content
    // as base64 — a third copy in the markdown twin buys nothing. The terminal
    // grid is fenced so a Markdown client keeps the spaces its dark modules are.
    const body =
      result.format === 'png_base64'
        ? ' The PNG is attached as an image block.'
        : result.format === 'svg'
          ? `\n\n\`\`\`svg\n${result.content}\n\`\`\``
          : `\n\n${markdown().codeBlock(result.content).build().trimEnd()}`;
    return [{ type: 'text', text: `QR code (${meta}).${body}` }];
  },
});
