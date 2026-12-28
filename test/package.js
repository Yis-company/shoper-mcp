import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { store } from "./store.js";

const dir = mkdtempSync(tmpdir() + "/shoper-package-");
function pack(name, files) {
  const [pkg] = Object.values(JSON.parse(execFileSync("npm", ["pack", "-w", name, "--json", "--pack-destination", dir])));
  assert.deepEqual(pkg.files.map(file => file.path).sort(),
    ["LICENSE", "README.md", "package.json", ...files.map(f => "dist/" + f)].sort());
  return dir + "/" + pkg.filename;
}

function install(cwd, ...archives) {
  mkdirSync(cwd);
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", ...archives], { cwd });
}

try {
  const sdk = pack("shoper-sdk", ["index.js", "index.d.ts", "operations.js", "operations.d.ts"]);
  const mcp = pack("shoper-mcp", ["index.js"]);
  const cwd = dir + "/consumer";
  install(cwd, sdk);
  writeFileSync(cwd + "/consumer.mts", `
    import { createShoper } from "shoper-sdk";
    import { bind, query } from "shoper-sdk/operations";
    type Get = { parameters: { path: { id: string } }, responses: {
      200: { content: { "application/json": { id: number } } }
    }};
    const http = createShoper({ store: "https://example.test", token: "fixture" });
    const api = bind({ http, routes: { get: query<Get>("GET", "items/{id}") } });
    async function check() {
      const result = await api.get.query({ input: { path: { id: "1" } } });
      const id: number = result.body.id;
      // @ts-expect-error a path parameter is required
      await api.get.query({ input: {} });
    }
  `);
  execFileSync("tsc", ["--strict", "--target", "es2024", "--module", "nodenext", "consumer.mts"], { cwd, stdio: "inherit" });
  execFileSync(process.execPath, ["consumer.mjs"], { cwd });
  // Supply the unpublished SDK dependency from its archive.
  install(dir + "/app", sdk, mcp);
  const s = await store({}, dir + "/app/node_modules/.bin/shoper-mcp");
  try {
    assert.deepEqual((await s.client.listTools()).tools.map(t => t.name), ["shoper_request"]);
    const reply = await s.call({ method: "GET", path: "products" });
    assert.equal(JSON.parse(reply.content[0].text).status, 200);
    assert.equal(s.calls.length, 1);
    console.log("Installed SDK and MCP passed");
  } finally {
    await s.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
