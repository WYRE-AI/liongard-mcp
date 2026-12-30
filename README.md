# Liongard MCP Server

An MCP (Model Context Protocol) server for interacting with the [Liongard](https://www.liongard.com/) platform. Provides AI assistants with tools to manage inspectors, systems, metrics, alerts, users, and more through Liongard's API.

## One-Click Deployment

> [!IMPORTANT]
> **Before you click:** this server depends on `@wyre-technology/node-liongard`,
> which is hosted on the **GitHub Packages** npm registry. GitHub Packages has no
> anonymous access — even though the package is public, every `npm install` needs a
> token. The cloud builder runs `npm install` for you, so you must give it one, or
> the build fails with `npm error 401 Unauthorized ... npm.pkg.github.com`.
>
> 1. Create a GitHub **Personal Access Token** with the `read:packages` scope
>    ([classic token](https://github.com/settings/tokens/new?scopes=read:packages&description=liongard-mcp%20deploy)).
>    Any GitHub account works — you do **not** need to be a member of the
>    `wyre-technology` org to read its public packages.
> 2. In DigitalOcean App Platform, set an encrypted environment variable named
>    **`GITHUB_TOKEN`** with **Build Time** scope to your PAT. The Dockerfile
>    reads it during installation.

[![Deploy to DO](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/WYRE-AI/liongard-mcp/tree/main)

## Deployment models

### Behind Conduit (supported)

Conduit runs `liongard-mcp` as a container sidecar and calls it through the Conduit gateway.
The gateway signs every `/mcp` request with `X-Gateway-S2S`. The sidecar receives its
own `CONDUIT_S2S_SECRET`. This is the supported production path.
Behind Conduit, CONDUIT_S2S_SECRET is the per-vendor key Conduit issues, not a shared master secret.

### Self-hosted Node container (supported, with S2S)

Set `MCP_TRANSPORT=http` and provide a real `CONDUIT_S2S_SECRET`. Use `AUTH_MODE=env`
(the image default) with `LIONGARD_API_KEY` and `LIONGARD_INSTANCE`, or choose
`AUTH_MODE=gateway` for per-request Liongard credentials. Both modes require a
valid [`X-Gateway-S2S` signature](#http-authentication) on every `/mcp` request.

The HTTP server refuses to start if the secret is missing, is a known placeholder,
or has fewer than 32 characters after trimming whitespace.
For local development only, `MCP_ALLOW_INSECURE_DEV=1` permits an empty secret
and binds only to `127.0.0.1`. The image sets `MCP_HTTP_HOST=0.0.0.0`, so unset
it or set it to `127.0.0.1` for this mode.

### Self-hosted Cloudflare Worker (not supported for production)

Set `CONDUIT_S2S_SECRET` as a Worker secret. In every `AUTH_MODE`, the Worker
(`src/worker.ts`) requires a valid `X-Gateway-S2S` header signed with that secret
on every `/mcp` request except `OPTIONS` preflight. A missing or invalid signature
returns 401. A missing or placeholder secret returns 503. For local development
only, `MCP_ALLOW_INSECURE_DEV=1` permits an empty secret. Placeholders always fail.
Both `/health` and `/healthz` stay open.

By default, the Worker sends no `Access-Control-Allow-Origin` header. Set
`CORS_ALLOWED_ORIGINS` to a comma-separated list of exact origins to echo
matching origins with `Vary: Origin`. Wildcards are ignored.

The Deploy to Cloudflare button has been removed because the deployment flow
does not prompt for `CONDUIT_S2S_SECRET`.

### Durable Objects

This repo does not ship a Durable Object entry.

## Features

- Decision-tree tool architecture — starts with a navigation tool, then exposes domain-specific tools on demand
- 25 tools across inspectors, systems, metrics, alerts, users, groups, environments, and integrations
- Interactive detection card via MCP Apps (SEP-1865): `liongard_detections_get` renders as a read-only card in MCP Apps hosts (Claude Desktop/web) with severity/status badges and server-resolved system/environment names — neutral by default, brandable via `window.__BRAND__` injection or `MCP_BRAND_*` env vars (`MCP_BRAND_NAME`, `MCP_BRAND_LOGO_URL`, `MCP_BRAND_PRIMARY_COLOR`, `MCP_BRAND_ACCENT_COLOR`, `MCP_BRAND_BG`, `MCP_BRAND_TEXT`), no rebuild needed
- Dual API version support (v1 and v2)
- 128 tests

## Installation

This project depends on `@wyre-technology/node-liongard`, published to the
**GitHub Packages** npm registry, which requires a token even for public packages.
Authenticate once, then install:

```bash
# Authenticate npm to GitHub Packages (token needs the read:packages scope)
export NODE_AUTH_TOKEN=$(gh auth token)   # or a PAT with read:packages

npm install
```

The repo's `.npmrc` already points the `@wyre-technology` scope at GitHub Packages and
reads the token from `NODE_AUTH_TOKEN`, so no further config is needed.

## Configuration

Copy [`.env.example`](.env.example). Stdio and `AUTH_MODE=env` read the Liongard variables. Gateway mode does not.

| Variable | Required | Description |
|----------|----------|-------------|
| `LIONGARD_API_KEY` | For stdio and `AUTH_MODE=env` | Liongard API key |
| `LIONGARD_INSTANCE` | For stdio and `AUTH_MODE=env` | Liongard instance hostname (for example `yourorg.app.liongard.com`) |
| `MCP_TRANSPORT` | No | `stdio` (default) or `http` |
| `AUTH_MODE` | No | `env` (default) or `gateway`. Gateway mode requires `X-Liongard-API-Key` and `X-Liongard-Instance` on each `/mcp` request and never falls back to `LIONGARD_*`. |
| `CONDUIT_S2S_SECRET` | Yes for HTTP | Service-to-service secret. The HTTP server logs an error and exits non-zero when the trimmed secret is empty, a known placeholder, or shorter than 32 characters. Compose will not start without it. Never commit a real value. Generate one with `openssl rand -hex 32`. |
| `MCP_ALLOW_INSECURE_DEV` | No | Set to `1` only for local development to start HTTP without `CONDUIT_S2S_SECRET`. The process logs a warning, does not enforce `X-Gateway-S2S`, and binds `127.0.0.1` only. A non-loopback `MCP_HTTP_HOST` refuses startup. Known placeholders and short non-empty secrets are still refused. |
| `MCP_HTTP_HOST` | No | Bind address when a real `CONDUIT_S2S_SECRET` is set. Unset keeps `0.0.0.0`, which is what the container image sets, so container deploys stay on every interface inside the container. Without a secret the dev bypass binds `127.0.0.1` instead. |
| `MCP_HTTP_PORT` | No | HTTP port. Defaults to `8080`. |

`/health` is a health check (no credentials required) and does not read credentials. The stdio transport does not use `CONDUIT_S2S_SECRET`.

### HTTP authentication

With `MCP_TRANSPORT=http` and `CONDUIT_S2S_SECRET` set, every `/mcp` request must include `X-Gateway-S2S`. The value is `t=<unix seconds>,v1=<hex>`, where `v1` is HMAC-SHA256 of the exact string `t=<unix seconds>` keyed by `CONDUIT_S2S_SECRET` (64 lowercase hex characters). The timestamp must be within 300 seconds of the server clock. A missing or invalid header returns 401. The secret is never written to logs.

```js
import { createHmac } from "node:crypto";

const t = Math.floor(Date.now() / 1000);
const v1 = createHmac("sha256", process.env.CONDUIT_S2S_SECRET)
  .update(`t=${t}`)
  .digest("hex");
const xGatewayS2s = `t=${t},v1=${v1}`;
```

In `AUTH_MODE=gateway`, `/mcp` also requires `X-Liongard-API-Key` and `X-Liongard-Instance`. Those headers are the only credential source for that request. A request missing either header returns 401 and does not read `LIONGARD_API_KEY` or `LIONGARD_INSTANCE` from the environment.

### Docker Compose

The checked-in Compose service is gateway mode. It publishes `127.0.0.1:8080:8080`, requires `CONDUIT_S2S_SECRET`, and does not set `LIONGARD_API_KEY`, `LIONGARD_INSTANCE`, or `env_file`.

```bash
CONDUIT_S2S_SECRET="${CONDUIT_S2S_SECRET:?Set the gateway secret}" docker compose up --build
```

## Usage

```bash
npm start
```

HTTP refuses to start until `CONDUIT_S2S_SECRET` is a real secret:

```bash
MCP_TRANSPORT=http CONDUIT_S2S_SECRET="$CONDUIT_S2S_SECRET" npm start
```

Local HTTP without a secret is development-only. It binds `127.0.0.1` and logs a warning:

```bash
MCP_TRANSPORT=http MCP_ALLOW_INSECURE_DEV=1 npm start
```

### List pagination

Pages start at 1. For example, `{"page": 2}` requests the second 50 systems
from `liongard_systems_list`. Pass `pageSize` to choose a different size.
Supplying only `pageSize` starts at the first page.

All 11 paginated list tools reject an explicit `pageSize` that is not a positive
integer before requesting list data from Liongard. They accept positive integers
above 2000 and request 2000 items instead. Omitting `pageSize` preserves existing
defaults and unpaginated requests.

When the requested `pageSize` is above 2000 and Liongard returns a recognizable
list, the server reports `pageSize: 2000` in `_meta.pagination`. It also reports
2000 in the separate pagination text item by default, or in the combined object
when `includePaginationMetadata` is `true`. The default response's first text
item may still contain Liongard's original pagination fields.

| Tools | Size when only `page` is set | When both arguments are omitted |
| --- | --- | --- |
| `liongard_systems_list`, `liongard_inspections_launchpoints`, `liongard_inspections_inspectors` | 50 | All records, uncapped |
| `liongard_timeline_list` | 50 | Requests the first 50 entries |
| `liongard_environments_list` | 50 | Requests the first 50 records |
| `liongard_agents_list`, `liongard_inventory_devices`, `liongard_inventory_identities`, `liongard_metrics_evaluate`, `liongard_metrics_evaluate_systems` | 50 | First 50 records |
| `liongard_detections_list` | 25 | First 25 records |

The server translates page 1 to page 0 for v1 and sends page 1 to v2.
Timeline may ignore pagination. The server keeps every returned record.

By default, paginated results keep the original JSON in `content[0].text`.
The second text item contains only pagination details, also available in
`_meta.pagination`. For example, a second text item might contain

```json
{"pagination":{"page":2,"pageSize":50,"total":120,"hasMore":true,"nextPage":3}}
```

Set `includePaginationMetadata` to `true` for a single JSON text item.
For example, the last page of a three-record result with a page size of two
could look like this.

```json
{"items":[{"ID":3}],"page":2,"pageSize":2,"total":3,"hasMore":false,"nextPage":null}
```

Use `nextPage` for the next request with the same filters and page size.
Stop when it is `null`. The server uses continuation hints from the response
body, then the total if available. A valid body total takes precedence over
`X-Total-Count`, `X-Total`, `X-Total-Rows`, and the total in a JSON `X-Pagination`
header, checked in that order. The server ignores malformed counts and returns
only the count from these headers. It makes no extra requests.
If the total is unknown, `total` is omitted. Without hints or a total, a full
page implies another page may exist, so the final request can return an empty list.

Uncapped systems, launchpoints and inspectors calls still return just the original
payload by default. With `includePaginationMetadata: true`, they return all rows
on page 1 with `pageSize` and `total` both equal to the row count (including zero),
`hasMore: false` and `nextPage: null`.

## Development

```bash
npm run build       # Build the project
npm run test        # Run tests
npm run lint        # Run linter
npm run typecheck   # Type-check
```

## License

[Apache-2.0](LICENSE)
