# Shoper SDK and MCP

This npm workspace contains two packages for the Polish [Shoper REST API](https://developers.shoper.pl/docs/). Turborepo builds the shared [TypeScript client](packages/sdk) before the [MCP server](packages/mcp). Both support new routes through the same HTTP client.

One tool, `shoper_request`, forwards reads, writes, deletes and bulk operations under `/webapi/rest/`.

**Beta.** All 320 operations in the supplied Shoper REST API 1.0.0 OpenAPI document passed forwarding tests against a simulated store. **Live bulk verification is blocked.** Shoper returned an error message with HTTP 200. See [coverage and benchmarks](COVERAGE.md).

## Setup

Use Node.js 26 or newer. Download the [beta archive](https://github.com/Yis-company/shoper-mcp/releases/download/v0.1.0-beta.1/shoper-mcp-0.1.0-beta.1.tgz) and follow the archive installation instructions below, or build from source.

To build from source, run

```sh
git clone https://github.com/Yis-company/shoper-mcp.git
cd shoper-mcp
npm ci
npm run build
```

To use the standalone GitHub beta archive, install it in a separate directory with `npm install /absolute/path/to/shoper-mcp-0.1.0-beta.1.tgz`. Use the absolute path to `node_modules/.bin/shoper-mcp` as the command and omit `args`.

For the source checkout, add this entry to your MCP client's local configuration. Replace the absolute path and store origin. Supply the bearer token through your client's secret settings or a private local configuration. Never put credentials in prompts or commit them.

```json
{
  "mcpServers": {
    "shoper": {
      "command": "node",
      "args": ["/absolute/path/to/shoper-mcp/dist/index.js"],
      "env": {
        "SHOPER_URL": "https://yourshop.shoparena.pl",
        "SHOPER_TOKEN": "REPLACE_WITH_ACCESS_TOKEN"
      }
    }
  }
}
```

Use a dedicated token with the narrowest scopes you need. Start with read access. Require confirmation in your client for changes, including bulk and method overrides. A connected client can use every permission the token grants. Treat store content as untrusted and consider which customer data your client can send to a model.

The server uses standard input and output. It sends one request per valid call, follows no redirects and never fetches another page or retries a write. If a timeout or transport failure leaves the outcome unknown, check the store before repeating a change.

## Typed SDK

After building, use `createShoper({ store, token })` from `shoper-sdk`. Its `request()` method accepts the same arguments described below and returns an object with status, headers, body and isError. Keep customer data and credentials private. The generic client works without the specification.

For named, typed operations, run `npm run generate -- /path/to/shoper.json` with a trusted Shoper OpenAPI export. The generator writes `.local/routes.ts` and `.local/schema.d.ts`, then type-checks and compiles the routes to `.local/routes.js`. The schema describes types at compile time. No generated code is loaded by the MCP server.

```ts
import { createShoper } from "shoper-sdk";
import { bind } from "shoper-sdk/operations";
import { routes } from "./.local/routes.js";

const http = createShoper({ store: process.env.SHOPER_URL!, token: process.env.SHOPER_TOKEN! });
const api = bind({ http, routes });
const result = await api.getProduct.query({ input: { path: { id: "42" } } });
if (result.status === 200) console.log(result.body.product_id);
```

The optional operations entry uses light-sdk-builder. Reads use `.query()` and writes use `.mutate()`. Bind the same routes to a separate client for each store. Use `http.request()` for raw queries, uploads, bulk or undocumented paths.

The workspace packages are unpublished. After building, run `npm pack --workspaces` and install the SDK archive in your application. For the new MCP server install both local archives together so npm can resolve its SDK dependency. Keep the export and generated files private until redistribution rights are confirmed.

## Tool arguments

Use an uppercase method and a relative path without a leading slash, query or fragment. Supply query values as strings or arrays of strings. Encode Shoper filters as a JSON string.

```json
{
  "method": "GET",
  "path": "products",
  "query": { "page": "1", "limit": "10", "filters": "{\"active\":1}" },
  "headers": { "Accept": "application/json" }
}
```

A bulk request can contain up to 25 operations. Use JSON and relative store paths. Nested bulk, authentication, and per-operation headers are blocked.

```json
{
  "method": "POST",
  "path": "bulk",
  "body": { "json": [
    { "id": "a", "method": "GET", "path": "/orders/42" },
    { "id": "b", "method": "GET", "path": "/products/7" }
  ] }
}
```

Choose one body format for POST, PUT, PATCH or DELETE.

| Format | Example |
| --- | --- |
| JSON | `{"json":{"stock":{"price":9.99}}}` |
| Text or form data | `{"text":"field=value"}` |
| Binary | `{"base64":"AAEC"}` |
| Multipart | `{"multipart":[{"name":"label","value":"photo"},{"name":"file","filename":"a.bin","type":"application/octet-stream","base64":"AAEC"}]}` |

Set `Content-Type` for text and binary. The server supplies JSON and multipart defaults. Other accepted headers include Accept, Accept-Language, Range, conditional request headers, X-HTTP-Method-Override and noncredential X-Shop-* headers. GET, HEAD and OPTIONS work without a body.

The MCP text result contains JSON with `status`, selected headers (including pagination and rate limits), and `body`. Binary responses use `{"base64":"..."}`. HTTP errors set `isError` and retain the response. Inspect each bulk result separately. A plain-text bulk error sets `isError` even with HTTP 200. Malformed JSON responses are withheld because their credential fields cannot be safely redacted. Local failures return an error message. Credential fields are redacted and responses containing configured secrets are withheld.

## Configuration

- `SHOPER_TOKEN` is required. Replace expired tokens externally and restart. Optional `SHOPER_BASIC` supplies `identifier:secret` only for `auth` and `oauth/token`. Successful token response bodies are withheld. These calls do not rotate the configured bearer token.
- `SHOPER_TIMEOUT_MS` defaults to 30000.
- `SHOPER_MAX_BYTES` defaults to 4194304 per encoded request body and decoded response. Allow space for multipart overhead.
- `SHOPER_MAX_MESSAGE_BYTES` defaults to 10485760 for the incoming MCP buffer. Overflow logs a diagnostic and closes the transport. Allow for JSON escaping and base64 expansion in your client's limits too.

Incoming webhook delivery and storefront JavaScript are outside this server's scope. MIT licensed.
