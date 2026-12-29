<div align="center">
  <h1>@cyanheads/toolkit-mcp-server</h1>
  <p><b>Generate and inspect IDs, convert times, hash and encode values, create QR codes and geolocate IPs. Optional host diagnostics. MCP over stdio or Streamable HTTP.</b>
  <div>9 Tools • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-2.6.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/toolkit-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/toolkit-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/toolkit-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/toolkit-mcp-server/releases/latest/download/toolkit-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22toolkit-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Ftoolkit-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://toolkit.caseyjhand.com/mcp](https://toolkit.caseyjhand.com/mcp)

</div>

---

## Overview

Generate and inspect IDs, convert timestamps and time zones, create QR codes and hashes, encode and decode values, and geolocate a public IP or hostname. Only geolocation and the optional network diagnostics make network calls.

### Tools

| Tool | Description |
|:---|:---|
| `toolkit_hash_value` | Generate a digest or HMAC (sha256/sha384/sha512/sha1/md5) as hex, base64, base64url, or SRI, or constant-time-compare a value against an expected digest or signature |
| `toolkit_generate_id` | Mint cryptographically random UUIDv4, UUIDv7, or ULID identifiers, up to 1000 per call |
| `toolkit_inspect_id` | Read UUID versions and variants, and extract timestamps from UUIDv1, UUIDv6, UUIDv7 and ULID identifiers |
| `toolkit_convert_time` | Read the server clock or convert a Unix timestamp or ISO date and time to UTC and IANA time zones |
| `toolkit_generate_qr` | Encode text or a URL as a QR code in SVG, base64 PNG, or terminal half-blocks |
| `toolkit_encode_value` | Encode or decode one value or a batch in base64, base64url, hex, URL percent-encoding, or form (`application/x-www-form-urlencoded`) |
| `toolkit_geolocate_ip` | Resolve a public IP or hostname to country, city, coordinates, ASN, and timezone |
| `toolkit_check_network` | **Gated, off by default.** Ping, traceroute, TCP connectivity, or IPv4 egress-IP check from the server host |
| `toolkit_check_system` | **Gated, off by default.** OS, CPU, memory, root disk space, load average, or network interfaces of the server host |

### Skill

| Skill | Description |
|:---|:---|
| [`toolkit-guide`](./skills/toolkit-guide/SKILL.md) | Interpret ID timestamps, check digests and signatures, prepare webhook and JWT signing inputs, convert digest bytes, identify network operators and diagnose the server host |

MCP clients that support the Skills extension read it as `skill://toolkit-guide/SKILL.md`. Plugin installs load it from `skills/`, which also ships in the npm package, the Docker image, and the `.mcpb` bundle.

## Capability reference

### `toolkit_hash_value` <sub>tool</sub>

- `value` read per `inputEncoding` (`utf8` default, `hex`, `base64`); `algorithm` is `sha256` (default), `sha384`, or `sha512`, with `sha1` and `md5` for checksum compatibility and verifying existing HMAC-SHA1 signatures only; `operation` is `generate` or `compare`, and when omitted it compares if `expected` is sent
- A non-empty `secret` makes the digest an HMAC keyed by it, for webhook signatures (GitHub's `X-Hub-Signature-256` pastes into `expected` as-is) and HS256 JWT signatures; `secretEncoding` is `utf8` (default), `hex`, `base64`, or `base64url` (a JWK `k`). The result then carries `hmac: true`, and the secret is never echoed in the result or an error; a secret invalid for its encoding fails as `invalid_secret_encoding`
- Hex, base64 and base64url data and keys ignore whitespace. Strip the BEGIN and END lines from a PEM file. A whitespace-only encoded key fails. UTF-8 keeps all whitespace, including trailing newlines
- `generate` returns `digest` in `digestEncoding` (`hex` default, `base64`, unpadded `base64url`, or `sri` for plain SHA-2 digests, where an HMAC fails as `sri_with_secret`) plus `lengthInBytes`; `compare` returns `matches` against `expected`, pasted as published: hex, base64, or base64url, bare or prefixed (`sha256:<digest>`, `sha256=<digest>`, or hyphenated `SHA-256: <digest>`); SRI, including a multi-entry npm `integrity` value; or one checksum-file line as `sha256sum`, `shasum`, `md5`, or `openssl dgst` prints it (including `HMAC-`-tagged `openssl dgst -hmac` lines when `secret` is supplied)
- Compare a certificate’s DER bytes against colon-separated hex pairs, bare or labeled (`SHA256:` or `sha256 Fingerprint=`). For `Content-Digest` or `Repr-Digest`, pass the header value, including the colons around each base64 digest. Select the algorithm to check. `sha` means SHA-1. A registered key such as `sha-256` takes precedence over its shorthand `sha256`. For a repeated key, the last value wins
- Padding alone (`=` or `==`) is invalid as a base64 or base64url value, secret, or expected digest. An empty `value` hashes zero bytes and an empty `secret` leaves the digest unkeyed
- A bad `expected` fails as `expected_malformed` (including a whole multi-line checksum file, with a hint to pass the file's own line, hex split by whitespace, with a hint to join it or, for a line naming a file only in hex digits, to pass `<hex> *<file>`, and an unrecognized prefix such as `v0=`, `v1=` or `v1,` before an algorithm-sized digest, naming the prefix to strip), `expected_length_mismatch` (a known unlabeled length suggests an algorithm), `expected_algorithm_mismatch` (a tag, prefix, or SRI entry naming another algorithm), `expected_plain_with_secret` (an SRI value, a plain tagged checksum, a `Fingerprint=` line or a digest dictionary with `secret`), or `expected_hmac_without_secret` (an `HMAC-`-tagged line without `secret`); unpaired UTF-16 surrogates in `utf8` `value` or `secret` fail as `invalid_input_encoding` / `invalid_secret_encoding`

---

### `toolkit_generate_id` <sub>tool</sub>

- `type` is `uuid_v4` (default), `uuid_v7`, or `ulid`; `count` is 1–1000 (default 1)
- `ids` always holds exactly `count` values; `uuid_v7` and `ulid` batches are strictly increasing even within one millisecond, with random gaps so no id is derivable from another

---

### `toolkit_inspect_id` <sub>tool</sub>

- Pass one `id` or a nonempty `ids` array. For example, `{"id":"017f22e2-79b0-7cc3-98c4-dc0c0c07398f"}` returns UUID version `7`, variant `rfc9562`, `timestampMs` `1645557742000` and `timestampIso` `2022-02-22T19:22:22.000Z` in `results[0]`
- UUIDs accept mixed case, braces, `urn:uuid:` and compact 32-digit hex. The tool ignores surrounding whitespace for matching and echoes the original string. A blank `id` counts as absent. A blank array entry is an invalid row
- ULIDs and RFC-variant UUIDv7 carry millisecond timestamps. UUIDv1 and UUIDv6 timestamps are floored to milliseconds and omitted before 1970, since Bluetooth UUIDs can share the v1 layout
- `results` preserves input order and duplicates. Invalid strings yield `reason: "invalid_id"` and count toward `failedCount`. For more than 1,000 IDs, pass the returned `unprocessedIds` as the next `ids` array

---

### `toolkit_convert_time` <sub>tool</sub>

- Omit `time` or leave it blank for the server clock. `{"time":"1300819380","timeZones":["America/New_York"]}` returns `2011-03-22T18:43:00.000Z` and local `2011-03-22T14:43:00.000` with `utcOffset` `-04:00`
- For numeric input, absolute values below `1e11`, `1e14` and `1e17` default to seconds, milliseconds and microseconds respectively, then nanoseconds. Quote large integers. Set `epochUnit` explicitly for early dates. The result records the unit used, `epochSeconds`, `epochMs`, `iso`, `now` and `secondsFromNow` (negative for past times)
- Give an ISO date or local date-time a `fromTimeZone` such as `Europe/Paris`. Omit it for epochs and times with an explicit offset. Skipped local times fail. For a repeated time, resubmit with one of the reported offsets
- `timeZones` sets up to 500 output zones in order. Blank entries are ignored. With no zones left, the result uses UTC

---

### `toolkit_generate_qr` <sub>tool</sub>

- `data` up to 7089 numeric digits, 4296 alphanumeric characters, or 2953 UTF-8 bytes at `errorCorrection` `L`, less at `M` (default), `Q`, and `H`; `format` is `svg` (default), `png_base64`, or `terminal`; `margin` 0–20 modules (default 4), `scale` 1–32 px per module (default 4)
- Returns `content`, the symbol `version` (1–40), `mimeType` for image formats, and `byteLength` for PNG; `png_base64` also arrives as an MCP image block, and `terminal` is plain Unicode half-blocks drawn for a dark background
- Over-capacity input fails as `data_too_large` with its byte count (suggesting a lower `errorCorrection` only when level `L` fits); unpaired UTF-16 surrogates fail as `invalid_text`; a PNG over 2048 px per side fails as `raster_too_large` with a scale that fits, while `svg` and `terminal` have no pixel cap

---

### `toolkit_encode_value` <sub>tool</sub>

- `operation` (`encode` or `decode`) and `encoding` (`base64`, `base64url`, `hex`, `url`, `form`) are required; whitespace in `hex`, `base64`, and `base64url` input is ignored, so wrapped MIME and PEM bodies decode as-is. `url` keeps `+` literal; `form` implements WHATWG `application/x-www-form-urlencoded` (space ↔ `+`, `!'()~` percent-escaped)
- `encode` rejects unpaired UTF-16 surrogates as `invalid_text`. `decode` rejects malformed input as `decode_failed`. By default invalid UTF-8 fails as `decode_not_utf8`. Choose `outputEncoding` `hex`, `base64` or unpadded `base64url` for lossless byte conversion, or `windows-1252` for legacy text. For URL or form data that setting affects escaped bytes only, so `ö%F6` reads as `öö`
- Base64 and base64url accept optional padding on a payload. Padding alone fails as `decode_failed`
- Supply one `value` or a `values` array. A batch uses the same settings for each entry. `results` holds a `result` or the original `value` and an `error` with recovery. `failedCount` covers the first 1,000 positions. Resubmit `unprocessedValues` as `values` for the rest. An empty string alone is data and counts as unset beside a nonempty batch

---

### `toolkit_geolocate_ip` <sub>tool</sub>

- `target` is an IPv4/IPv6 address or a dotted hostname, DNS-resolved first; private or reserved addresses, and public-format ones the provider reports as unlocatable, fail as `private_target`, unresolvable hostnames as `unresolvable_host`
- Or send `targets` (up to 1000) instead, never both: the first 100 return ordered `results` with per-target errors, `failedCount` counts failures, and `unprocessedTargets` lists the rest to resubmit
- Batch entries keep their original spelling. Surrounding whitespace is ignored for lookup. A malformed string gets an `invalid_target` row before DNS. Up to eight DNS lookups run at a time per batch
- A mapped IPv6 address such as `::ffff:1.1.1.1` retains its spelling in `resolvedIp` even when the batch provider echoes `1.1.1.1`
- Returns `country`, `countryCode`, `region`, `city`, `latitude`/`longitude`, `asn`, `asHolder`, `asName`, `org`, `isp`, and `timezone` with `resolvedIp` and `source`; a `true` in `proxy`, `hosting`, or `mobile` means the location describes infrastructure, not a person
- `org` can name a customer or sub-allocation (`APNIC and Cloudflare DNS Resolver project` for `1.1.1.1`); `isp`, `asHolder`, and `asName` (`CLOUDFLARENET`) name the network operator. With no `org` from the provider, `org` carries `asHolder`, then `isp`
- Uses the keyless ip-api free tier over plaintext HTTP by default (`TOOLKIT_GEO_BASE_URL`, `TOOLKIT_GEO_API_KEY`); results are cached per resolved IP
- Single and batch lookups have separate rate limits (`TOOLKIT_GEO_RATE_LIMIT_PER_MIN=45`, `TOOLKIT_GEO_BATCH_RATE_LIMIT_PER_MIN=15`); refusals report `rate_limited` with seconds to wait, and cache hits stay free
- `provider_access_denied` requires the operator to check the endpoint and API key. Retry `provider_unavailable` later. A provider error on a batch request leaves cached and local outcomes intact

---

### `toolkit_check_network` <sub>tool</sub>

- `mode` is `ping`, `traceroute`, `connectivity`, or `public_ip` (the host's IPv4 egress address; it can't show whether IPv6 egress works); `target` is required except for `public_ip`, and `port` (1–65535) for `connectivity`; `count` 1–10 pings (default 3), `timeoutMs` 100–30000 (default 3000, one budget across every address for `connectivity`); `family` `4` or `6` probes one address family
- `egress_echo_unavailable` means the IPv4 echo service failed to supply an address. Retry later
- A hostname resolves once to all its addresses, tried in turn and alternating IPv4 and IPv6 until one gives a result; `resolvedIp` names the address whose result is reported
- A silent host is `reachable: false`, not an error; `ping` adds `rttMs`, `sent`, `received`, and `packetLossPercent`, `connectivity` adds `outcome` (`open`, `refused`, `timeout`, `unreachable`), and `traceroute` returns `hops`; a hostname that won't resolve fails as `unreachable` in every mode, as does ping or traceroute when its binary gives no result for any address tried (missing, stopped at its time limit, or exited with an error), and a `family` the target has no address in fails as `family_mismatch`
- Registered only when `TOOLKIT_ENABLE_NET_DIAGNOSTICS=true`; unless `TOOLKIT_ALLOW_PRIVATE_NETWORK=true`, a hostname's private and reserved addresses are skipped, a target with nothing else fails as `private_target_blocked`, and error messages count those addresses instead of naming them

---

### `toolkit_check_system` <sub>tool</sub>

- `what` is `os`, `cpu`, `memory`, `disk`, `load`, or `interfaces`; exactly one matching facet object is populated
- `cpu.cores` counts host logical cores for interpreting `load`. `availableParallelism` estimates what this process can use. Unknown `speedMhz` is omitted
- `disk` reports `path`, `totalBytes`, `freeBytes` and `availableBytes` for the root filesystem (the container root or Windows system drive). Use `availableBytes` for unprivileged writes. A failed read returns `disk_stats_unavailable`
- `os` names the runtime (`runtime` is `bun` or `node`, `runtimeVersion` its version) beside `nodeVersion`, the Node.js version the process reports
- `memory.availableBytes` is the allocation headroom, the same figure under Bun and Node, and `limitBytes` appears under a container memory limit; `totalBytes`, `freeBytes`, and `usedBytes` are raw OS figures, and on macOS `freeBytes` is free pages alone, so `usedBytes` counts reclaimable cache as used there
- Under Bun on macOS the headroom is read from the host's page statistics; when they can't be read the call fails as `memory_stats_unavailable` instead of reporting free pages
- Registered only when `TOOLKIT_ENABLE_SYSTEM_INFO=true`, since `os` and `interfaces` disclose host topology and version details

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Toolkit-specific:

- Hashing, ID generation and inspection, time conversion, QR encoding, and encode/decode run in-process on `node:crypto`, `Buffer`, `Intl`, and the `qrcode` library, with no upstream calls
- Geolocation calls the provider, never the target, and checks the DNS-resolved IP against private ranges, so a hostname can't reach an internal address
- Fail-closed gating: `toolkit_check_network` and `toolkit_check_system` are absent from `tools/list` unless enabled. Both report on the server's host, not the caller's, so they belong on local or self-hosted deployments
- Two-tier network gate: with diagnostics on, private, loopback, link-local, and reserved targets (the cloud-metadata endpoint included) stay blocked until `TOOLKIT_ALLOW_PRIVATE_NETWORK=true`

Agent-friendly output:

- Provenance: geolocation and network diagnostics echo `resolvedIp`, the address located or probed; geolocation also names its `source` and omits fields the provider didn't report instead of inventing them
- Response shaping: provider strings are capped at 256 characters, stripped of control characters and bidirectional override controls, and Markdown-escaped in `content[]`, so registry-controlled text like `org` can't flood a model's context and reads back as written instead of rendering as links or formatting
- Discriminated outputs: `operation`, `format`, `mode`, and `what` echo what ran, and only that branch's fields are populated
- Typed failures: every declared failure carries a `reason` and a recovery hint, and conflicting inputs (`expected` with `generate`, `outputEncoding` with `encode`) are rejected by name, not ignored

## Getting started

### Public Hosted Instance

A public instance is available at `https://toolkit.caseyjhand.com/mcp` — no installation required. Point any MCP client at it via Streamable HTTP:

```json
{
  "mcpServers": {
    "toolkit-mcp-server": {
      "type": "streamable-http",
      "url": "https://toolkit.caseyjhand.com/mcp"
    }
  }
}
```

### Self-Hosted / Local

Add the following to your MCP client configuration file. No API key is required.

```json
{
  "mcpServers": {
    "toolkit-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/toolkit-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "toolkit-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/toolkit-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with Docker:

```json
{
  "mcpServers": {
    "toolkit-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/toolkit-mcp-server:latest"]
    }
  }
}
```

To enable the gated host-probing tools, add their flags to `env` (or `-e` for Docker):

```json
"env": {
  "MCP_TRANSPORT_TYPE": "stdio",
  "TOOLKIT_ENABLE_NET_DIAGNOSTICS": "true",
  "TOOLKIT_ENABLE_SYSTEM_INFO": "true"
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).
- No API key needed — geolocation uses the keyless [ip-api](https://ip-api.com/) free tier by default.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/toolkit-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd toolkit-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

## Configuration

All variables are optional.

| Variable | Description | Default |
|:---|:---|:---|
| `TOOLKIT_ENABLE_NET_DIAGNOSTICS` | Register the gated `toolkit_check_network` tool. Leave off for hosted or shared deployments. | `false` |
| `TOOLKIT_ENABLE_SYSTEM_INFO` | Register the gated `toolkit_check_system` tool. | `false` |
| `TOOLKIT_ALLOW_PRIVATE_NETWORK` | With network diagnostics on, permit private, reserved, loopback, and link-local targets. | `false` |
| `TOOLKIT_GEO_API_KEY` | API key for the geolocation endpoint, if it requires one. | none |
| `TOOLKIT_GEO_BASE_URL` | Base URL for an ip-api-compatible endpoint. Paths are preserved before `/json/` and `/batch`. Base query strings and fragments are ignored. The keyless default is plaintext HTTP; ip-api's HTTPS endpoint needs a paid key. | `http://ip-api.com` |
| `TOOLKIT_GEO_CACHE_TTL_SECONDS` | In-memory geolocation cache TTL in seconds. | `3600` |
| `TOOLKIT_GEO_RATE_LIMIT_PER_MIN` | Max geolocation requests per minute; cache hits don't count. | `45` |
| `TOOLKIT_GEO_BATCH_RATE_LIMIT_PER_MIN` | Max batch geolocation requests per minute, counted separately. | `15` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for the HTTP server. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (RFC 5424). | `info` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security, changelog sync
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker build -t toolkit-mcp-server .
docker run --rm -p 3010:3010 toolkit-mcp-server
```

The Dockerfile defaults to HTTP transport, stateless session mode, and logs to `/var/log/toolkit-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point — registers the seven always-on tools, and the two gated tools only behind their flags. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). Nine tools, seven always-on and two gated. |
| `src/services/geo` | Geolocation service — DNS resolution, provider call with retry, normalization, in-memory cache. |
| `src/services/network` | Network-diagnostic service plus the shared target schema and private-range classifier. |
| `src/utils` | Strict hex / base64 / base64url decoder shared by `toolkit_hash_value` and `toolkit_encode_value`. |
| `skills/` | The published `toolkit-guide` agent skill. |
| `tests/` | Vitest suites for tools (`tests/tools`) and services (`tests/services`). |

## Development guide

See [`CLAUDE.md` / `AGENTS.md`](./AGENTS.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools in the `createApp()` arrays in `src/index.ts`; a host-probing tool registers only behind an enable flag
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) for details.
