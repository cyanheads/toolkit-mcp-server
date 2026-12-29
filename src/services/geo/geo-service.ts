/**
 * @fileoverview GeoService — the always-on tools' one upstream. DNS-resolves a hostname
 * to an IP, calls the ip-api-compatible geolocation endpoint with retry/backoff,
 * bounds and strips the provider's strings, normalizes the sparse payload, and
 * caches by resolved IP under a hard entry cap. The private-range guard runs
 * AFTER resolution so a hostname cannot smuggle a request to an internal IP.
 * @module services/geo/geo-service
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { config } from '@cyanheads/mcp-ts-core/config';
import {
  McpError,
  rateLimited,
  serviceUnavailable,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import {
  defaultIsTransient,
  fetchWithTimeout,
  logger,
  RateLimiter,
  withExtra,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import { isPrivateOrReservedIp, NetworkTargetSchema } from '@/services/network/target.js';
import {
  type GeoBatchFailure,
  type GeoBatchResult,
  GeoFailureReason,
  type GeoResult,
} from './types.js';

/** Sparse ip-api replies may omit location metadata or report unknown fields as null. */
const IpApiResponse = z.object({
  status: z.enum(['success', 'fail']),
  message: z.string().nullish(),
  country: z.string().nullish(),
  countryCode: z.string().nullish(),
  regionName: z.string().nullish(),
  city: z.string().nullish(),
  lat: z.number().nullish(),
  lon: z.number().nullish(),
  timezone: z.string().nullish(),
  isp: z.string().nullish(),
  org: z.string().nullish(),
  as: z.string().nullish(),
  asname: z.string().nullish(),
  proxy: z.boolean().nullish(),
  hosting: z.boolean().nullish(),
  mobile: z.boolean().nullish(),
  query: z.string().optional(),
});
type IpApiResponse = z.infer<typeof IpApiResponse>;
const Recovery = z.object({ hint: z.string() });

const IP_API_FIELDS = Object.keys(IpApiResponse.shape).join(',');

function providerUrl(route: string): URL {
  const { geoBaseUrl, geoApiKey } = getServerConfig();
  const url = new URL(geoBaseUrl);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.pathname += route;
  url.search = '';
  url.hash = '';
  url.searchParams.set('fields', IP_API_FIELDS);
  if (geoApiKey) url.searchParams.set('key', geoApiKey);
  return url;
}

/**
 * The only implemented provider protocol. Reported as `source` and named in the
 * sanitized failure message, so provenance never reflects an environment value:
 * TOOLKIT_GEO_BASE_URL can point at an ip-api-compatible endpoint, but the
 * request and response shapes are always ip-api's.
 */
const GEO_PROVIDER = 'ip-api';

/**
 * Hard cap on resident cache entries. The cache is keyed by resolved IP, so a
 * long-lived process geolocating varied IPs would otherwise grow without bound:
 * an entry for an IP looked up once is never read again, and TTL alone never
 * reclaims a slot nothing touches.
 */
export const GEO_CACHE_MAX_ENTRIES = 1000;

/** Ceiling on any provider-supplied string. No legitimate city or org exceeds it. */
export const GEO_FIELD_MAX_LENGTH = 256;

/**
 * Unicode control characters (C0, DEL, C1) — newlines included. Provider text
 * carrying these can forge structure in the Markdown surface a model reads.
 */
const CONTROL_CHARS = /\p{Cc}+/gu;

/**
 * The bidirectional embedding, override, and isolate controls (U+202A–U+202E,
 * U+2066–U+2069), which can make text display in an order other than the one
 * it is stored in. The U+200E/U+200F marks are not among them.
 */
const BIDI_CONTROLS = /[\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;

type CacheEntry = { result: GeoResult; expiresAt: number };

/** Fixed key for the process-wide outbound geolocation throttle. */
const RATE_LIMIT_KEY = 'geo-lookup';

/**
 * Bound and strip one provider-supplied string. `org`, `isp`, `as`, and
 * `asname` come from registry records the address holder controls, and the
 * keyless ip-api tier is plaintext HTTP, so these values are third-party text
 * that lands verbatim in an LLM's context. Bidirectional embedding, override,
 * and isolate controls are removed outright: they are invisible formatting,
 * not separators, and can make a value display reordered. The left-to-right and
 * right-to-left marks stay, since legitimate RTL names use them. A control
 * run then collapses to a single space rather than vanishing, so stripping
 * cannot weld two words together. The 256-character cap applies after both.
 * Returns `undefined` for an empty result, preserving the no-fabrication rule
 * for absent upstream fields.
 */
function boundedField(value: string | undefined | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value
    .replace(BIDI_CONTROLS, '')
    .replace(CONTROL_CHARS, ' ')
    .trim()
    .slice(0, GEO_FIELD_MAX_LENGTH);
  return cleaned || undefined;
}

/**
 * The `private_target` refusal. A hostname's resolved address is not named,
 * since the server's resolver can return private answers the caller cannot
 * see. An IP literal is the caller's own input.
 */
const privateTarget = (target: string) =>
  validationError(
    isIP(target) !== 0
      ? `${target} is a private/reserved address, which has no public geolocation.`
      : `${target} resolves to a private/reserved address, which has no public geolocation.`,
    { reason: 'private_target' },
  );

/** Compare in IPv6 form because ip-api echoes mapped addresses as plain IPv4. */
function sameIp(query: string, resolvedIp: string): boolean {
  if (!isIP(query) || query.includes('%')) return false;
  const canonical = (ip: string) =>
    new URL(`http://[${ip.includes(':') ? ip : `::ffff:${ip}`}]/`).hostname;
  return canonical(query) === canonical(resolvedIp);
}

/** Shared recovery text for declared scalar errors and individual batch failures. */
export const GEO_RECOVERY = {
  provider_access_denied:
    'Ask the server operator to check TOOLKIT_GEO_BASE_URL and TOOLKIT_GEO_API_KEY.',
  provider_unavailable: 'Try the geolocation lookup again shortly.',
};

function parseReply(raw: unknown, resolvedIp: string): IpApiResponse {
  const row = IpApiResponse.safeParse(raw);
  if (!row.success || (row.data.query !== undefined && !sameIp(row.data.query, resolvedIp))) {
    throw serviceUnavailable(
      'Geolocation provider returned an invalid response. Try again shortly.',
      { reason: 'provider_unavailable', retryable: true },
    );
  }
  return row.data;
}

export class GeoService {
  /**
   * In-memory TTL cache keyed by resolved IP. Geolocation is stable, so repeats
   * are cheap. Writes go through `cacheSet`, which holds the entry count at
   * GEO_CACHE_MAX_ENTRIES; the Map is insertion-ordered, so the oldest key is
   * the eviction victim.
   */
  private readonly cache = new Map<string, CacheEntry>();

  /**
   * Per-process throttle on outbound provider calls, bounded by
   * TOOLKIT_GEO_RATE_LIMIT_PER_MIN so the keyless free tier isn't blown past
   * accidentally. Single fixed key, so the per-key cleanup timer is disabled.
   */
  private readonly rateLimiter: RateLimiter;
  private readonly batchRateLimiter: RateLimiter;
  private readonly cooldownUntil = { single: 0, batch: 0 };

  constructor() {
    this.rateLimiter = this.makeLimiter(getServerConfig().geoRateLimitPerMin);
    this.batchRateLimiter = this.makeLimiter(getServerConfig().geoBatchRateLimitPerMin);
  }

  private makeLimiter(maxRequests: number): RateLimiter {
    const limiter = new RateLimiter(config, logger);
    limiter.configure({ maxRequests, windowMs: 60_000, cleanupInterval: 0 });
    return limiter;
  }

  private quotaError(waitTimeSeconds: number): McpError {
    return rateLimited(`Geolocation quota exhausted. Retry in ${waitTimeSeconds} seconds.`, {
      reason: 'rate_limited',
      waitTimeSeconds,
      retryable: true,
      recovery: {
        hint: `Wait ${waitTimeSeconds} seconds before retrying, or reuse a cached geolocation result.`,
      },
    });
  }

  private checkQuota(endpoint: 'single' | 'batch'): void {
    this.checkCooldown(endpoint);
    try {
      (endpoint === 'single' ? this.rateLimiter : this.batchRateLimiter).check(RATE_LIMIT_KEY);
    } catch (error) {
      if (!(error instanceof McpError)) throw error;
      throw this.quotaError(Number(error.data?.waitTimeSeconds));
    }
  }

  private checkCooldown(endpoint: 'single' | 'batch'): void {
    const wait = Math.ceil((this.cooldownUntil[endpoint] - Date.now()) / 1000);
    if (wait > 0) throw this.quotaError(wait);
  }

  private setCooldown(endpoint: 'single' | 'batch', ttl: string | undefined | null): number {
    const seconds = ttl && /^\d+$/.test(ttl) ? Number(ttl) : Number.NaN;
    const wait = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 60;
    this.cooldownUntil[endpoint] = Math.max(this.cooldownUntil[endpoint], Date.now() + wait * 1000);
    return wait;
  }

  private isProvider429(error: unknown): error is McpError {
    return error instanceof McpError && error.data?.status === 429;
  }

  private async request(
    endpoint: 'single' | 'batch',
    url: URL,
    ctx: Context,
    body?: string,
  ): Promise<unknown> {
    ctx.signal.throwIfAborted();
    this.checkQuota(endpoint);
    try {
      return await withRetry(
        async () => {
          this.checkCooldown(endpoint);
          const response = await fetchWithTimeout(url.toString(), 8000, ctx, {
            signal: ctx.signal,
            errorHeaders: ['X-Ttl', 'X-Rl'],
            ...(body === undefined
              ? {}
              : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }),
          });
          if (response.headers?.get('X-Rl') === '0')
            this.setCooldown(endpoint, response.headers.get('X-Ttl'));
          return response.json();
        },
        {
          operation: endpoint === 'single' ? 'GeoService.lookup' : 'GeoService.lookupBatch',
          context: ctx,
          baseDelayMs: 1500,
          signal: ctx.signal,
          isTransient: (error) =>
            !this.isProvider429(error) &&
            !(error instanceof McpError && error.data?.reason === 'rate_limited') &&
            defaultIsTransient(error),
        },
      );
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      if (err instanceof McpError && err.data?.reason === 'rate_limited') throw err;
      if (this.isProvider429(err)) {
        const headers = err.data?.headers as Record<string, string> | undefined;
        throw this.quotaError(this.setCooldown(endpoint, headers?.['x-ttl']));
      }
      logger.error(
        'Geo provider request failed',
        err instanceof Error ? err : new Error(String(err)),
        withExtra(ctx, { endpoint }),
      );
      const status = err instanceof McpError ? err.data?.status : undefined;
      if (status === 401 || status === 403) {
        throw serviceUnavailable(
          'The geolocation provider denied access.',
          { reason: 'provider_access_denied', retryable: false },
          { cause: err },
        );
      }
      throw serviceUnavailable(
        `Geolocation provider "${GEO_PROVIDER}" is unavailable. Try again shortly.`,
        { reason: 'provider_unavailable', retryable: true },
        { cause: err },
      );
    }
  }

  /** Resolve a hostname to its first A/AAAA address; pass IPs through unchanged. */
  private async resolveTarget(target: string, ctx: Context): Promise<string> {
    ctx.signal.throwIfAborted();
    if (isIP(target) !== 0) return target;
    try {
      const { address } = await new Promise<{ address: string }>((resolve, reject) => {
        const abort = () => reject(ctx.signal.reason);
        ctx.signal.addEventListener('abort', abort, { once: true });
        void lookup(target)
          .then(resolve, reject)
          .finally(() => ctx.signal.removeEventListener('abort', abort));
      });
      return address;
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      throw validationError(`Hostname "${target}" did not resolve.`, {
        reason: 'unresolvable_host',
      });
    }
  }

  /**
   * Geolocate an IP or hostname. Throws `validationError` (reason
   * `private_target`) for private/reserved or provider-unlocatable IPs, and a
   * sanitized `serviceUnavailable` when the provider request fails — the raw
   * upstream error (URL, HTTP status, response body, requestId) is logged
   * server-side but never surfaced to the client.
   */
  async lookup(target: string, ctx: Context): Promise<GeoResult> {
    const resolvedIp = await this.resolveTarget(target, ctx);
    ctx.signal.throwIfAborted();

    if (isPrivateOrReservedIp(resolvedIp)) throw privateTarget(target);

    const cached = this.cache.get(resolvedIp);
    if (cached && cached.expiresAt > Date.now()) {
      ctx.log.debug('Geo cache hit', { resolvedIp });
      return { ...cached.result, target };
    }

    const url = providerUrl(`json/${encodeURIComponent(resolvedIp)}`);
    const raw = await this.request('single', url, ctx);
    ctx.signal.throwIfAborted();
    return this.accept(parseReply(raw, resolvedIp), target, resolvedIp, ctx);
  }

  private accept(raw: IpApiResponse, target: string, resolvedIp: string, ctx: Context): GeoResult {
    if (raw.status === 'fail') {
      logger.debug(
        'Geo provider could not locate address',
        withExtra(ctx, { resolvedIp, providerMessage: raw.message }),
      );
      // Provider classified the IP itself as unlocatable (reserved/bogon/unrouted).
      // This will never succeed on retry, so surface it as a (non-retryable)
      // validation error. The target passed the private-range guard, so it is a
      // public-format address — the recovery hint must NOT imply the caller
      // failed to pass a public IP (it reads oddly for e.g. TEST-NET ranges).
      // As in privateTarget, a hostname's resolved address is not named.
      throw validationError(
        isIP(target.trim()) !== 0
          ? `Geolocation provider could not locate ${target.trim()}.`
          : `${target.trim()} resolves to an address the geolocation provider could not locate.`,
        {
          reason: 'private_target',
          retryable: false,
          recovery: {
            hint: 'This address has no public geolocation (it is reserved, unrouted, or bogon). Use a routable public IP.',
          },
        },
      );
    }

    const result = this.normalize(raw, target, resolvedIp);
    this.cacheSet(resolvedIp, {
      result,
      expiresAt: Date.now() + getServerConfig().geoCacheTtlSeconds * 1000,
    });
    ctx.log.info('Geo lookup', { resolvedIp, country: result.countryCode ?? 'unknown' });
    return result;
  }

  /** Geolocate the first 100 input positions through one independent batch request. */
  async lookupBatch(targets: string[], ctx: Context): Promise<GeoBatchResult> {
    if (targets.length > 1000)
      throw validationError('At most 1000 geolocation targets may be supplied.');
    const results: (GeoResult | GeoBatchFailure)[] = [];
    const pending: { index: number; target: string; resolvedIp: string }[] = [];
    const failure = (target: string, error: unknown): GeoBatchFailure => {
      if (ctx.signal.aborted) throw error;
      if (!(error instanceof McpError)) throw error;
      const reason = GeoFailureReason.parse(error.data?.reason);
      const recovery = error.data?.recovery;
      const hint =
        reason === 'provider_access_denied' || reason === 'provider_unavailable'
          ? GEO_RECOVERY[reason]
          : reason === 'unresolvable_host'
            ? 'Verify the hostname, or pass an IP address directly.'
            : 'Use a routable public IP with public geolocation.';
      return {
        target,
        error: {
          reason,
          message: error.message,
          ...(typeof error.data?.waitTimeSeconds === 'number'
            ? { waitTimeSeconds: error.data.waitTimeSeconds }
            : {}),
          ...(typeof error.data?.retryable === 'boolean'
            ? { retryable: error.data.retryable }
            : {}),
          recovery: recovery ? Recovery.parse(recovery) : { hint },
        },
      };
    };
    // Claim positions from one iterator. DNS completion order never determines POST order.
    const processed = targets.slice(0, 100);
    const positions = processed.entries();
    const resolveNext = async () => {
      for (const [index, target] of positions) {
        ctx.signal.throwIfAborted();
        const parsed = NetworkTargetSchema.safeParse(target.trim());
        if (!parsed.success) {
          results[index] = {
            target,
            error: {
              reason: 'invalid_target',
              message: 'Invalid geolocation target.',
              recovery: {
                hint: 'Pass an IPv4 or IPv6 address or a dotted hostname without a port.',
              },
            },
          };
          continue;
        }
        try {
          const resolvedIp = await this.resolveTarget(parsed.data, ctx);
          ctx.signal.throwIfAborted();
          if (isPrivateOrReservedIp(resolvedIp)) throw privateTarget(parsed.data);
          const cached = this.cache.get(resolvedIp);
          if (cached && cached.expiresAt > Date.now())
            results[index] = { ...cached.result, target };
          else pending[index] = { index, target, resolvedIp };
        } catch (error) {
          results[index] = failure(target, error);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(processed.length, 8) }, resolveNext));
    const misses = pending.filter(Boolean);
    if (misses.length) {
      try {
        const raw = await this.request(
          'batch',
          providerUrl('batch'),
          ctx,
          JSON.stringify(misses.map(({ resolvedIp }) => ({ query: resolvedIp }))),
        );
        if (!Array.isArray(raw) || raw.length !== misses.length)
          throw serviceUnavailable(
            'Geolocation provider returned an invalid batch response. Try again shortly.',
            { reason: 'provider_unavailable', retryable: true },
          );
        // Validate correlation across the whole batch before accepting any cache entry.
        const replies = misses.map((entry, i) => ({
          entry,
          row: parseReply(raw[i], entry.resolvedIp),
        }));
        for (const { entry, row } of replies) {
          ctx.signal.throwIfAborted();
          try {
            results[entry.index] = this.accept(row, entry.target, entry.resolvedIp, ctx);
          } catch (error) {
            results[entry.index] = failure(entry.target, error);
          }
        }
      } catch (error) {
        for (const entry of misses) results[entry.index] = failure(entry.target, error);
      }
    }
    ctx.signal.throwIfAborted();
    return {
      results,
      failedCount: results.filter((row) => 'error' in row).length,
      unprocessedTargets: targets.slice(100),
    };
  }

  /**
   * Map the raw ip-api payload to GeoResult, omitting absent fields (never
   * fabricating). Every provider-supplied string passes through `boundedField`
   * first, so both the returned and the cached result carry bounded, stripped
   * values — including `asn` and `asHolder`, which are derived from the already
   * bounded `as` string rather than the raw one.
   */
  private normalize(raw: IpApiResponse, target: string, resolvedIp: string): GeoResult {
    const result: GeoResult = { target, resolvedIp, source: GEO_PROVIDER };
    const country = boundedField(raw.country);
    if (country) result.country = country;
    const countryCode = boundedField(raw.countryCode);
    if (countryCode) result.countryCode = countryCode;
    const region = boundedField(raw.regionName);
    if (region) result.region = region;
    const city = boundedField(raw.city);
    if (city) result.city = city;
    if (typeof raw.lat === 'number') result.latitude = raw.lat;
    if (typeof raw.lon === 'number') result.longitude = raw.lon;
    const timezone = boundedField(raw.timezone);
    if (timezone) result.timezone = timezone;
    // ip-api's `as` is "AS15169 Google LLC" — split the ASN token from the holder
    // name. An `as` that doesn't open with AS<digits> is kept whole as the asn.
    const asField = boundedField(raw.as);
    if (asField) {
      const match = asField.match(/^(AS\d+)\s*(.*)$/);
      result.asn = match?.[1] ?? asField;
      const asHolder = match?.[2]?.trim();
      if (asHolder) result.asHolder = asHolder;
    }
    const asName = boundedField(raw.asname);
    if (asName) result.asName = asName;
    const isp = boundedField(raw.isp);
    if (isp) result.isp = isp;
    // `org` prefers the dedicated org field, then the AS holder, then isp.
    const org = boundedField(raw.org) ?? result.asHolder ?? isp;
    if (org) result.org = org;
    // Quality flags — absent when the provider does not report them, so the model
    // can tell "not a proxy" from "the provider did not say".
    if (typeof raw.proxy === 'boolean') result.proxy = raw.proxy;
    if (typeof raw.hosting === 'boolean') result.hosting = raw.hosting;
    if (typeof raw.mobile === 'boolean') result.mobile = raw.mobile;
    return result;
  }

  /**
   * Write one cache entry, holding the Map at GEO_CACHE_MAX_ENTRIES by dropping
   * the oldest entry when a new key would push it over. The leading delete is
   * what makes the entry order-relevant — it moves a refreshed key to the tail
   * and keeps the size check from evicting on a plain overwrite; on its own,
   * delete-then-set of the same key would be indistinguishable from a bare set.
   */
  private cacheSet(resolvedIp: string, entry: CacheEntry): void {
    this.cache.delete(resolvedIp);
    while (this.cache.size >= GEO_CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(resolvedIp, entry);
  }
}

// --- Init/accessor pattern ---

let _service: GeoService | undefined;

/**
 * Initialize the GeoService singleton — call from createApp setup(). The service
 * uses parsed server settings for its process-local cache and quota limits;
 * it does not require persistent storage.
 */
export function initGeoService(): void {
  _service = new GeoService();
}

/** Access the GeoService singleton; throws if init was skipped. */
export function getGeoService(): GeoService {
  if (!_service) {
    throw new Error('GeoService not initialized — call initGeoService() in setup()');
  }
  return _service;
}
