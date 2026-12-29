# toolkit-mcp-server — Design

A from-scratch rebuild of the legacy v1.0.1 `toolkit-mcp-server` on mcp-ts-core: a small grab-bag of system and developer utilities, redesigned **fail-closed**. The always-safe tools register everywhere; the two groups that are unsafe on a shared host (network diagnostics, system monitoring) are **off by default behind enable-gates**, so the hosted deployment exposes only what carries no SSRF or info-disclosure risk.

The server exposes nine tools. Seven are always available and two require operator configuration.

---

## MCP Surface

### Tools

| Tool | Summary | readOnlyHint | openWorldHint | Key inputs | Output shape |
|---|---|---|---|---|---|
| `toolkit_hash_value` | Generate a digest or HMAC, or constant-time-compare a value against an expected digest. | `true` | `false` | `operation` (`generate`\|`compare` — omitted resolves to `compare` when `expected` is sent, else `generate`), `value`, `algorithm` (`sha256`\|`sha384`\|`sha512`\|`sha1`\|`md5`), `digestEncoding` (`hex`\|`base64`\|`base64url`\|`sri` — default `hex`, generate only; `sri` not with `secret`), `expected` (hex, base64, or base64url, bare or `<algorithm>:`/`<algorithm>=`-prefixed including hyphenated `SHA-*`; one or more SRI entries; or one checksum-file line including `HMAC-`-tagged `openssl dgst -hmac` lines; compare only; plain tagged lines and SRI not with `secret`, `HMAC-` lines require `secret`), `inputEncoding` (`utf8`\|`hex`\|`base64` — default `utf8`), `secret` (HMAC key; empty counts as absent), `secretEncoding` (`utf8`\|`hex`\|`base64`\|`base64url` — default `utf8`) | `{ algorithm, operation, hmac?, digest?, matches?, lengthInBytes? }` |
| `toolkit_generate_id` | Mint cryptographically-random identifiers (UUIDv4/UUIDv7/ULID), single or batch. | `true`¹ | `false` | `type` (`uuid_v4`\|`uuid_v7`\|`ulid`), `count` | `{ type, ids[], count }` |
| `toolkit_inspect_id` | Inspect UUID metadata and extract UUIDv1, UUIDv6, UUIDv7 and ULID timestamps. | `true` | `false` | One `id` or a nonempty `ids` array | `{ results[], failedCount, unprocessedIds[] }` |
| `toolkit_convert_time` | Read the server clock or convert an epoch or ISO date-time. | `true` | `false` | `time?`, `epochUnit?`, `fromTimeZone?`, `timeZones?` (maximum 500) | `{ iso, epochMs, epochSeconds, epochUnit?, now, secondsFromNow, zones[] }` |
| `toolkit_generate_qr` | Encode text/URL into a QR code as SVG markup, base64 PNG bytes, or a terminal-renderable string. | `true` | `false` | `data`, `format` (`svg`\|`png_base64`\|`terminal`), `errorCorrection`, `margin`, `scale` | `{ format, content, mimeType?, byteLength?, version }` |
| `toolkit_encode_value` | Encode or decode one value or a batch across base64 / base64url / hex / URL / form. | `true` | `false` | `operation` (`encode`\|`decode`), `encoding`, `value` or `values`, `outputEncoding` (`utf8`\|`hex`\|`base64`\|`base64url`\|`windows-1252` — decode only; omitted means `utf8`) | `{ encoding, operation, outputEncoding?, result }` or `{ encoding, operation, outputEncoding?, results[], failedCount, unprocessedValues[] }` |
| `toolkit_geolocate_ip` | Resolve public IPs or hostnames to geographic and network metadata via an external geo API. | `true` | `true` | One `target` or ordered `targets` (maximum 1000) | Scalar `GeoResult` (see Data Model); batch `{ results, failedCount, unprocessedTargets }`, first 100 positions served |
| `toolkit_check_network` | **Gated.** Network diagnostics — ping, traceroute, TCP connectivity, or host IPv4 egress-IP detection. | `true` | `true` | `mode` (`ping`\|`traceroute`\|`connectivity`\|`public_ip`), `target` (required for all modes except `public_ip`), `port` (connectivity only), `count`, `timeoutMs`, `family` (`4`\|`6`, ignored for `public_ip`) | `{ mode, target?, resolvedIp?, reachable?, outcome?, rttMs?, sent?, received?, packetLossPercent?, hops?, publicIp? }` |
| `toolkit_check_system` | **Gated.** Host system facts — OS, CPU, memory, root disk space, load average, or network interfaces. | `true` | `false` | `what` (`os`\|`cpu`\|`memory`\|`disk`\|`load`\|`interfaces`) | `{ what, ...facetFields }` |

¹ `toolkit_generate_id` is `readOnlyHint: true` — minting draws from the CSPRNG and returns it, modifying nothing — paired with `idempotentHint: false`, since each call produces fresh non-reproducible entropy (the whole point) and must not be cached or deduplicated. It performs no external I/O, so `openWorldHint: false`. `toolkit_convert_time` also declares `idempotentHint: false` because every result includes a fresh clock reading.

**Gated tools register conditionally.** `toolkit_check_network` registers only when `TOOLKIT_ENABLE_NET_DIAGNOSTICS=true`; `toolkit_check_system` only when `TOOLKIT_ENABLE_SYSTEM_INFO=true`. When a flag is off the tool is **absent from `tools/list`** — invisible, not present-and-erroring (see Design Decisions: fail-closed).

### Resources

None in v1 beyond the published skill below. Every capability is an action (compute / mint / probe), not a stable addressable entity — there is no `toolkit://thing/{id}` that an agent would inject as context. A geolocation result is a live lookup, not a durable record. Resources add nothing a tool-only client can't already reach.

### Prompts

None in v1. The tools are self-explanatory single actions with no recurring multi-step interaction pattern worth templating.

### Skill

`skills/toolkit-guide/SKILL.md`, served through the Skills extension (`createApp({ skills: 'skills' })`) as `skill://toolkit-guide/SKILL.md`, carries the gates the tool descriptions don't: interpreting embedded ID timestamps, reading a digest or signature mismatch, webhook and JWT signing inputs, moving digest bytes between encodings, who runs an IP's network, and host diagnostics. The server `instructions` name it and carry what a client that never loads it still needs.

---

## Overview

`toolkit-mcp-server` gives an agent (and its human) a handful of quick utilities without leaving the conversation: hash a value, mint or inspect IDs, convert times, make a QR code, locate an IP. It wraps no single product API — it is mostly an **internal-capability** server (Node crypto, `os`/`process`, pure string transforms) with **one external dependency among its always-on tools** (an IP-geolocation API); the gated `toolkit_check_network` also goes out, to the hosts it probes and to an egress-IP echo service.

The honest framing carried from the design thread: a utility server fights an agent-self-serve headwind. A code-capable agent hashes a string or base64s a blob inline in its sandbox. The tools that *durably* earn a call are the ones the model **can't** self-serve:

1. **ID generation** — real CSPRNG entropy. A language model is a poor RNG; "make me a random UUID" produced by the model is not random.
2. **QR generation** — artifact bytes (PNG/SVG) the model cannot type out.
3. **IP geolocation** — external data the model doesn't have.

Hash, encode, and compare are kept because they are cheap, complete the set, and have genuine value in **chat clients with no code sandbox** (Claude Desktop, mobile) where the model can't self-serve either. Lead the README and tool descriptions with ID-gen and QR, not hashing.

The network and system tools serve **local-deployment operators** running diagnostics on their own machine/network — which is exactly why they are gated off when the server is hosted on a shared host, where the same capability becomes an SSRF / internal-recon / info-disclosure vector.

Primary agent workflows: "give me 5 ULIDs for these records", "turn this URL into a scannable QR", "where is `203.0.113.7` and who owns it", "verify this download matches the vendor's published SHA-256", and (local only) "can this box reach `db.internal:5432`".

---

## Requirements

**Functional**

- Seven always-on tools register on every transport and every deployment with zero configuration: `toolkit_hash_value`, `toolkit_generate_id`, `toolkit_inspect_id`, `toolkit_convert_time`, `toolkit_generate_qr`, `toolkit_encode_value`, `toolkit_geolocate_ip`.
- Two gated tools register only when their enable-flag is set: `toolkit_check_network`, `toolkit_check_system`.
- Hashing supports sha256 (default), sha384, sha512, sha1, md5. `compare` is **constant-time** (`crypto.timingSafeEqual`). md5/sha1 are exposed for checksum compatibility and for verifying existing HMAC-SHA1 signatures only, and the description must say so. A non-empty `secret` makes the digest `HMAC(algorithm, secret, value)` for generate and compare alike, read per `secretEncoding` (`utf8` default | `hex` | `base64` | `base64url`, the last for a JWK `k`); the output then carries `hmac: true`, and the secret never appears in output, error messages, or `ctx.log`. That covers webhook signatures (GitHub `X-Hub-Signature-256` pastes as `expected` as-is) and HS256 JWT signatures; JWT parsing and asymmetric signatures stay out of scope. `inputEncoding` (`utf8` default | `hex` | `base64`) controls how `value` is interpreted before hashing — necessary so the agent can hash raw binary data supplied as hex or base64 without round-tripping through a decode step. UTF-8 `value` and `secret` inputs are verified with `String.prototype.isWellFormed()` so unpaired UTF-16 surrogates fail `invalid_input_encoding` / `invalid_secret_encoding` rather than hashing U+FFFD. `digestEncoding` (`hex` default | `base64` | `base64url` | `sri`) sets the generated digest's form, `base64url` being unpadded (RFC 4648 §5, the JWS signature encoding) and `sri` refused with a secret, since SRI carries plain digests, as an SRI or plain tagged-line `expected` is on a compare with a secret; `expected` is recognized by shape at the algorithm's digest length — hex, base64, or base64url, bare or `<algorithm>:`/`<algorithm>=`-prefixed (including hyphenated `SHA-1`/`SHA-256`/`SHA-384`/`SHA-512`); SRI, colon-separated fingerprints and HTTP digest dictionaries, or one checksum-file line as `sha256sum`, `shasum`, `md5`, or `openssl dgst` prints it (including `HMAC-`-tagged `openssl dgst -hmac` lines when `secret` is set, and failing `expected_hmac_without_secret` without one) — since published digests arrive in every one of those forms (npm lockfile `integrity`, Subresource Integrity, `Content-MD5`, `x-amz-checksum-sha256`, `SHA256SUMS` lines, OCI and GitHub release-asset `sha256:` digests).
- ID generation uses the platform CSPRNG for all three types and supports batch via `count` (Zod `.max(1000)` — large enough for any realistic batch, small enough to keep the response inline without truncation).
- ID inspection ignores outer whitespace when matching, preserving original strings and order. A blank scalar is absent and a blank list item is invalid. Every UUID reports its version and variant. RFC-variant v7 and ULID use Unix milliseconds. For RFC-variant v1 and v6, decode the 60-bit Gregorian timestamp in integer ticks, then floor to milliseconds. Omit pre-1970 times because Bluetooth identifiers can use the same layout without a creation time.
- Time conversion reads the clock once and uses `Intl.DateTimeFormat` for the selected zones on both runtimes. A numeric epoch carries the unit used. Explicit `epochUnit` disambiguates early dates. A local date or time needs `fromTimeZone`. Resolve it against the offsets around the transition and check that each candidate maps back to that wall time. Zero matches indicate a gap and two indicate a repeated time. Never pick one on the caller’s behalf.
- QR generation emits SVG (text, sized `(modules + 2 × margin) × scale` px), base64-encoded PNG, or a terminal string of plain Unicode half-blocks, with configurable error-correction level, quiet-zone margin, and module scale.
- Encoding covers base64, base64url, hex, URL, and form (`application/x-www-form-urlencoded`) — both directions. `url` uses pure percent-encoding (`+` stays literal); `form` implements the WHATWG `application/x-www-form-urlencoded` serializer (space ↔ `+`, `*-._` and ASCII alphanumerics unescaped, every other UTF-8 byte including `!'()~` percent-escaped; decode converts `+` to space before strict percent-decoding). Encode checks `isWellFormed()` so unpaired UTF-16 surrogates fail `invalid_text` instead of writing U+FFFD or throwing an undeclared `URIError`. Decode is byte-preserving: `outputEncoding` returns the recovered bytes as UTF-8 text (default, fatal on invalid UTF-8), hex, base64, or unpadded base64url (RFC 4648 §5, the form JWK members, JWS signatures, and PKCE `code_challenge` use), so binary payloads and digests transcode without loss. Whitespace in hex/base64/base64url input is ignored; whitespace in `url`/`form` stays literal.
- `windows-1252` is an explicit decode option for legacy text. Map the WHATWG C1 range consistently across runtimes and preserve literal Unicode in URL and form input. Batch `values` use the scalar transform, including errors and hints. An empty array counts as absent, as does `value: ""` beside a nonempty batch. Otherwise even an empty string is data.
- Padding alone is invalid in both base64 alphabets, including for encoded hash inputs, HMAC secrets and expected digests. A genuinely empty input represents zero bytes.
- Geolocation accepts an IP **or** a hostname, resolves to country/region/city, lat/lon, ASN, AS holder and name, org, ISP, timezone, and reports its `source` provider. It is cached and rate-limited.
- `toolkit_check_network` supports `ping`, `traceroute`, `connectivity` (TCP reachability — host via `target`, port via separate `port` param, not inline `host:port` syntax), and `public_ip` (host IPv4 egress IP; the echo service has no IPv6 address, so it can't show whether IPv6 egress works — `target` is absent/ignored for this mode). A hostname resolves once with `lookup(target, { all: true })`; an IP literal skips resolution. An optional `family` (`4`|`6`) filters that set after resolution, never in the lookup (Node on macOS answers `{ family: 6 }` for an IPv4-only name with an IPv4-mapped `::ffff:` address), and an empty filtered set fails as `family_mismatch`. Private/reserved/loopback/link-local addresses are then dropped unless `TOOLKIT_ALLOW_PRIVATE_NETWORK=true`, and `private_target_blocked` fires only when none remain, so a hostname mixing public and private addresses is probed on its public ones and never contacts the rest. With that flag off, no error message names a private/reserved address the resolver returned: `family_mismatch` lists a hostname's public addresses and counts the others, and `private_target_blocked` only counts them, since the server's resolver can return private answers the caller cannot see. An IP literal is the caller's own input and is echoed. The remaining addresses are tried in turn, alternating families and leading with the family of the first (RFC 8305 §4); every attempt is handed an address, never the hostname, so nothing re-resolves past the guard (no `autoSelectFamily`). `connectivity` moves on after `refused` or `unreachable` and spends `timeoutMs` once across all attempts, so an attempt that times out is the last; `ping` and `traceroute` move on only when the binary produced no result for an address, and share one spawn deadline, the longest a single address would get. `resolvedIp` names the address whose result is reported. `ping` derives packet counts from Unix summaries; on Windows it takes sent count from the summary and counts timed echo replies, including IPv6 replies without TTL, because the summary also counts ICMP failure replies. `connectivity` reports an `outcome` (`open` | `refused` | `timeout` | `unreachable`) and, when open, the connect time as `rttMs`. On macOS/BSD an IPv6 address runs `ping6`/`traceroute6`, since their `ping`/`traceroute` reject IPv6; Linux and Windows use one binary for both families.
- `toolkit_check_system` reports host OS, CPU, memory, disk, load, or interfaces. OS names the runtime (`runtime`: `bun` | `node`, `runtimeVersion`) beside `nodeVersion`, which under Bun is the Node.js API level Bun implements. Memory carries `availableBytes` (headroom for new allocations, the same figure under Bun and Node) and, inside a container, `limitBytes`, alongside the raw OS `totalBytes`/`freeBytes`/`usedBytes`. CPU distinguishes host `cores` from the process estimate `availableParallelism`. Unknown `speedMhz` is omitted. Disk measures only the root filesystem or Windows system drive. `freeBytes` includes reserved blocks and `availableBytes` measures usable space for an unprivileged process.

**Non-functional**

- **Fail-closed.** Enable-flags default `false`. The hosted profile sets none → only the seven always-on tools exist.
- **Two-tier network gate.** Even with net-diag enabled, private/reserved destinations need the second explicit `TOOLKIT_ALLOW_PRIVATE_NETWORK` gate. This blocks the cloud-metadata endpoint (`169.254.169.254`) and internal-`10.x`/`172.16/12`/`192.168` recon vectors.
- **Range coverage is a denylist for IPv4 and an allowlist for IPv6.** IPv4 enumerates the IANA special-use blocks; IPv6 admits only `2000::/3` minus the special-use blocks carved out of it (6to4, Teredo, ORCHID/ORCHIDv2, documentation, benchmarking), so unallocated and future-assigned space classifies as reserved instead of slipping through a forgotten denylist entry. IPv4-mapped addresses are classified by their embedded IPv4 in either the dotted (`::ffff:127.0.0.1`) or hex (`::ffff:7f00:1`) spelling.
- **Bun and Node, no Workers build.** One entry point, `src/index.ts`, serves both runtimes. `toolkit_check_network` (raw sockets, the ping/traceroute binaries) and `toolkit_check_system` (`os`/`process`) are **Node-only**: they need `node:` built-ins, which Bun implements and a Workers isolate lacks.
- **Resilience scoped to geolocation.** It gets retry/backoff/cache; the other always-on tools are local and synchronous, and the gated `toolkit_check_network`, which probes its targets and calls an egress-IP echo for `public_ip`, has no resilience layer.
- **Zero-config hosted profile.** Pick a keyless-tier geo provider (ip-api class) so the hosted deployment needs no API key.
- Every tool input field carries `.describe()`; format constraints live in Zod validators (regex/enum/min/max), not just prose. JSON-Schema-serializable types only.
- `format()` is content-complete on every tool (markdown twin of `structuredContent`).

**Out of scope (the drop line)**

Bulk port-scanning, arbitrary-command exec, and arbitrary-URL fetch do **not** belong here at any gate — offensive/recon net work lives in `pentest-mcp-server` under its authorized-use framing. Gating beats deletion only because each gated tool is legitimately useful on a *local* deployment; the dropped capabilities are useful nowhere in this server's purpose.

---

## Data Model

No persistent entities — the server holds no durable records, so there is no opaque-ID lifecycle for an agent to navigate. Inputs are self-supplied (a string to hash, data to encode) or a single network identifier (an IP/hostname the agent already has). The "identifiers" the server deals in are well-known public formats, not server-minted handles:

```ts
/** Hash result. `digest` follows `digestEncoding`; `matches` only on operation:'compare'. */
type HashResult = {
  algorithm: 'sha256' | 'sha384' | 'sha512' | 'sha1' | 'md5';
  operation: 'generate' | 'compare';  // resolved: an omitted operation is reported as what ran
  hmac?: true;              // present when a non-empty `secret` keyed the digest
  digest?: string;          // generate: lowercase hex, base64, unpadded base64url, or `<algorithm>-<base64>`
  matches?: boolean;        // compare: constant-time equality result
  lengthInBytes?: number;   // digest byte length (32 for sha256, 48 for sha384, 64 for sha512, …)
};

/** Generated identifiers — minted, not looked up. */
type IdResult = {
  type: 'uuid_v4' | 'uuid_v7' | 'ulid';
  ids: string[];            // length === count
  count: number;
};

/** Each input retains its position, including duplicates and malformed strings. */
type InspectedId =
  | { id: string; reason: 'invalid_id' }
  | { id: string; format: 'ulid'; timestampMs: number; timestampIso: string }
  | { id: string; format: 'uuid'; version: number; variant: 'ncs' | 'rfc9562' | 'microsoft' | 'future'; timestampMs?: number; timestampIso?: string };

/** QR artifact. `content` is the SVG/terminal string, or base64 for png_base64. */
type QrResult = {
  format: 'svg' | 'png_base64' | 'terminal';
  content: string;
  mimeType?: 'image/svg+xml' | 'image/png';  // absent for terminal
  byteLength?: number;      // decoded byte size for png_base64
  version: number;          // QR symbol version (1–40), reflects data density
};

/** Encode/decode result. */
type EncodeResult = {
  encoding: 'base64' | 'base64url' | 'hex' | 'url' | 'form';
  operation: 'encode' | 'decode';
  outputEncoding?: 'utf8' | 'hex' | 'base64' | 'base64url' | 'windows-1252';  // decode only: how `result` renders the bytes
} & ({ result: string } | {
  results: Array<{ result: string } | { value: string; error: { reason: string; message: string; recovery: { hint: string } } }>;
  failedCount: number;
  unprocessedValues: string[];
});

/**
 * Network diagnostic result. Fields are mode-conditional — not all are present
 * in every mode. `target` is absent for `public_ip` (no target supplied).
 * `reachable` is absent for `traceroute` (hop visibility is the metric, not binary reach).
 * `publicIp` is only present for `public_ip`.
 */
type CheckNetworkResult = {
  mode: 'ping' | 'traceroute' | 'connectivity' | 'public_ip';
  target?: string;           // absent for public_ip
  resolvedIp?: string;       // ping, traceroute, connectivity: the address whose result is reported
  reachable?: boolean;       // ping + connectivity: false is a valid result, not an error
  outcome?: 'open' | 'refused' | 'timeout' | 'unreachable';  // connectivity
  rttMs?: number;            // ping: average echo time; connectivity: connect time, only when open
  sent?: number;             // ping, reachable or not: echo requests transmitted
  received?: number;         // ping: echo replies received
  packetLossPercent?: number; // ping: 0–100, one decimal, computed from sent/received
  hops?: Array<{ hop: number; address: string; rttMs?: number }>;  // traceroute
  publicIp?: string;         // public_ip: the host's IPv4 egress IP as seen by the external probe
};

/**
 * Geolocation. Upstream is sparse — many fields are nullable for reserved
 * ranges, unrouted IPs, or providers that omit ASN on the free tier.
 * Normalization preserves uncertainty; never fabricate from a missing field.
 */
type GeoResult = {
  target: string;           // as supplied (IP or hostname)
  resolvedIp: string;       // hostname resolved to this IP before lookup
  country?: string;         // ISO 3166-1 country name
  countryCode?: string;     // ISO 3166-1 alpha-2 country code
  region?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  asn?: string;             // e.g. "AS15169"
  asHolder?: string;        // holder name after the ASN in ip-api `as`, e.g. "Cloudflare, Inc."
  asName?: string;          // ip-api `asname`, the registry's AS name, e.g. "CLOUDFLARENET"
  org?: string;             // ip-api `org`, else asHolder, else isp; e.g. "Google LLC"
  isp?: string;             // ip-api `isp`, e.g. "Cloudflare, Inc"
  timezone?: string;        // IANA, e.g. "America/Los_Angeles"
  proxy?: boolean;          // known proxy, VPN, or Tor exit
  hosting?: boolean;        // hosting or datacenter network
  mobile?: boolean;         // mobile carrier network
  source: string;           // provider that answered, e.g. "ip-api"
};
```

Every provider string is stripped of control characters and of the bidirectional embedding, override, and isolate controls (U+202A–U+202E, U+2066–U+2069), which can make registry text display reordered, then capped at 256 characters, before it is cached or returned. A control run becomes one space; a bidirectional control is removed outright, since it is invisible formatting, and the U+200E/U+200F marks that RTL names use are kept. Absent and empty provider values stay absent.

**Network identifiers.** Targets are caller-supplied IPv4/IPv6/hostnames — validated by Zod via `z.union([z.ipv4(), z.ipv6(), z.string().regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/)])` (covers both raw IPs and valid hostnames; requires the final dot-separated label to start with an ASCII letter so non-canonical IPv4 spellings like `8.8.8`, `1.1`, `8.8.0x8`, and `010.8.8.8` fail at the schema instead of resolving under OS `inet_aton` rules, while also rejecting bare single-label strings that could alias metadata endpoints). Never minted here. The agent obtains them from its own context (a log line, a URL, a prior tool); the server adds no resolver step beyond `geolocate`/`check_network` doing their own DNS. The private-range guard runs **after** DNS resolution so a hostname can't smuggle a private IP past the Zod validator.

---

## Services

The surface is overwhelmingly internal capability backed by Node builtins — only one true service.

| Service | Wraps | Key methods | Used by |
|---|---|---|---|
| `GeoService` | One external IP-geolocation API (keyless ip-api class by default; provider/key overridable) | `lookup(target, ctx): Promise<GeoResult>` and `lookupBatch(targets, ctx): Promise<GeoBatchResult>` — resolve and guard each target, reuse the IP-keyed TTL cache, normalize sparse provider results, and preserve batch positions and remainder | `toolkit_geolocate_ip` |

Everything else needs **no service** — pure functions over Node builtins, invoked directly from the handler:

- **Hashing / compare** → `node:crypto` (`createHash`, `timingSafeEqual`). No shared state.
- **ID generation** → `node:crypto.randomUUID()` (v4), a UUIDv7 generator, and a ULID generator (both small, deterministic given the CSPRNG seed). One tiny dependency or inline implementation; no service.
- **ID inspection** reads the leading 48 bits from a UUIDv7 or the first ten Crockford digits of a ULID. The ULID leading digit must fit in three bits.
- **QR generation** → a QR-encode library (e.g. `qrcode`) producing SVG string / PNG buffer; `terminal` rendered from the module matrix. Pure compute, no service.
- **Encoding** → `Buffer` (base64/base64url/hex), `encodeURIComponent`/`decodeURIComponent` (URL), and WHATWG `application/x-www-form-urlencoded` (form). No service.
- **Network diagnostics** → `node:net`/`node:dns` plus a ping/traceroute primitive. A thin `NetDiagService` is justified **only** to centralize the private-range guard (the two-tier gate must be enforced in one place, not duplicated per mode); it holds no resilience layer, and its one upstream is the egress-IP echo (`https://api.ipify.org`) that `public_ip` calls. Note: this is a **separate gate from the config-flag guard** — the config flag (`TOOLKIT_ENABLE_NET_DIAGNOSTICS`) controls *registration* at startup; the private-range guard fires at *request time* inside the registered handler. Do not conflate them.
- **System info** → `node:os` / `node:process`, plus, for the memory facet, the cgroup memory-usage file (`node:fs`) under a container limit and `vm_stat` (`node:child_process`) under Bun on macOS. Direct, no service.

**GeoService resilience** (the only always-on external dep):

| Concern | Decision |
|---|---|
| Retry boundary | Fetch + JSON parse are wrapped by `withRetry` from `/utils`; DNS failures are classified before the provider request. Provider 429 is never retried. |
| Backoff | 1–2 s base between retries of a failed lookup. |
| Rate limit | Independent fixed-window single/batch budgets (`TOOLKIT_GEO_RATE_LIMIT_PER_MIN=45`, `TOOLKIT_GEO_BATCH_RATE_LIMIT_PER_MIN=15`), fail-fast with `rate_limited`, seconds, and recovery. Cache hits are free. |
| HTTP check | `fetchWithTimeout` captures `X-Ttl`/`X-Rl` error headers. Provider 429 and successful `X-Rl: 0` set endpoint-local cooldowns; reset falls back to 60 seconds and is capped at one hour. Other HTTP failures are sanitized as `ServiceUnavailable`. |
| Parse classification | Check the status and any echoed address before caching. A provider `fail` is `private_target`. A malformed success or a mismatched address is `provider_unavailable`. |
| Cache | In-memory TTL (default ~1 h) keyed by resolved IP — geolocation is stable, this absorbs repeat lookups and protects the rate budget. |
| Batch | Check trimmed strings in the served prefix before DNS. Keep the original input on every row. A malformed string yields `invalid_target`. Resolve at most eight names at once per batch and guard each IP, reuse cache, then POST eligible misses once to `/batch`. Preserve input positions including duplicates, expose errors and recovery per position, disclose every remainder past 100, reject more than 1000 before work. Compare IPv4-mapped IPv6 and its embedded IPv4 as equal only when matching response rows. Preserve the original resolved address in the request, cache key and result. Malformed cardinality/status/query correlation never attaches another target's metadata. Caller cancellation rejects the call. |
| Provider failure prose | `status: "fail"` yields a server-authored `private_target` message, non-retryability, and recovery; the message names a hostname target, never the address it resolved to. Raw provider prose stays in process logging. Successful metadata retains its bounds. |

No DataCanvas. Batch rows and any unprocessed inputs stay together in the result so a caller can retry a subset directly.

---

## Config

Server-specific env vars live in `src/config/server-config.ts` as a lazy-parsed Zod schema (`parseEnvConfig`, mapping schema paths → env-var names). Booleans use `z.stringbool()` (so `=false` actually disables — `z.coerce.boolean()` can't be turned off).

| Env var | Required | Default | Effect |
|---|---|---|---|
| `TOOLKIT_ENABLE_NET_DIAGNOSTICS` | No | `false` | Registers `toolkit_check_network`. Off → tool absent from `tools/list`. |
| `TOOLKIT_ENABLE_SYSTEM_INFO` | No | `false` | Registers `toolkit_check_system`. Off → tool absent. |
| `TOOLKIT_ALLOW_PRIVATE_NETWORK` | No | `false` | (net-diag on) permits private/reserved/loopback/link-local targets — the **second** explicit gate. Off → such targets are rejected even with net-diag enabled. |
| `TOOLKIT_GEO_API_KEY` | No | — | API key, **if** the configured endpoint needs one. Absent → the keyless ip-api tier, rate-limited but fully functional. |
| `TOOLKIT_GEO_BASE_URL` | No | `http://ip-api.com` | Base URL for an **ip-api-compatible** endpoint — preserve the gateway path before `/json/` and `/batch`, ignoring any query or fragment. The response shape follows ip-api. Override to point at an ip-api pro endpoint or a self-hosted compatible one. The default is plaintext HTTP; ip-api's HTTPS endpoint requires a paid key. |
| `TOOLKIT_GEO_CACHE_TTL_SECONDS` | No | `3600` | GeoService cache TTL. |
| `TOOLKIT_GEO_RATE_LIMIT_PER_MIN` | No | `45` | Max geo-API requests per minute; excess requests are rejected with a retryable rate-limit error. Default matches the ip-api free tier (45 req/min). Raise when using a keyed or higher-tier provider. |
| `TOOLKIT_GEO_BATCH_RATE_LIMIT_PER_MIN` | No | `15` | Independent batch requests per minute; each serves up to 100 input positions. |

**One provider protocol.** There is no provider-selector variable: `GeoService` speaks ip-api and reports `source: "ip-api"` from a fixed literal, so provenance cannot be misstated by configuration. A second provider would arrive as an adapter layer with its own request/response mapping, and could reintroduce a constrained choice then.

**Without keys**, geolocation uses the ip-api free tier. The five local utility tools need no configuration.

Standard framework env vars (`MCP_TRANSPORT_TYPE`, `MCP_HTTP_*`, `MCP_AUTH_MODE`, `MCP_LOG_LEVEL`) are unchanged from the scaffold.

**Packaging sync:** the gate flags and geo vars must be mirrored into `server.json` (`environmentVariables[]`) and `manifest.json` (`mcp_config.env` + `user_config`) — `lint:packaging` (run by devcheck) verifies the names match.

---

## Implementation Order

Each step is independently buildable and testable.

1. **Config** — `src/config/server-config.ts`: the gate flags + geo vars, lazy-parsed. Unit-test the parse and the `stringbool` off-path.
2. **Pure-compute tools** (no deps on each other, no external I/O): `toolkit_hash_value`, `toolkit_encode_value`, `toolkit_generate_id`, `toolkit_inspect_id`, `toolkit_convert_time`. Crypto + Buffer + CSPRNG + Intl. Tests assert digests against known vectors, constant-time compare, round-trip encode/decode, ID format/count, and decoded timestamps.
3. **`toolkit_generate_qr`** — add the QR library, implement the three formats, test SVG well-formedness, PNG base64 decodes to a valid header, terminal string non-empty. Verify `version` reflects data density.
4. **`GeoService` + `toolkit_geolocate_ip`** — service with retry/backoff/cache, then the tool. Tests use a fake provider client; include a **sparse-payload case** (reserved IP, omitted ASN) asserting nullable fields stay null and `format()` doesn't fabricate.
5. **Private-range guard + `NetDiagService`** — the two-tier gate logic, unit-tested against `169.254.169.254`, `10.x`, `127.0.0.1`, `::1`, link-local, and public targets, under both `ALLOW_PRIVATE_NETWORK` states.
6. **`toolkit_check_network`** (Node-only) — the four modes over the guard. Field-test on the local box.
7. **`toolkit_check_system`** (Node-only) — the six facets over `os`, `process` and `statfs`, plus `vm_stat` for the memory headroom under Bun on macOS.
8. **Conditional registration in `index.ts`** — parse the full configuration and assemble the mutable `tools` array inside `setup()`, after framework `.env` loading and before registry construction. Configuration failures receive the startup banner. Test that seven tools register by default and nine with both diagnostic flags enabled, including `.env`-only Node startup.
9. **Polish** — README leading with ID-gen + QR, CHANGELOG, `server.json`/`manifest.json` env sync, `polish-docs-meta`, `security-pass`.

---

## Workflow Analysis

Most tools work in one call. To check the timestamps in a generated batch, pass the `ids` from `toolkit_generate_id` directly to `toolkit_inspect_id`. The inspector also accepts identifiers from other systems. Pass `timestampMs` to `toolkit_convert_time` with `epochUnit: "milliseconds"`. Use a returned geolocation `timezone` as a destination in `timeZones`.

**1. Verify a download against a vendor checksum** (no cross-tool dependency, but a two-arm single tool):

| # | Call | Purpose |
|---|---|---|
| 1 | `toolkit_hash_value` `{ operation: 'compare', algorithm: 'sha256', value: <downloaded-bytes-or-hex>, expected: <vendor-digest> }` | Constant-time compare in one call — the agent does **not** call `generate` then eyeball-match; `compare` is the safe path. `expected` may be the vendor's digest as published: hex, base64, SRI, a `sha256:` digest, or the file's line from a `SHA256SUMS` file. |

The lesson the description must teach: use `operation: 'compare'` with `expected`, not `generate` + manual string equality (timing-unsafe, error-prone for the model). Sending `expected` without `operation` also compares, so the natural "check this against the checksum" call shape never silently degrades to a bare digest.

**2. Make a scannable QR for a generated identifier** (the one genuine cross-tool hop):

| # | Call | Purpose |
|---|---|---|
| 1 | `toolkit_generate_id` `{ type: 'uuid_v7', count: 1 }` | Mint the id. Output `ids[0]` is the value to encode. |
| 2 | `toolkit_generate_qr` `{ data: <ids[0]>, format: 'png_base64' }` | `data` comes from step 1's `ids[0]`. |

The `toolkit_generate_qr` description names this: "data is the content to encode (a link, a generated identifier such as toolkit_generate_id's ids[0], or any string)", and `toolkit_generate_id`'s points the other way ("pass ids[0] as data").

**3. Locate an IP and read who owns it** (single external call):

| # | Call | Purpose |
|---|---|---|
| 1 | `toolkit_geolocate_ip` `{ target: '8.8.8.8' }` | One lookup → country/city/lat-lon + `asn`/`org`, with `isp`, `asHolder`, and `asName` naming the network operator when `org` is a customer label. `target` also accepts a hostname (DNS-resolved first; `resolvedIp` echoes which IP was used). |

No `check_network` dependency — geolocation calls the provider, never the target, so it's SSRF-free and always-on.

**4. Local network reachability check** (gated, two-tier gate in play):

| # | Call | Purpose | Gate |
|---|---|---|---|
| 1 | `toolkit_check_network` `{ mode: 'connectivity', target: 'db.internal', port: 5432 }` | TCP reachability of an internal host. | Requires `TOOLKIT_ENABLE_NET_DIAGNOSTICS=true` (without it, the tool is absent from `tools/list` entirely — not an error, just not there) **and** — because `db.internal` resolves into RFC-1918 — `TOOLKIT_ALLOW_PRIVATE_NETWORK=true` (without this second gate, the registered tool rejects the private target with `private_target_blocked` + a recovery hint naming the flag). |

---

## Design Decisions

- **Fail-closed via conditional registration (the whole point of the rebuild).** Gated tools are *not registered* when their flag is off — invisible in `tools/list`, not present-but-erroring. An agent on the hosted deployment can't even see net-diag/system-info. This inverts the legacy server's everything-on default and is the direct answer to "disable env vars for the insecure ones." Mechanism: `index.ts` builds the `tools` array from `getServerConfig()` flags inside `createApp()` setup, after environment loading and before tool registration.
- **Two-tier network gate.** Enabling net-diag still blocks RFC-1918 / reserved / loopback / link-local by default; reaching internal hosts needs the *second* `TOOLKIT_ALLOW_PRIVATE_NETWORK` gate. Kills the `169.254.169.254` metadata-endpoint and internal-recon SSRF vectors even when diagnostics are intentionally on. The guard lives in one place (`NetDiagService`) so no mode can bypass it.
- **Public-IP detection folds into `check_network`** (`mode: 'public_ip'`), not its own tool — it leaks the host's egress IP, so it belongs behind the same net-diag gate rather than always-on.
- **Mode-enum consolidation over tool sprawl.** Operations that share a noun collapse into one tool with a mode/operation/what/type enum: `hash_value` (generate/compare), `encode_value` (encode/decode × encoding), `generate_qr` (format), `check_network` (4 modes), `check_system` (5 facets). Tightens the catalog and keeps the verb+noun unambiguous. `generate_id` keeps `type` as the discriminator for the same reason.
- **`generate_id` is `readOnlyHint: true` / `idempotentHint: false`.** The two hints answer different questions: read-only asks whether the tool modifies its environment (it does not — it draws entropy and returns it), idempotent asks whether repeat calls add no further effect (they do not repeat — fresh entropy is the feature). `idempotentHint: false` alone carries the don't-cache signal, so claiming a write to get it buckets a side-effect-free tool with genuinely mutating ones and degrades every caller's approval flow.
- **Inspection is a separate, idempotent tool.** Repeating a lookup on the same ID yields the same answer. Combining it with generation would give both operations the generator’s caching behavior.
- **md5/sha1 stay, flagged.** Not a host-security risk (checksums here, not password crypto); dropping them breaks legit file-integrity checks against vendor-published MD5s, and HMAC-SHA1 still signs legacy webhooks (GitHub's `X-Hub-Signature: sha1=…`) and is not broken by SHA-1 collisions. Default to sha256; the description says md5/sha1 are for checksums and verifying existing HMAC-SHA1 signatures only, never passwords or new signatures. Keeping them avoids forcing the agent to a sandbox for a routine vendor-checksum match.
- **`compare` is constant-time.** `crypto.timingSafeEqual`, exposed as a first-class operation so the model never reaches for timing-unsafe string equality.
- **HMAC rides `hash_value` as an optional `secret`, not a separate tool.** A second tool would duplicate the algorithm set, the digest encodings, and the `expected` grammar and compare contract, which already fit webhook and HS256 signatures. The input is named `secret` because the framework redacts argument values by field name (in the opt-in failure-payload log among others) and covers `secret` but not `key`; registering `key` as sensitive would also redact every field ending in `key`. There is no `key` alias either, since that record logs arguments as the caller sent them, before an alias is resolved. An empty `secret` counts as absent, as an empty `expected` does for form clients; UTF-8 secrets keep every byte. Encoded keys and values ignore whitespace, but whitespace alone cannot supply an encoded key. Stripe uses the entire `whsec_` string as text. Standard Webhooks uses the base64-decoded suffix, so stripping the prefix automatically could change the key.
- **`expected` and `outputEncoding` are never silently ignored.** `hash_value`'s `operation` and `encode_value`'s `outputEncoding` carry no schema default so the handler can tell omission from an explicit value; `expected` with an omitted operation compares, and an explicit field that contradicts another (`generate` + `expected`, `encode` + `outputEncoding`) is a typed error rather than a silent no-op.
- **`expected` is read by shape, scoped to the algorithm.** The trimmed value is read in a fixed order, first fit wins: SRI, when its first token is an entry (`sha256-`/`sha384-`/`sha512-`, any case); a refusal of any line break, since a pasted multi-line `SHA256SUMS` holds other files' digests and picking this file's line is the caller's call; a tagged checksum line (`SHA256 (<file>) = <digest>`, OpenSSL's `SHA2-256(<file>)= <digest>`, or `openssl dgst -hmac`'s `HMAC-SHA2-256(<file>)= <digest>` / `HMAC-SHA256(<file>)= <digest>`, the file name running to the last `)` before the digest); an untagged one (`<hex>  <file>`); an HTTP digest field, when the value holds `=:`; a colon-separated fingerprint, bare or labeled; an `<algorithm>:` or `<algorithm>=` prefix (including hyphenated FIPS names `SHA-1`, `SHA-256`, `SHA-384`, `SHA-512` with optional spaces/tabs); a bounded unrecognized-prefix check (`^([A-Za-z][A-Za-z0-9._-]{0,31})([:=,])[ \t]*(\S+)$`, naming the label in `expected_malformed` when its payload decodes to `algorithm`'s length, such as Slack's `v0=<hex>` or Stripe's `v1=<hex>` or a Standard Webhooks `v1,<base64>` token); a bare digest. A bare digest of only hex digits is always read as hex, otherwise standard base64, otherwise base64url: a hex digest of another algorithm can have a valid base64 length (64 hex characters decode to 48 bytes, a sha384 digest), so trying base64 after a failed hex reading would answer `matches: false` where the real problem is the algorithm, and a string valid in both base64 alphabets decodes to the same bytes in either. An untagged line takes a hex digest only, so a run of words is not read as a short base64 digest. A file name of only hex digits gives the line the shape of hex split into whitespace-separated groups, and reading its first group as the digest would report a length mismatch, or point at an algorithm whose compare can only fail, for what is one digest written in pieces. Such a line is read only when its first token, after any leading `\`, has a supported digest's length (32, 40, 64, 96, or 128 hex characters), and neither the file name's tokens joined nor all its tokens joined have one: the whole-line rule refuses one digest cut into pieces, which join back to its length (sha512 as 64 + 64, sha1 as 32 + 8), and the name rule refuses a digest pasted twice and two digests side by side. The first token need not fit `algorithm`, so a line pasted under the wrong algorithm (`md5sum 2026` under sha256) is `expected_length_mismatch` naming the algorithm its digest fits, as the same line for `2026.iso` is. Anything else is `expected_malformed`, with a hint that covers both readings: remove the whitespace from a split digest, or pass a checksum line's bare digest or put a `*` mode marker before its name. The cost that remains, under every algorithm: a line whose file name is itself a digest's length is refused, as two digests side by side are; so is a line whose digest and name join to a supported length, which no length rule can tell from a longer digest split once: an md5 digest before an 8-character name (`deadbeef`, `20261116`) joins to a sha1 digest's 40 characters, and a sha1 digest before a name of 24, 56, or 88 characters joins to 64, 96, or 128. Each still reads as its bare digest or with the `*` marker before the name. The check is a set lookup on the first token's length and one sum over the tokens the value is already split into, so it adds no pass over the characters. An SRI value may carry several space-separated entries, as npm `integrity` can: entries for other algorithms are skipped and it matches when any entry for `algorithm` does. A tag, prefix, or SRI value naming only other algorithms is `expected_algorithm_mismatch` rather than ignored, since it could only ever answer `matches: false`. On the same ground, with a non-empty `secret` an SRI value or a plain tagged line fails `expected_plain_with_secret` before its digest is read, ahead of the algorithm and length checks (including OpenSSL 4's `SHA2-256(stdin)= <hmac>` stdin output, which omits `HMAC-` and is indistinguishable from a plain stdin digest); symmetrically, an `HMAC-`-tagged line (`HMAC-SHA2-256(<file>)= <digest>`, `HMAC-SHA256(<file>)= <digest>`) compares as an HMAC when `secret` is supplied and fails `expected_hmac_without_secret` ahead of algorithm and length checks when `secret` is absent or empty. Untagged lines (`openssl dgst -r -hmac` prints `<hex> *<file>`), prefixed digests (`sha256=` is the webhook signature header form), and bare digests compare as HMACs, and the refusal's hint names the prefix for the call's own algorithm (`sha512=<hex>` under sha512). A digest in a recognized form at the wrong length stays `expected_length_mismatch`, its hint naming the algorithm that length belongs to unless a tag or prefix already names one; only unrecognizable input is `expected_malformed`. Every pattern runs over uncapped caller text, so each one pairs adjacent quantifiers over disjoint character classes and runs in linear time.
- **Published fingerprints and HTTP digests.** Colon-separated byte pairs can be bare or algorithm-prefixed. A `Fingerprint=` label and `Content-Digest` or `Repr-Digest` dictionaries carry plain digests, so they conflict with `secret`. Read each dictionary value as standard base64 even when it contains only hex digits. Prefer registered keys over shorthand spellings. For duplicate keys, the last occurrence wins. The `sha` key denotes SHA-1.
- **Text inputs never silently substitute U+FFFD.** UTF-8 decode uses a fatal, BOM-preserving decoder, so invalid UTF-8 bytes fail with `decode_not_utf8` (pointing at `outputEncoding` hex/base64 or Windows-1252 for legacy text) instead of becoming U+FFFD; decoding a `url` or `form` value to `hex`, `base64`, or `base64url` fails `decode_failed` on an unpaired surrogate rather than writing out U+FFFD's bytes for it, while `utf8` output returns the value's literal characters as sent. Symmetrically, UTF-8 text inputs on `toolkit_hash_value` (`value`/`secret` under `utf8`), `toolkit_encode_value` (`encode`, every encoding including `form`), and `toolkit_generate_qr` (`data`) check `String.prototype.isWellFormed()` before encoding and fail with a declared reason (`invalid_input_encoding`, `invalid_secret_encoding`, or `invalid_text`) instead of hashing/encoding U+FFFD or throwing an undeclared `URIError`.
- **Same-millisecond uuid_v7/ulid steps are random.** Within one millisecond a batch advances its suffix by a fresh 32-bit draw plus one, not by one, so the batch stays strictly increasing while no id is derivable from its neighbour — RFC 9562 §6.2 advises against a +1 counter for unguessable ids. This departs from the ULID reference increment on purpose, since the tool's unpredictability claim covers both formats. Overflow is detected on the unmasked sum and falls back to advancing the timestamp and redrawing.
- **Terminal QR is plain half-blocks, drawn for a dark background.** No ANSI escapes, fenced in `content[]`; light modules (quiet zone included) are ink and dark modules are spaces, so the grid keeps correct polarity without setting a background color. `margin` sets its quiet zone like the other formats.
- **SVG honors `scale` as presentational size.** `width`/`height` are `(modules + 2 × margin) × scale`; the markup is still vector, so the PNG pixel budget does not apply.
- **Geolocation is the lone external dep among the always-on tools**, so the only one with `openWorldHint: true`, and the only tool with a resilience layer (retry/backoff/cache). The gated `toolkit_check_network` also declares `openWorldHint: true`: it probes caller-named hosts, and `public_ip` calls an external echo service. Default to a keyless-tier provider (ip-api class) for a zero-config hosted profile; provider/key are overridable for operators who want a richer source.
- **Hostname input on geo/network tools** is accepted and DNS-resolved server-side (`resolvedIp` echoed back) — agents routinely hold a hostname, not an IP, and forcing a separate resolve step is friction. The private-range guard runs **after** resolution so a hostname can't smuggle a request to an internal IP.
- **Network names stay separate instead of collapsing into `org`.** ip-api's `org` is often a customer or sub-allocation label, while `isp`, the AS holder, and `asname` name the operator. Any single precedence drops the other names, and which one is right depends on the question, so `org` keeps its precedence (ip-api `org`, then AS holder, then `isp`) and the three ride beside it. Reverse DNS is out: ip-api's `/batch` endpoint doesn't return it, so single and batch rows couldn't carry it consistently.
- **No resources, no prompts.** Nothing is a durable addressable entity; nothing is a recurring multi-step pattern. A tool-only client gets every tool; the published skill is the one resource listed, and `instructions` carries what a client that never reads it needs.
- **Supersedes, not migrates.** The legacy v1.0.1 codebase isn't ported — clean framework build. On ship, flip catalog status to active; the legacy repo gets the standard deprecation pointer.

---

## Error Contract

Declare a reason and recovery hint for each domain failure, including service failures when the caller can act on them. Framework validation rejects bad arguments before dispatch.

| Tool | reason | code | when | recovery |
|---|---|---|---|---|
| `toolkit_hash_value` | `missing_expected` | `ValidationError` | operation is "compare" but no expected digest was supplied. | Provide expected (the digest to compare against) when operation is "compare". |
| `toolkit_hash_value` | `expected_without_compare` | `ValidationError` | operation is "generate" but an expected digest was also supplied, so it would be ignored. | Set operation to "compare" (or omit it) to check value against expected, or drop expected to generate a digest. |
| `toolkit_hash_value` | `expected_malformed` | `ValidationError` | expected is not a digest in any form the tool reads, spans several lines (a whole checksum file), carries an unrecognized prefix label before a digest, or is an SRI value holding a token that is not an SRI entry, a colon-separated fingerprint with a broken byte pair, or an HTTP digest field with a malformed member. | Pass expected as one digest: hex, base64, or base64url, SRI entries such as sha512-&lt;base64&gt;, one line of a checksum file, a prefixed digest such as sha256:&lt;hex&gt;, a colon-separated fingerprint, or an HTTP digest field such as sha-256=:&lt;base64&gt;: (dynamic hint names an unrecognized prefix label like `v0=`/`v1=`/`v1,` when it precedes an algorithm-sized digest). |
| `toolkit_hash_value` | `expected_length_mismatch` | `ValidationError` | expected is a recognized digest form but its length does not match the algorithm, so compare would always fail. | The expected digest length doesn't match the algorithm. Set algorithm to the one that length belongs to, or check the expected value. |
| `toolkit_hash_value` | `expected_algorithm_mismatch` | `ValidationError` | A checksum tag, fingerprint, prefix, SRI value or HTTP digest field names only other algorithms. | Set algorithm to the one expected names, or pass a digest made with the chosen algorithm. |
| `toolkit_hash_value` | `expected_plain_with_secret` | `ValidationError` | operation is "compare", a secret was supplied, and expected is a digest dictionary, a labeled fingerprint, an SRI value or a tagged checksum line (SHA256 (&lt;file&gt;) = &lt;digest&gt;), forms that carry plain digests, not HMACs. | Drop secret to check the plain digest, or pass the HMAC signature itself as expected, bare or prefixed as &lt;algorithm&gt;=&lt;hex&gt;. |
| `toolkit_hash_value` | `expected_hmac_without_secret` | `ValidationError` | operation is "compare", no secret was supplied, and expected is an HMAC-tagged line (HMAC-SHA2-256(&lt;file&gt;)= &lt;digest&gt;), which carries an HMAC, not a plain digest. | Supply secret (and secretEncoding if the key is not UTF-8) to check the HMAC, or pass a plain digest instead. |
| `toolkit_hash_value` | `sri_unsupported_algorithm` | `ValidationError` | digestEncoding is "sri" and algorithm is md5 or sha1, which SRI does not define. | Use algorithm sha256, sha384, or sha512 for an SRI digest, or set digestEncoding to base64 or hex. |
| `toolkit_hash_value` | `invalid_input_encoding` | `ValidationError` | value is not valid for the declared inputEncoding (e.g. non-hex characters with inputEncoding "hex", or an unpaired UTF-16 surrogate with inputEncoding "utf8"). | Input is not valid for the declared inputEncoding. Verify the encoding matches the byte representation, or pass well-formed UTF-8 text without unpaired UTF-16 surrogates. |
| `toolkit_hash_value` | `invalid_secret_encoding` | `ValidationError` | secret is not valid for the declared secretEncoding (e.g. non-hex characters with secretEncoding "hex", or an unpaired UTF-16 surrogate with secretEncoding "utf8"). | Set secretEncoding to how secret is written: utf8 for well-formed plain-text webhook secrets (no unpaired UTF-16 surrogates), base64url for a JWK k value, or hex or base64 for raw key bytes. |
| `toolkit_hash_value` | `sri_with_secret` | `ValidationError` | digestEncoding is "sri" on operation "generate" and a secret was supplied; SRI carries plain digests, not HMACs. | Set digestEncoding to hex, base64, or base64url for an HMAC, or drop secret to generate a plain SRI digest. |
| `toolkit_generate_qr` | `invalid_text` | `ValidationError` | data contains an unpaired UTF-16 surrogate, which has no UTF-8 encoding. | Pass well-formed UTF-8 text without unpaired UTF-16 surrogates, or verify data was not truncated mid-codepoint. |
| `toolkit_generate_qr` | `data_too_large` | `ValidationError` | data exceeds the QR capacity for the chosen errorCorrection level and encoding mode. | Shorten data, or lower errorCorrection (H→Q→M→L) to raise capacity, then retry (when already at L or data exceeds level-L capacity, dynamic hint says to shorten data only). |
| `toolkit_generate_qr` | `raster_too_large` | `ValidationError` | format is png_base64 and (modules + 2 × margin) × scale exceeds the pixel budget. | Lower scale (and margin if needed) so the rendered image stays within 2048 px per side, or request format svg, which has no raster budget. |
| `toolkit_encode_value` | `invalid_text` | `ValidationError` | operation is "encode" and value contains an unpaired UTF-16 surrogate, which has no UTF-8 encoding. | Pass well-formed UTF-8 text without unpaired UTF-16 surrogates, or verify the source string was not truncated mid-codepoint. |
| `toolkit_encode_value` | `decode_failed` | `ValidationError` | operation is "decode" but value is malformed for the chosen encoding. | Value isn't valid for the chosen encoding. Verify the encoding matches the input, or switch operation to 'encode'. |
| `toolkit_encode_value` | `decode_not_utf8` | `ValidationError` | operation is "decode", outputEncoding is utf8 (or omitted), and the decoded bytes are not valid UTF-8 text. | Choose hex or base64 for the original bytes, or windows-1252 for legacy Western European text. |
| `toolkit_encode_value` | `output_encoding_not_applicable` | `ValidationError` | operation is "encode" and outputEncoding was supplied; it selects how decoded bytes are returned. | outputEncoding applies only to decode. Drop outputEncoding to encode text, or set operation to 'decode'. |
| `toolkit_geolocate_ip` | `unresolvable_host` | `ValidationError` | A hostname target failed DNS resolution. | Hostname didn't resolve. Verify it, or pass an IP address directly. |
| `toolkit_geolocate_ip` | `private_target` | `ValidationError` | The target resolves to a private/reserved IP, or to a public-format IP the provider reports as unlocatable (reserved, unrouted, or bogon); neither has public geolocation. | This address is private, reserved, unrouted, or bogon, so it has no public geolocation. Pass a routable public IP address, or a hostname that resolves to one. |
| `toolkit_geolocate_ip` | `rate_limited` | `RateLimited` | The endpoint request quota or provider cooldown is exhausted. | Wait the reported number of seconds before retrying, or reuse a cached result. |
| `toolkit_geolocate_ip` | `provider_unavailable` | `ServiceUnavailable` | Network, provider or reply failure. | Retry later. |
| `toolkit_geolocate_ip` | `provider_access_denied` | `ServiceUnavailable` | HTTP 401 or 403. | Ask the operator to check the base URL and API key. |
| `toolkit_check_network` | `egress_echo_unavailable` | `ServiceUnavailable` | Echo failed or supplied no usable IPv4 address. | Retry later. |
| `toolkit_check_network` | `private_target_blocked` | `ValidationError` | The target, or every address a hostname target resolves to, is private/reserved/loopback/link-local and TOOLKIT_ALLOW_PRIVATE_NETWORK is off. | This target is a private/reserved address. Set TOOLKIT_ALLOW_PRIVATE_NETWORK=true to permit local-network diagnostics. |
| `toolkit_check_network` | `unreachable` | `ServiceUnavailable` | No diagnosis ran: a hostname target could not be resolved, which fails every mode, connectivity included; or the ping/traceroute binary gave no result for any address tried, because it is missing or could not start, was stopped at its time limit, or exited with an error status and no readable result. | If the hostname could not be resolved, check its spelling or pass its IP address instead; connectivity resolves it the same way. If ping or traceroute gave no result, run mode connectivity with the port of a service the host runs (e.g. 443), which needs no binary. |
| `toolkit_check_network` | `family_mismatch` | `ValidationError` | family is set and the target has no address of that family: an IP address of the other family, or a hostname without such a record. | Omit family to probe whichever family the target has, or set family to match an address the target resolves to. |
| `toolkit_check_network` | `missing_target` | `ValidationError` | mode is ping, traceroute, or connectivity and no target was supplied. | Pass target as an IPv4/IPv6 address or hostname, or use mode public_ip, which takes no target. |
| `toolkit_check_network` | `missing_port` | `ValidationError` | mode is connectivity and no port was supplied. | Pass port as a separate number (e.g. 443) — connectivity needs one to connect to. |
| `toolkit_check_system` | `memory_stats_unavailable` | `ServiceUnavailable` | what is memory, the server runs under Bun on macOS, and the host page statistics could not be read because the statistics command failed to start, did not finish in time, exited with a non-zero status, was terminated by a signal, or printed no page counts. | Retry once; if it fails again, treat memory headroom as unknown on this host rather than estimating it, and use the other facets, which do not read these statistics. |
| `toolkit_check_system` | `disk_stats_unavailable` | `ServiceUnavailable` | No system drive or root statistics. | Check filesystem access before retrying. |
| `toolkit_convert_time` | `invalid_time` | `ValidationError` | Invalid calendar date, number or range. | Supply an ISO date-time or a decimal epoch string. |
| `toolkit_convert_time` | `epoch_unit_not_applicable` | `ValidationError` | Unit supplied without a numeric time. | Omit the unit. |
| `toolkit_convert_time` | `from_time_zone_not_applicable` | `ValidationError` | Source zone supplied without a local time. | Use `timeZones` for output. |
| `toolkit_convert_time` | `missing_time_zone` | `ValidationError` | Local time lacks a source zone. | Supply a zone or an offset. |
| `toolkit_convert_time` | `unknown_time_zone` | `ValidationError` | Unrecognized zone. | Supply an IANA name. |
| `toolkit_convert_time` | `nonexistent_local_time` | `ValidationError` | Clock skipped this time. | Choose a time outside the gap. |
| `toolkit_convert_time` | `ambiguous_local_time` | `ValidationError` | Clock repeated this time. | Use the intended offset and omit the source zone. |

A host that is simply down is not an error: ping and connectivity report it as `reachable: false`, a valid result the agent acts on. The `unreachable` reason covers only the cases where no diagnosis could run at all. A hostname that does not resolve throws it before any probe, in every mode: `connectivity` resolves through the same guard, so it is no fallback for a resolution failure. For ping, the dividing line is the packet-loss summary: a run that printed one is a result whatever its exit status, and `reachable` is whether any reply came back (Linux iputils exits 1 on partial loss too), while a binary that never spawned (the error names the binary and its errno, e.g. `ENOENT`) or exited without a summary it could read (the error says the output could not be interpreted and carries its stderr) throws `unreachable`. Traceroute counts only a clean exit as a result. For both, a run killed at its spawn timeout with no result (the error says it did not finish within that many milliseconds) ends the probe there, without trying the hostname's remaining addresses, and throws `unreachable`.

`toolkit_generate_id` has no domain-specific failure contract — bad input is rejected at the schema as `InvalidParams`, and there's no partial-success or multi-step finalize. `memory_stats_unavailable` covers the only subprocess `toolkit_check_system` runs: under Bun on macOS, `memory` runs `vm_stat` (bounded by a 5-second timeout and the caller's cancellation), and a run that fails or prints no page counts fails the call rather than reporting free pages as the headroom. `generate_qr`'s three reasons cover what the schema cannot express on its own: `invalid_text` guards unpaired UTF-16 surrogates, `data` is capped at `z.string().max(7089)` (the version-40 level-L numeric-mode ceiling; per-mode level-L limits are 7089 digits, 4296 alphanumeric characters, or 2953 UTF-8 bytes, lower at M/Q/H), with `data_too_large` probing level `L` when `errorCorrection !== 'L'` so its hint suggests lowering `errorCorrection` only when `L` fits, and `raster_too_large` bounds the rendered pixel count (a product of three inputs). `hash_value`'s `expected_without_compare` and `encode_value`'s `output_encoding_not_applicable` reject a contradiction between two supplied fields rather than ignoring one of them, which is also why neither tool gives the discriminating field (`operation`, `outputEncoding`) a schema default: the handler has to see whether it was sent.

---

## Output Design Notes

- **`format()` content-complete on every tool.** Hash → the digest (or match verdict) in a code span; QR `terminal` → the renderable block inside a code fence (so a Markdown client keeps the spaces that are its dark modules), `svg` → the markup, `png_base64` → a note plus byte length (not the full blob inline for PNG); geo → a labeled summary (country, city, coords, ASN/org, ISP and AS holder/name). Every `output` field the model needs appears in the rendered text — `format-parity` enforces it.
- **Batch ID disclosure.** `toolkit_generate_id` with a large `count` is bounded by `z.number().int().min(1).max(1000)` — not a silently truncated list. `count` is small enough that no truncation/`ctx.enrich.truncated` is needed; the array is always complete.
- **Inspection preserves partial results.** The first 1,000 strings each produce an `InspectedId`. `failedCount` counts invalid rows in that prefix. Both surfaces list the rest in `unprocessedIds` for resubmission.
- **Encoding preserves partial results.** The first 1,000 values produce results or input-specific errors in order. Only failures echo the input. Both surfaces include `failedCount` and `unprocessedValues`.
- **Geolocation preserves uncertainty.** Absent upstream fields stay omitted in `structuredContent`; `format()` renders them as unknown. Tests include sparse payloads with omitted metadata.
- **Provider strings render as literal text.** Location names, `asn`, `org`, `isp`, `asHolder`, and `asName` are third-party text, and the network names come from registry records the address holder controls, so `format()` passes each through `escapeMarkdownInline` (`@cyanheads/mcp-ts-core/utils`): every value reads back exactly as `structuredContent` carries it, never as a link, emphasis, or HTML. The authored labels and `_unknown_` stay live Markdown, and the 256-character field cap applies before `format()` runs.
- **PNG bytes don't bloat context.** `png_base64` returns the base64 string in `content` (the artifact the model can't emit, so it must be returned) but `format()` summarizes ("QR code (format png_base64, version {version}, mimeType image/png, {byteLength} bytes). The PNG is attached as an image block.") rather than dumping the base64 into the markdown trailer twice.
- **`source` provenance on geo.** Always report which provider answered, so the agent (and human) can weigh the result.

---

## Known Limitations

- **Geolocation accuracy is provider-bounded.** Keyless ip-api-class data is coarse (city-level at best, often just country/region). Independent single/batch request budgets reject excess work as `rate_limited`; provider 429 closes only its endpoint's cooldown. Cache hits remain available and quota-free. Other provider failures are sanitized as `ServiceUnavailable`.
- **Geolocation is best-effort, not authoritative.** VPNs, proxies, mobile carrier-grade NAT, and anycast all defeat IP→location. Treat results as a hint.
- **Network diagnostics depend on host environment.** ICMP ping may be blocked by the OS or unavailable in a container without `NET_RAW`; traceroute hop visibility varies; `connectivity` (raw TCP) is the most portable mode. The published Docker image ships neither `ping` nor `traceroute`, so those modes throw `unreachable` there. macOS `ping6` has no deadline flag: it sends one echo a second and then waits a fixed 10 s for the last reply, so an IPv6 ping that gets no answer takes about `count` + 10 seconds, whatever `timeoutMs` says. Ping reads its packet-loss summary in English only; a localized Windows prints it in its own language, so a run with no replies there throws `unreachable` (its output could not be interpreted) rather than reporting the host down, and a responding run reports `reachable: true` without the packet counts or RTT. The socket error determines the outcome. `EHOSTUNREACH` and `ENETUNREACH` give `unreachable`. Bun 1.4.x on macOS could return `ECONNREFUSED` for a missing route, so an older deployment can report `refused` in that case. A first address that drops packets silently spends the whole `connectivity` budget and is reported as `timeout` with its `resolvedIp`; `family` pins the other family. `public_ip` reports IPv4 egress only. The hosted profile disables all of this anyway.
- **Container memory depends on the runtime.** Under a cgroup limit, `os.totalmem()`/`os.freemem()` still read the host. Node's `process.availableMemory()` respects the limit but Bun's does not — Bun's is `os.freemem()`, a host figure — so `availableBytes` is clamped to the limit minus the cgroup's current usage (`memory.current`, or `memory.usage_in_bytes` on cgroup v1). That usage includes reclaimable page cache, so under a limit the figure is conservative. With no limit the two runtimes report the same headroom: Bun's `os.freemem()` is already `MemAvailable` on Linux and the available-physical figure on Windows, as Node's `availableMemory()` is, and on macOS, where it is free pages alone, the tool computes Node's figure itself — (free + inactive + purgeable pages) × the page size, read from `vm_stat` on each `memory` call. The usage file is read at `/sys/fs/cgroup`, which inside a container is the container's own cgroup; a process limited by its own cgroup on a bare cgroup-v1 host would read the host-wide figure there and report zero headroom.
- **System info reflects the server host, not the client** — only meaningful on a local/self-hosted deployment, which is why it's gated off by default.
- **md5/sha1 are cryptographically broken** for signatures/passwords. Retained strictly for checksum/compatibility; the description says so.

---

## v1 Scope vs. Deferred

**v1 ships:**

- All nine tools: seven always-on (`toolkit_hash_value`, `toolkit_generate_id`, `toolkit_inspect_id`, `toolkit_convert_time`, `toolkit_generate_qr`, `toolkit_encode_value`, `toolkit_geolocate_ip`) + two gated (`toolkit_check_network`, `toolkit_check_system`).
- Fail-closed conditional registration + the two-tier network gate.
- `GeoService` with retry/backoff/cache against a keyless default provider; provider/key overridable.
- One entry point for Bun and Node, over stdio and Streamable HTTP.
- Full DX: Zod-validated format constraints, typed error contracts, content-complete `format()`, descriptions leading with the criterion-clearing tools.

**Deferred:**

- **Additional hash algorithms** (sha3, blake2/blake3) — add if a real consumer needs them; sha256/512 + md5/sha1-compat cover the field today.
- **Additional ID formats** (nanoid, KSUID, snowflake) — UUIDv4/v7 + ULID cover the common cases.
- **QR decode / read-from-image** — generation is the asymmetric win; decode is rarely asked and the model can often OCR.
- **Richer/keyed geo providers** (MaxMind, ipinfo) as first-class options beyond the override knob.
- **Resources / prompts** — none earn their place in v1; revisit only if a durable entity or recurring workflow emerges.
- **DNS lookup / whois as standalone tools** — out of scope; whois-mcp-server owns that.
