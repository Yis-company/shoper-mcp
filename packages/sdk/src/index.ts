import { z } from "zod";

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

export class ShoperError extends Error {}

function route(path: string) {
  const parts = path.split("/").map(part => decodeURIComponent(part));
  if (path.includes("//") || !parts[0] || parts[0].includes(":") || parts.some(p => p === "." || p === ".." || /[%/\\?#\x00-\x1f\x7f]/.test(p))) {
    throw new ShoperError("Invalid relative path");
  }
  return parts.map(encodeURIComponent).join("/");
}

export interface ShoperOptions {
  store: string;
  token: string;
  basic?: string;
  maxBytes?: number;
  timeout?: number;
}

export type ShoperRequest = z.infer<typeof input>;
export interface ShoperResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  isError: boolean;
}

export const credential = /^(access[_-]?token|refresh[_-]?token|token|authorization|client_secret|api[_-]?key|password)$/i;

export function createShoper({ store, token, basic, maxBytes = 4 * 1024 * 1024, timeout = 30000 }: ShoperOptions) {
  for (const limit of [maxBytes, timeout]) {
    if (!Number.isInteger(limit) || limit <= 0 || limit > 2 ** 31 - 1) throw Error("Invalid request limit");
  }
  if (!store || !/^https:\/\/[^/@?#\\\s]+\/?$/.test(store) || !token || !/^[\w.~+/=-]+$/.test(token)) {
    throw Error("Set SHOPER_URL to an HTTPS origin and SHOPER_TOKEN to a bearer token");
  }
  const base = new URL("/webapi/rest/", store);
  const encoded = basic && Buffer.from(basic).toString("base64");
  const secrets = [token, basic, encoded, basic?.split(":").slice(1).join(":")].filter(Boolean) as string[];

  function checkSecrets(value: string | Buffer) {
    if (secrets.some(secret => value.includes(secret))) throw new ShoperError("Credential withheld");
  }

  async function buffer(stream: ReadableStream<Uint8Array>, message: string) {
    let size = 0;
    const chunks = [];
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maxBytes) throw new ShoperError(message);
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
    checkSecrets(bytes);
    const type = response.headers.get("content-type") ?? "";
    if (auth && response.ok) return "[redacted]";
    if (/json/i.test(type)) {
      let data;
      try { data = JSON.parse(bytes.toString()); } catch {
        throw new ShoperError("Malformed JSON response. Outcome unknown.");
      }
      // Escaped JSON can hide a credential from the raw byte check.
      if (bytes.includes("\\")) checkSecrets(JSON.stringify(data));
      return data;
    }
    if (auth) return "[redacted]";
    if (/^(text\/)|json|xml/i.test(type)) return bytes.toString();
    const base64 = bytes.toString("base64");
    checkSecrets(base64);
    return { base64 };
  }

  async function request(args: ShoperRequest): Promise<ShoperResponse> {
    args = input.parse(args);
    const signal = AbortSignal.timeout(timeout);
    try {
      const path = route(args.path);
      const bulk = /^bulk\/?$/i.test(path);
      if (bulk && args.body) {
        const ops = "json" in args.body && args.body.json;
        if (!Array.isArray(ops) || !ops.length || ops.length > 25) throw new ShoperError("Expected up to 25 JSON operations");
        for (const op of ops) {
          if (typeof op?.path !== "string") throw new ShoperError("Missing bulk path");
          const nested = route(op.path.replace(/^\//, ""));
          if (/^(auth|oauth\/token|bulk)\/?$/i.test(nested) || op.headers || Object.keys(op.params ?? {}).some(key => credential.test(key))) {
            throw new ShoperError("Unsupported nested operation");
          }
        }
      }
      const url = new URL(base.href + path);
      const headers = new Headers();
      for (const [key, value] of Object.entries(args.headers ?? {})) {
        if (!/^(accept|accept-language|content-type|if-(none-match|match|modified-since|unmodified-since)|range|x-shop-[\w-]+|x-http-method-override)$/i.test(key)
            || /auth|token|key|host|cookie/i.test(key)) throw new ShoperError("Unsupported header");
        headers.set(key, value);
      }
      for (const [key, values] of Object.entries(args.query ?? {})) {
        if (credential.test(key)) throw new ShoperError("Credential override");
        for (const value of [values].flat()) url.searchParams.append(key, value);
      }
      const auth = /^(auth|oauth\/token)\/?$/i.test(path);
      if (auth && !encoded) throw new ShoperError("Token endpoints require SHOPER_BASIC");
      headers.set("authorization", auth ? `Basic ${encoded}` : `Bearer ${token}`);
      const body = await payload(args.body, headers);
      if (body && body.length > maxBytes) throw new ShoperError("Request too large");
      const response = await fetch(url, { method: args.method, headers, body, signal, redirect: "manual" });
      if (response.status >= 300 && response.status < 400 && response.status !== 304) {
        await response.body?.cancel();
        throw new ShoperError("Redirect blocked");
      }
      const result = {
        status: response.status,
        headers: Object.fromEntries([...response.headers].filter(([key]) =>
          /^(content-(type|disposition|range)|etag|last-modified|retry-after|x-shop-.*|x-rate-?limit.*|ratelimit.*)$/.test(key)
          && !/auth|token|cookie|secret|api-key/.test(key))),
        body: await read(response, auth),
      };
      checkSecrets(JSON.stringify(result.headers));
      const invalidBatch = bulk && (!result.body || typeof result.body !== "object");
      return { ...result, isError: response.status >= 400 || invalidBatch };
    } catch (error) {
      if (error instanceof ShoperError) throw error;
      throw new ShoperError(signal.aborted ? "Timed out. Outcome unknown." : "Request failed. Outcome unknown.");
    }
  }
  return { request };
}
