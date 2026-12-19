# Verification report · 2026-12-19

**Release blocked pending official OpenAPI verification.** The [Shoper documentation](https://developers.shoper.pl/docs/) returned a login page or HTTP 403. The current operation count and any missing routes remain unknown.

## Reproduce

Run from the checkout after `npm ci`. Tests use OpenSSL to create a temporary certificate, an MCP client over stdio and a simulated HTTPS store on loopback. No store credentials are needed.

```sh
npm test
npm run coverage -- /path/to/official-shoper-openapi.yaml
npm run bench
```

The coverage command accepts JSON or YAML with bundled path items. It substitutes 42 for path parameters, sends sample requests and compares the method, URL, credentials, body, response status, headers and body. It checks forwarding, not the validity of sample business data. Require zero uncovered operations in the current official document before release. A four-operation YAML fixture passed. An unsupported TRACE operation in JSON produced exit code 1.

## Evidence available today

All eight test entries passed, including repeated parameters, JSON filters, bulk results, multipart and binary transfers, HTTP 429, authentication, redaction, redirects, destination restrictions, byte limits and timeout behavior.

The [official PHP SDK](https://github.com/dreamcommerce/shoper-sdk-php/tree/716e79ebf0b473a7f93fdcaa5e3188a60929367e) supplied 318 generated routes (141 GET, 61 POST, 59 PUT, 57 DELETE). Adding POST calls for bulk, auth and oauth/token gave **321 of 321 passing**. This secondary check cannot detect operations omitted from that SDK.

```sh
git clone https://github.com/dreamcommerce/shoper-sdk-php.git ../shoper-sdk-php
git -C ../shoper-sdk-php checkout 716e79ebf0b473a7f93fdcaa5e3188a60929367e
npm run coverage -- --sdk ../shoper-sdk-php
```

## Local benchmark

Linux, Node 26.13.1, 16 KiB JSON response. Each run used a fresh proxy process, 10 warmup batches and 50 measured batches. Added time is the difference between median client latency through MCP and direct Node HTTPS. Peak memory is the proxy process high-water mark from Linux /proc.

| Concurrent calls | Direct | MCP | Added | Peak memory |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0.47 ms | 1.15 ms | 0.68 ms | 110.3 MiB |
| 10 | 1.93 ms | 3.64 ms | 1.71 ms | 160.2 MiB |

Each forwarded call uses one upstream round trip and reads the response stream once. Buffering grows with concurrent payload size. At 100 concurrent calls, store quotas and memory for payloads and serialized copies may dominate. No live-store latency or 100-call run was measured.
