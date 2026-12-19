import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { store } from "./store.js";

const dir = mkdtempSync(tmpdir() + "/shoper-package-");
try {
  const [pack] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", dir]));
  assert.deepEqual(pack.files.map(file => file.path).sort(),
    ["COVERAGE.md", "LICENSE", "README.md", "dist/index.js", "dist/proxy.js", "package.json"]);
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "./" + pack.filename], { cwd: dir });
  const s = await store({}, dir + "/node_modules/.bin/shoper-mcp");
  try {
    assert.deepEqual((await s.client.listTools()).tools.map(t => t.name), ["shoper_request"]);
    const reply = await s.call({ method: "GET", path: "products" });
    assert.equal(JSON.parse(reply.content[0].text).status, 200);
    assert.equal(s.calls.length, 1);
    console.log("Installed executable passed");
  } finally {
    await s.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
