import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";
import { store } from "./store.js";

function operations(file) {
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
    return list;
  }
  assert.ok(file, "Supply the official Shoper OpenAPI JSON or YAML file");
  const source = readFileSync(file, "utf8");
  const spec = source.trimStart().startsWith("{") ? JSON.parse(source) : parse(source);
  assert.ok(spec.openapi && spec.paths, "Expected OpenAPI paths");
  const list = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    assert.ok(path.startsWith("/") && !item.$ref, "Bundle path references first");
    for (const method of Object.keys(item)) {
      if (/^(parameters|summary|description|servers|x-.*)$/.test(method)) continue;
      list.push(method.toUpperCase() + " " + path.replace(/^\/(webapi\/rest\/)?/, ""));
    }
  }
  assert.ok(list.length, "Empty operation list");
  return list;
}

const list = operations(process.argv[2]);
const s = await store();
let passed = 0;
try {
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
      passed++;
    } catch (error) {
      console.error(operation, error.message);
    }
  }
} finally {
  await s.close();
}
console.log(`${passed}/${list.length} operations passed, ${list.length - passed} uncovered`);
if (passed !== list.length) process.exitCode = 1;
