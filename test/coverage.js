import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { generate, loadSpec } from "../scripts/generate.js";
import { createShoper } from "shoper-sdk";
import { bind } from "shoper-sdk/operations";
import { setDefaultCACertificates } from "node:tls";
import { store } from "./store.js";

async function operations(file) {
  if (file === "--sdk") {
    const dir = process.argv[3] + "/src/Rest";
    const list = ["POST auth", "POST oauth/token", "POST bulk"];
    for (const name of readdirSync(dir, { recursive: true })) {
      if (!name.endsWith(".php")) continue;
      const source = readFileSync(dir + "/" + name, "utf8");
      for (const [, path, method] of source.matchAll(/path: "webapi\/rest\/([^"]+)",\s+method: HttpMethod::(\w+)/g)) {
        list.push(method + " " + path);
      }
    }
    assert.ok(list.length > 3, "No generated methods found");
    console.log("SDK sample only. OpenAPI release check still required.");
    return { list };
  }
  const spec = loadSpec(file);
  assert.ok(spec.openapi && spec.paths, "Expected OpenAPI paths");
  const list = [];
  const ids = new Map();
  for (const [path, item] of Object.entries(spec.paths)) {
    assert.ok(path.startsWith("/") && !item.$ref, "Bundle path references first");
    for (const method of Object.keys(item)) {
      if (/^(parameters|summary|description|servers|x-.*)$/.test(method)) continue;
      const key = method.toUpperCase() + " " + path.replace(/^\/(webapi\/rest\/)?/, "");
      list.push(key);
      ids.set(key, item[method].operationId);
    }
  }
  assert.ok(list.length, "Empty operation list");
  await generate(spec);
  const { routes } = await import("../.local/routes.js");
  return { list, ids, routes };
}

const { list, ids, routes } = await operations(process.argv[2]);
const s = await store();
let passed = 0;
try {
  setDefaultCACertificates([s.ca.toString()]);
  const http = createShoper({ store: s.url, token: "private-token", basic: "admin:private-password"});
  const sdk = routes && bind({ http, routes });
  for (const operation of list) {
    const [method, template] = operation.split(" ");
    const path = template.replace(/\{[^}]+\}/g, "42");
    const json = path === "bulk" ? [{ id: "1", method: "GET", path: "/orders" }] : { sample: 1 };
    const body = ["POST", "PUT", "PATCH"].includes(method) ? { json } : undefined;
    const before = s.calls.length;
    try {
      const reply = await s.call({ method, path, body });
      assert.equal(s.calls.length, before + 1);
      const req = s.calls.at(-1);
      assert.equal(req.method, method);
      assert.equal(req.url, "/webapi/rest/" + path);
      assert.equal(req.body.toString(), body ? JSON.stringify(json) : "");
      assert.equal(req.headers.authorization, /^(auth|oauth\/token)$/.test(path)
        ? "Basic " + Buffer.from("admin:private-password").toString("base64") : "Bearer private-token");
      assert.deepEqual(JSON.parse(reply.content[0].text), {
        status: 200, headers: s.reply.headers, body: method === "HEAD" ? null : /^(auth|oauth\/token)$/.test(path) ? "[redacted]" : { ok: true },
      });
      const params = Object.fromEntries([...template.matchAll(/\{([^}]+)\}/g)].map(m => [m[1], "42"]));
      const input = { path: params, body: body?.json };
      const route = sdk?.[ids?.get(operation)];
      const result = sdk
        ? await (method === "GET" ? route.query({ input }) : route.mutate({ input }))
        : await http.request({ method, path, body });
      assert.equal(s.calls.length, before + 2);
      const direct = s.calls.at(-1);
      assert.equal(direct.url, req.url);
      assert.equal(direct.method, req.method);
      assert.ok(direct.headers.authorization === req.headers.authorization);
      assert.deepEqual(direct.body, req.body);
      assert.deepEqual(result, { ...JSON.parse(reply.content[0].text), isError: reply.isError });
      passed++;
    } catch (error) {
      console.error(operation, error.message);
    }
  }
} finally {
  await s.close();
}
console.log(`${passed}/${list.length} operations passed through both clients, ${list.length - passed} uncovered`);
if (passed !== list.length) process.exitCode = 1;
