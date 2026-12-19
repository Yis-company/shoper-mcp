import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { once } from "node:events";

export async function store(env = {}, executable) {
  const dir = mkdtempSync(tmpdir() + "/shoper-");
  const cert = dir + "/cert.pem", key = dir + "/key.pem";
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
    "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", key, "-out", cert], { stdio: "ignore" });
  const calls = [];
  const ca = readFileSync(cert);
  const server = createServer({ cert: ca, key: readFileSync(key) }, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks) });
    const { status, headers, body, delay } = fixture.reply;
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    res.writeHead(status, headers);
    res.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "https://127.0.0.1:" + server.address().port;
  const client = new Client({ name: "test", version: "1" });
  const transport = new StdioClientTransport({
    command: executable ?? process.execPath, args: executable ? [] : ["dist/index.js"], stderr: "pipe",
    env: { NODE_EXTRA_CA_CERTS: cert, SHOPER_URL: url, SHOPER_TOKEN: "private-token",
      SHOPER_BASIC: "admin:private-password", ...env },
  });
  const fixture = {
    client, calls, ca, url, logs: "", reply: { status: 200, headers: { "content-type": "application/json" }, body: '{"ok":true}' },
    call: args => client.callTool({ name: "shoper_request", arguments: args }, undefined, { timeout: 10000 }),
    get pid() { return transport.pid; },
    async close() {
      await client.close();
      server.close();
      unlinkSync(key);
      unlinkSync(cert);
      rmdirSync(dir);
    },
  };
  transport.stderr.on("data", data => fixture.logs += data);
  await client.connect(transport);
  return fixture;
}
