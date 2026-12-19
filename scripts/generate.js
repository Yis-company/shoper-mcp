import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import openapiTS, { astToString } from "openapi-typescript";
import { parse } from "yaml";

export function loadSpec(file) {
  if (!file) throw Error("Supply a local Shoper OpenAPI JSON or YAML export");
  const text = readFileSync(file, "utf8");
  return text.trimStart().startsWith("{") ? JSON.parse(text) : parse(text);
}

export async function generate(spec) {
  const names = new Set();
  const routes = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (/^(parameters|summary|description|servers|x-.*)$/.test(method)) continue;
      const name = operation.operationId;
      if (!name || names.has(name)) throw Error("Expected unique operationId for " + path);
      names.add(name);
      const key = JSON.stringify(name);
      const relative = JSON.stringify(path.replace(/^\/(webapi\/rest\/)?/, ""));
      const factory = method === "get" ? "query" : "mutation";
      routes.push(`  [${key}]: ${factory}<operations[${key}]>(${JSON.stringify(method.toUpperCase())}, ${relative}),`);
    }
  }
  if (!routes.length) throw Error("No operations");
  // Shoper exports some references as filenames even when the schema is bundled.
  const bundled = JSON.stringify(spec, (key, value) => {
    if (key !== "$ref" || typeof value !== "string" || value.startsWith("#/")) return value;
    const name = /^(\w+)\.yml$/.exec(value)?.[1];
    if (!name || !Object.hasOwn(spec.components.schemas, name)) throw Error("Unbundled reference " + value);
    return "#/components/schemas/" + name;
  });
  const schema = astToString(await openapiTS(JSON.parse(bundled)));
  mkdirSync(".local", { recursive: true });
  writeFileSync(".local/schema.d.ts", schema);
  writeFileSync(".local/routes.ts", `import type { operations } from "./schema.js";
import { query, mutation } from "shoper-sdk/operations";

export const routes = {
${routes.join("\n")}
};
`);
  execFileSync("tsc", ["--strict", "--module", "nodenext", "--target", "es2024", ".local/routes.ts"], { stdio: "inherit" });
  console.log(`Generated ${names.size} local operations`);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) await generate(loadSpec(process.argv[2]));
