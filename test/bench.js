import { get } from "node:https";
import { readFileSync } from "node:fs";
import { store } from "./store.js";

for (const concurrency of [1, 10]) {
  const s = await store();
  try {
    s.reply.body = JSON.stringify({ data: "a".repeat(16373) });
    const direct = () => new Promise((resolve, reject) => {
      get(s.url + "/webapi/rest/orders", { ca: s.ca, headers: { authorization: "Bearer private-token" } }, res => {
        let data = "";
        res.on("data", chunk => data += chunk);
        res.on("end", () => resolve(JSON.parse(data)));
      }).on("error", reject);
    });
    const proxy = async () => {
      const result = await s.call({ method: "GET", path: "orders" });
      if (result.isError) throw Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    async function measure(call) {
      const times = [];
      for (let i = 0; i < 60; i++) {
        await Promise.all(Array.from({ length: concurrency }, async () => {
          const start = performance.now();
          await call();
          if (i >= 10) times.push(performance.now() - start);
        }));
        s.calls.length = 0;
      }
      times.sort((a, b) => a - b);
      return times[Math.floor(times.length / 2)];
    }
    const baseline = await measure(direct);
    const mcp = await measure(proxy);
    const peak = Number(readFileSync(`/proc/${s.pid}/status`, "utf8").match(/VmHWM:\s+(\d+)/)[1]) / 1024;
    console.log({ concurrency, baseline, mcp, addedMs: mcp - baseline, peakMiB: peak });
  } finally {
    await s.close();
  }
}
