import { get } from "node:https";
import { readFileSync } from "node:fs";
import { store } from "./store.js";

for (const bytes of [16384, 4194304]) for (const concurrency of [1, 10]) {
  const warmup = bytes === 16384 ? 10 : 2;
  const batches = warmup * 5;
  const s = await store();
  try {
    s.reply.body = JSON.stringify({ data: "a".repeat(bytes - 11) });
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
      for (let i = 0; i < warmup + batches; i++) {
        await Promise.all(Array.from({ length: concurrency }, async () => {
          const start = performance.now();
          await call();
          if (i >= warmup) times.push(performance.now() - start);
        }));
        s.calls.length = 0;
      }
      times.sort((a, b) => a - b);
      return times[Math.floor(times.length / 2)];
    }
    const baseline = await measure(direct);
    const mcp = await measure(proxy);
    const peak = Number(readFileSync(`/proc/${s.pid}/status`, "utf8").match(/VmHWM:\s+(\d+)/)[1]) / 1024;
    console.log({ bytes, concurrency, baseline, mcp, addedMs: mcp - baseline, peakMiB: peak });
  } finally {
    await s.close();
  }
}
