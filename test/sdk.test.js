import test from "node:test";
import assert from "node:assert/strict";
import { setDefaultCACertificates } from "node:tls";
import { createShoper } from "shoper-sdk";
import { bind, query, mutation } from "shoper-sdk/operations";
import { store } from "./store.js";

test("SDK procedures keep credentials and requests isolated", async t => {
  const a = await store();
  t.after(() => a.close());
  const b = await store();
  t.after(() => b.close());
  setDefaultCACertificates([a.ca.toString(), b.ca.toString()]);
  const routes = {
    products: query("GET", "products"),
    update: mutation("PUT", "products/{id}"),
  };
  const http = createShoper({ store: a.url, token: "first-token" });
  const first = bind({ http, routes });
  const second = bind({ http: createShoper({ store: b.url, token: "second-token" }), routes });
  b.reply.status = 403;
  const [list, denied] = await Promise.all([
    first.products.query({ input: { query: { limit: 1, "filters[bestseller]": true } } }),
    second.update.mutate({ input: { path: { id: "42" }, body: { active: false } } }),
  ]);
  assert.equal(list.status, 200);
  assert.equal(denied.status, 403);
  assert.ok(denied.isError);
  assert.equal(a.calls[0].headers.authorization, "Bearer first-token");
  assert.equal(a.calls[0].url, "/webapi/rest/products?limit=1&filters=%7B%22bestseller%22%3Atrue%7D");
  assert.equal(b.calls[0].headers.authorization, "Bearer second-token");
  assert.equal(b.calls[0].url, "/webapi/rest/products/42");
  assert.deepEqual(JSON.parse(b.calls[0].body), { active: false });
  await assert.rejects(second.update.mutate({ input: { path: { id: "../auth" } } }));
  assert.equal(b.calls.length, 1);

  const ops = [{ id: "a", method: "GET", path: "/products/42" }];
  a.reply.body = '{"a":{"status":404}}';
  const bulk = await http.request({ method: "POST", path: "bulk", body: { json: ops } });
  assert.equal(bulk.body.a.status, 404);
  assert.deepEqual(JSON.parse(a.calls[1].body), ops);
  await http.request({ method: "POST", path: "files", body: {
    multipart: [{ name: "file", filename: "bytes.bin", base64: "AP8=" }],
  } });
  const { body, headers } = a.calls[2];
  const form = await new Response(body, { headers }).formData();
  assert.deepEqual(Buffer.from(await form.get("file").arrayBuffer()), Buffer.from([0, 255]));
  assert.equal(a.calls.length, 3);
});
