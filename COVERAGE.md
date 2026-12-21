# Verification report · 2026-12-19

**320 of 320 operations passed, zero uncovered.** The supplied Shoper REST API 1.0.0 document (OpenAPI 3.1.0) lists 145 paths with 142 GET, 62 POST, 59 PUT and 57 DELETE operations. Each operation ran once through the typed SDK and once through MCP. All 640 calls reached the simulated store exactly once each. The check covers this snapshot. We could not independently confirm whether Shoper has published a newer version.

The document includes two operations missing from the SDK sample, `GET order-returns/preview` and `POST order-returns`. The SDK check separately covers `POST auth`, `POST oauth/token` and `POST bulk`, which are absent from the document's paths. The two checks therefore cover 323 distinct method and path pairs.

## Earlier live checks

When a filter appears ineffective, compare the sent value and JSON type with the operation schema. Report forwarding and filtering separately. Mark live filtering unverified until a documented input distinguishes matching from nonmatching records.

These checks predate the workspace conversion. All migration tests used simulated stores.

Product lists, product details, categories and pagination matched direct requests. Product ID filtering worked. The earlier numeric bestseller filter was ignored. The supplied specification requires JSON boolean true. The typed SDK sends that form, verified in simulation only. An unassigned temporary order tag was created, read, renamed, read again and deleted. The final GET returned 404.

Claude Code 2.1.332 and Codex CLI 0.172.0 each called the installed executable once with a GET limited to one product and filtered to ID zero. Both returned HTTP 200 and an empty list. A test guard restricted outbound requests to that read after authentication.

**Live bulk remains blocked.** A batch of two GETs returned HTTP 200 and a text error beginning `Core BugTracker Error` instead of per-operation results. A direct request reproduced the error. Using two product paths as in the PHP SDK example also failed. Mixed results passed only in simulation. Check individual outcomes before repeating any batch that could change data.

## Reproduce

Run from the checkout after `npm ci`. Supply your own JSON or YAML export from [Shoper](https://developers.shoper.pl/docs/). Tests use OpenSSL to create a temporary certificate, an MCP client over stdio and a simulated HTTPS store on loopback. No store credentials are needed.

```sh
npm test
npm run test:package
npm run coverage -- /path/to/official-shoper-openapi.yaml
npm run bench
```

The coverage command generates and compiles local procedures from JSON or YAML with bundled path items and unique operation IDs. It resolves Shoper’s 55 filename references to matching embedded schemas. It substitutes 42 for path parameters, sends sample requests and compares the method, URL, credentials, body, response status, headers and body. It checks forwarding, not the validity of sample business data. Require zero uncovered operations in the current official document before release.

## Additional checks

All 11 test entries passed, including isolation between two stores, repeated parameters, JSON filters, bulk results, multipart and binary transfers, HTTP 401, 403 and 429, malformed responses, oversized input, authentication, redaction, redirects, destination restrictions, byte limits and timeout behavior.

The [official PHP SDK](https://github.com/dreamcommerce/shoper-sdk-php/tree/716e79ebf0b473a7f93fdcaa5e3188a60929367e) supplied 318 generated routes (141 GET, 61 POST, 59 PUT, 57 DELETE). Adding POST calls for bulk, auth and oauth/token gave **321 of 321 passing**. This secondary check cannot detect operations omitted from that SDK.

```sh
git clone https://github.com/dreamcommerce/shoper-sdk-php.git ../shoper-sdk-php
git -C ../shoper-sdk-php checkout 716e79ebf0b473a7f93fdcaa5e3188a60929367e
npm run coverage -- --sdk ../shoper-sdk-php
```

## Local benchmark

Linux, Node 26.13.1. Each row used a fresh proxy process. The 16 KiB test measured 50 batches after 10 warmups. The 4 MiB test measured 10 after two warmups. Added latency is the difference between medians. Peak memory is the proxy process high-water mark from Linux /proc.

The paired run rebuilt the original beta at commit 0079c4b and measured it immediately before the workspace version, using the same dependency installation and test harness. The columns compare added median latency and peak proxy memory.

| JSON size | Concurrent calls | Beta added | Workspace added | Beta peak | Workspace peak |
| --- | ---: | ---: | ---: | ---: | ---: |
| 16 KiB | 1 | 3.02 ms | 0.87 ms | 111.3 MiB | 111.1 MiB |
| 16 KiB | 10 | 8.70 ms | 1.38 ms | 155.5 MiB | 160.1 MiB |
| 4 MiB | 1 | 81.46 ms | 62.85 ms | 205.4 MiB | 205.6 MiB |
| 4 MiB | 10 | 432.35 ms | 387.29 ms | 444.3 MiB | 430.1 MiB |

The earlier beta benchmark added 0.96 and 2.10 ms for small responses and 72.38 and 383.34 ms for large ones. Host load varied between runs. This comparison does not establish a speedup.

Each forwarded call uses one upstream round trip and reads the response stream once. Serialized copies can use several times the raw payload size. Prefer smaller pages and limit simultaneous large reads. At 100 concurrent calls, store quotas and memory may dominate. No live load tests or 100-call run was performed.
