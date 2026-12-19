import { z } from "zod";

export function limit(key: string, fallback: number) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isInteger(value) || value <= 0 || value > 2 ** 31 - 1) throw Error(`Invalid ${key}`);
  return value;
}

const maxBytes = limit("SHOPER_MAX_BYTES", 4 * 1024 * 1024);
const timeout = limit("SHOPER_TIMEOUT_MS", 30000);
const { SHOPER_URL: store, SHOPER_TOKEN: token, SHOPER_BASIC: basic } = process.env;
if (!store || !/^https:\/\/[^/@?#\\\s]+\/?$/.test(store) || !token || !/^[\w.~+/=-]+$/.test(token)) {
  throw Error("Set SHOPER_URL to an HTTPS origin and SHOPER_TOKEN to a bearer token");
}
const base = new URL("/webapi/rest/", store);
const encoded = basic && Buffer.from(basic).toString("base64");
const secrets = [token, basic, encoded, basic?.split(":").slice(1).join(":")].filter(Boolean) as string[];

const file = z.strictObject({
  name: z.string(), filename: z.string(), base64: z.base64(), type: z.string().optional(),
});
export const input = z.strictObject({
  method: z.enum(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().describe("Relative to /webapi/rest/, without query or fragment"),
  query: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.union([
    z.strictObject({ json: z.unknown() }),
    z.strictObject({ base64: z.base64() }),
    z.strictObject({ text: z.string() }),
    z.strictObject({ multipart: z.array(z.union([file, z.strictObject({ name: z.string(), value: z.string() })])) }),
  ]).optional(),
});

class Rejected extends Error {}

function route(path: string) {
  const parts = path.split("/").map(part => decodeURIComponent(part));
  if (path.includes("//") || !parts[0] || parts[0].includes(":") || parts.some(p => p === "." || p === ".." || /[%/\\?#\x00-\x1f\x7f]/.test(p))) {
    throw new Rejected("Invalid relative path");
  }
  return parts.map(encodeURIComponent).join("/");
}

async function buffer(stream: ReadableStream<Uint8Array>, message: string) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw new Rejected(message);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function payload(body: z.infer<typeof input>["body"], headers: Headers) {
  if (!body) return;
  if ("multipart" in body) {
    const form = new FormData();
    for (const part of body.multipart) {
      if ("value" in part) form.append(part.name, part.value);
      else form.append(part.name, new Blob([Buffer.from(part.base64, "base64")], {
        type: part.type ?? "application/octet-stream",
      }), part.filename);
    }
    const request = new Request(base, { method: "POST", body: form });
    headers.set("content-type", request.headers.get("content-type")!);
    return buffer(request.body!, "Request too large");
  }
  if ("base64" in body) return Buffer.from(body.base64, "base64");
  if ("text" in body) return Buffer.from(body.text);
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return Buffer.from(JSON.stringify(body.json));
}

async function read(response: Response, auth: boolean) {
  if (!response.body) return null;
  const bytes = await buffer(response.body, "Response too large. Outcome unknown.");
  if (secrets.some(s => bytes.includes(s))) throw new Rejected("Credential withheld");
  const type = response.headers.get("content-type") ?? "";
  if (auth && response.ok) return "[redacted]";
  if (/json/i.test(type)) {
    try { return JSON.parse(bytes.toString()); } catch {
      throw new Rejected("Malformed JSON response. Outcome unknown.");
    }
  }
  if (auth) return "[redacted]";
  if (/^(text\/)|json|xml/i.test(type)) return bytes.toString();
  return { base64: bytes.toString("base64") };
}

const credential = /^(access[_-]?token|refresh[_-]?token|token|authorization|client_secret|api[_-]?key|password)$/i;

export async function proxy(args: z.infer<typeof input>) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const path = route(args.path);
    const bulk = /^bulk\/?$/i.test(path);
    if (bulk && args.body) {
      const ops = "json" in args.body && args.body.json;
      if (!Array.isArray(ops) || !ops.length || ops.length > 25) throw new Rejected("Expected up to 25 JSON operations");
      for (const op of ops) {
        if (typeof op?.path !== "string") throw new Rejected("Missing bulk path");
        const nested = route(op.path.replace(/^\//, ""));
        if (/^(auth|oauth\/token|bulk)\/?$/i.test(nested) || op.headers || Object.keys(op.params ?? {}).some(key => credential.test(key))) {
          throw new Rejected("Unsupported nested operation");
        }
      }
    }
    const url = new URL(base.href + path);
    const headers = new Headers();
    for (const [key, value] of Object.entries(args.headers ?? {})) {
      if (!/^(accept|accept-language|content-type|if-(none-match|match|modified-since|unmodified-since)|range|x-shop-[\w-]+|x-http-method-override)$/i.test(key)
          || /auth|token|key|host|cookie/i.test(key)) throw new Rejected("Unsupported header");
      headers.set(key, value);
    }
    for (const [key, values] of Object.entries(args.query ?? {})) {
      if (credential.test(key)) throw new Rejected("Credential override");
      for (const value of [values].flat()) url.searchParams.append(key, value);
    }
    const auth = /^(auth|oauth\/token)\/?$/i.test(path);
    if (auth && !encoded) throw new Rejected("Token endpoints require SHOPER_BASIC");
    headers.set("authorization", auth ? `Basic ${encoded}` : `Bearer ${token}`);
    const body = await payload(args.body, headers);
    if (body && body.length > maxBytes) throw new Rejected("Request too large");
    const response = await fetch(url, { method: args.method, headers, body, signal, redirect: "manual" });
    if (response.status >= 300 && response.status < 400 && response.status !== 304) {
      await response.body?.cancel();
      throw new Rejected("Redirect blocked");
    }
    const result = {
      status: response.status,
      headers: Object.fromEntries([...response.headers].filter(([key]) =>
        /^(content-(type|disposition|range)|etag|last-modified|retry-after|x-shop-.*|x-rate-?limit.*|ratelimit.*)$/.test(key)
        && !/auth|token|cookie|secret|api-key/.test(key))),
      body: await read(response, auth),
    };
    const text = JSON.stringify(result, (key, value) =>
      credential.test(key) ? "[redacted]" : value);
    if (secrets.some(s => text.includes(s))) throw new Rejected("Credential withheld");
    const invalidBatch = bulk && (!result.body || typeof result.body !== "object");
    return { isError: response.status >= 400 || invalidBatch, content: [{ type: "text" as const, text }] };
  } catch (error) {
    const text = signal.aborted ? "Timed out. Outcome unknown." :
      error instanceof Rejected ? error.message : "Request failed. Outcome unknown.";
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
}
