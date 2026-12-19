# shoper-sdk

A Node.js 24+ client for the Shoper REST API. Each client owns its credentials. The SDK makes one request per call without following redirects, retrying writes or fetching additional pages.

```ts
import { createShoper } from "shoper-sdk";

const shop = createShoper({ store: "https://yourshop.shoparena.pl", token: process.env.SHOPER_TOKEN! });
const page = await shop.request({ method: "GET", path: "products", query: { limit: "1" } });
console.log(page.status);
```

Check `isError` and `status` for HTTP failures. Transport and size failures throw. Check the store before repeating a change with an uncertain outcome. Treat API responses as private data. Never expose a store token in browser code.

[Generate typed procedures from your OpenAPI export](https://github.com/Yis-company/shoper-mcp#typed-sdk). These types describe the supplied contract and do not validate response bodies at runtime. The optional `shoper-sdk/operations` entry uses light-sdk-builder.
