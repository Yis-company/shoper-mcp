import { createSdkBuilder } from "light-sdk-builder";
import { z } from "zod";
import type { createShoper, ShoperRequest, ShoperResponse } from "./index.js";

type Client = ReturnType<typeof createShoper>;
type Operation = { parameters: object; responses: object };
type Json<T> = T extends { content: { "application/json": infer Data } } ? Data : unknown;
type Args<T extends Operation> = Omit<T["parameters"], "header" | "cookie"> &
  (T extends { requestBody: infer B } ? { body: Json<B> } : { body?: never });
type Result<T extends Operation> = {
  [S in keyof T["responses"]]: Omit<ShoperResponse, "status" | "body"> &
    { status: S; body: Json<T["responses"][S]> }
}[keyof T["responses"]];

const builder = createSdkBuilder<Client>();
export const bind = builder.create;

type Params = { path?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown };

function operation<T extends Operation>(method: ShoperRequest["method"], template: string) {
  const procedure = builder.procedure.path(method, template).input(z.custom<Args<T>>());
  async function execute({ http, input }: { http: Client; input: Params }) {
    const path = template.replace(/\{([^}]+)\}/g, (_, key) => {
      const value = input.path?.[key];
      if (value == null || value === "") throw Error("Missing path parameter " + key);
      return encodeURIComponent(String(value));
    });
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(input.query ?? {})) {
      if (value === undefined) continue;
      if (key === "filters[bestseller]") query.filters = JSON.stringify({ bestseller: value });
      else query[key] = String(value);
    }
    const body = input.body === undefined ? undefined : { json: input.body };
    return await http.request({ method, path, query, body }) as Result<T>;
  }
  return { procedure, execute };
}

export function query<T extends Operation>(method: "GET", path: string) {
  const { procedure, execute } = operation<T>(method, path);
  return procedure.query(execute);
}

export function mutation<T extends Operation>(method: Exclude<ShoperRequest["method"], "GET">, path: string) {
  const { procedure, execute } = operation<T>(method, path);
  return procedure.mutation(execute);
}
