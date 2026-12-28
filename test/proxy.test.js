import test from "node:test";
import assert from "node:assert/strict";
import { store } from "./store.js";

const result = reply => JSON.parse(reply.content[0].text);
test("Shoper through MCP", async t => {
  const s = await store({ SHOPER_MAX_BYTES: "1024" });
  t.after(() => s.close());
  const get = { path: "orders/42", method: "GET" };
  assert.deepEqual((await s.client.listTools()).tools.map(t => t.name), ["shoper_request"]);

  await t.test("one page, repeated parameters, filters, API headers", async () => {
    const response = await s.call({ ...get, query: { page: "2", tag: ["a", "b"], filters: '{"name":"Łódź"}' },
      headers: { "X-Shop-Lang": "pl" } });
    assert.deepEqual(result(response).body, { ok: true });
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].url, "/webapi/rest/orders/42?page=2&tag=a&tag=b&filters=%7B%22name%22%3A%22%C5%81%C3%B3d%C5%BA%22%7D");
    assert.equal(s.calls[0].headers["x-shop-lang"], "pl");
    assert.equal(s.calls[0].headers.authorization, "Bearer private-token");
  });

  await t.test("no caller-controlled destination or credentials", async () => {
    const before = s.calls.length;
    for (const path of ["https://evil.test", "//evil.test", "../auth", "a/%2e%2e/b", "%252e%252e", "a%2fb", "a\\b", "a?b", "a#b"]) {
      assert.equal((await s.call({ ...get, path })).isError, true, path);
    }
    for (const key of ["Host", "AUTHORIZATION", "Cookie", "X-Forwarded-Host", "X-Shop-Token", "Content-Length"]) {
      assert.equal((await s.call({ ...get, headers: { [key]: "evil" } })).isError, true);
    }
    assert.equal((await s.call({ ...get, query: { access_token: "evil" } })).isError, true);
    for (const path of ["/../products", "//evil.test", "https://evil.test", "/bulk"]) {
      assert.ok((await s.call({ method: "POST", path: "bulk", body: { json: [{ method: "GET", path }] } })).isError);
    }
    assert.equal(s.calls.length, before);
    s.reply = { status: 307, headers: { location: "/elsewhere" } };
    assert.match((await s.call(get)).content[0].text, /Redirect blocked/);
    assert.equal(s.calls.length, before + 1);
  });

  await t.test("mixed bulk outcomes", async () => {
    const json = [{ id: "a", method: "GET", path: "/orders/42" }, { id: "b", method: "DELETE", path: "/products/2" }];
    const body = { a: { status: 200 }, b: { status: 403 } };
    s.reply = { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    assert.deepEqual(result(await s.call({ method: "POST", path: "bulk", body: { json } })).body, body);
    assert.deepEqual(JSON.parse(s.calls.at(-1).body), json);
  });

  await t.test("binary round trip and multipart file", async () => {
    const bytes = Buffer.from([255, 0, 3]);
    const base64 = bytes.toString("base64");
    s.reply = { status: 201, headers: { "content-type": "application/octet-stream" }, body: bytes };
    const upload = { method: "PUT", path: "new-route/2" };
    assert.deepEqual(result(await s.call({ ...upload, body: { base64 } })).body, { base64 });
    assert.deepEqual(s.calls.at(-1).body, bytes);
    await s.call({ ...upload, body: { multipart: [{ name: "label", value: "Ł" }, { name: "file", filename: "a.bin", base64 }] } });
    const { body, headers } = s.calls.at(-1);
    const form = await new Response(body, { headers }).formData();
    assert.equal(form.get("label"), "Ł");
    assert.deepEqual(Buffer.from(await form.get("file").arrayBuffer()), bytes);
  });

  await t.test("rate limits and errors are preserved without retries", async () => {
    const before = s.calls.length;
    s.reply = { status: 429, headers: { "retry-after": "5", "x-shop-result-pages": "9", "set-cookie": "secret", "content-type": "text/plain" }, body: "slow down" };
    const reply = await s.call({ ...get, method: "DELETE" });
    assert.ok(reply.isError);
    assert.deepEqual(result(reply), { status: 429, headers: { "retry-after": "5", "x-shop-result-pages": "9", "content-type": "text/plain" }, body: "slow down" });
    assert.equal(s.calls.length, before + 1);
  });

  await t.test("credentials stay private on success and failure", async () => {
    s.reply = { status: 200, headers: { "content-type": "application/json" }, body: '{"access_token":"issued","refresh_token":"refresh-secret"}' };
    const reply = await s.call({ method: "POST", path: "auth" });
    assert.equal(s.calls.at(-1).headers.authorization, "Basic " + Buffer.from("admin:private-password").toString("base64"));
    assert.equal(result(reply).body, "[redacted]");
    s.reply.body = '{"nested":{"access_token":"issued","password":"refresh-secret"}}';
    assert.doesNotMatch(JSON.stringify(await s.call(get)), /issued|refresh-secret/);
    for (const type of ["text/plain", "application/octet-stream", "application/json"]) {
      s.reply = { status: 401, headers: { "content-type": type }, body: "private-token" };
      assert.match((await s.call(get)).content[0].text, /withheld/);
    }
    s.reply.body = '{"echo":"private\\u002dtoken"}';
    assert.match((await s.call(get)).content[0].text, /withheld/);
    s.reply.body = '{}';
    s.reply.headers.etag = "private-token";
    assert.match((await s.call(get)).content[0].text, /withheld/);
    assert.doesNotMatch(s.logs, /private-token|private-password|issued|refresh-secret/);
  });

  await t.test("size bounds", async () => {
    const before = s.calls.length;
    const write = { ...get, method: "POST" };
    const text = "a".repeat(1025);
    assert.match((await s.call({ ...write, body: { text } })).content[0].text, /Request too large/);
    assert.equal(s.calls.length, before);
    s.reply = { status: 200, body: text };
    assert.match((await s.call(get)).content[0].text, /Response too large/);
    assert.equal(s.calls.length, before + 1);
  });
});

test("a timed-out write is reported as unknown and sent once", async t => {
  const s = await store({ SHOPER_TIMEOUT_MS: "2000" });
  t.after(() => s.close());
  s.reply = { status: 200, delay: 2500 };
  const reply = await s.call({ method: "POST", path: "orders/42" });
  assert.match(reply.content[0].text, /Timed out\. Outcome unknown/);
  assert.equal(s.calls.length, 1);
});

test("access failures, malformed responses and bulk errors", async t => {
  const s = await store();
  t.after(() => s.close());
  const get = { method: "GET", path: "products" };
  for (const [status, error] of [[401, "expired"], [403, "denied"]]) {
    const before = s.calls.length;
    s.reply = { status, headers: { "content-type": "application/json" }, body: JSON.stringify({ error }) };
    const reply = await s.call(get);
    assert.ok(reply.isError);
    assert.equal(result(reply).status, status);
    assert.deepEqual(result(reply).body, { error });
    assert.equal(s.calls.length, before + 1);
  }
  s.reply = { status: 200, headers: { "content-type": "application/json" }, body: '{"access_token":"sensitive"' };
  const broken = await s.call(get);
  assert.ok(broken.isError);
  assert.doesNotMatch(JSON.stringify(broken), /sensitive/);

  const op = { id: "1", method: "GET", path: "/products/42" };
  const bulk = json => s.call({ method: "POST", path: "bulk", body: { json } });
  const before = s.calls.length;
  for (const batch of [[], Array(26).fill(op), [{ ...op, params: { access_token: "override" } }],
    [{ ...op, headers: { Authorization: "override" } }], [{ ...op, path: "/%61uth" }]]) {
    assert.ok((await bulk(batch)).isError);
  }
  assert.equal(s.calls.length, before);
  s.reply = { status: 200, headers: { "content-type": "text/html" }, body: "Core BugTracker Error" };
  const reply = await bulk([op]);
  assert.ok(reply.isError);
  assert.equal(result(reply).body, s.reply.body);
  assert.equal(result(reply).status, 200);
});

test("oversized MCP input closes the transport before forwarding", async t => {
  const s = await store({ SHOPER_MAX_MESSAGE_BYTES: "4096" });
  t.after(() => s.close());
  await assert.rejects(s.call({ method: "POST", path: "products", body: { text: "a".repeat(5000) } }), /closed/i);
  assert.equal(s.calls.length, 0);
  assert.match(s.logs, /oversized/);
});
