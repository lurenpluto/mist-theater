import assert from "node:assert/strict";
import { loadSdk } from "../app/ai/gateway.ts";
import { experiment, metrics, type Session } from "../app/ai/experiment.ts";
import { comparison, persist } from "../app/ai/report.ts";
import { Archive } from "../app/engine/store.ts";
import { exportRun } from "./rehearse.ts";

export async function simulate(base?: string) {
  const lib = await loadSdk();
  const model = "offline@fixture";
  const keys = new Set<string>();
  const fixtures = [
    ["M1", "模拟开场，先从门上的记录查起。"],
    ["M1", "模拟开场，暗场时我听见一阵铃。"],
    ["M1", "模拟开场，谁能证明门里的事？"],
    ["M1", "模拟开场，我在前厅看到了闪光。"],
    ["M1", "要查就去冲印柜核对。"],
    ["M1", "老魏，你说有时间记录吗？"],
    ["M9", ""],
    ["M1", "我只为亲眼看见的事情作证。"],
    ["M6", ""],
    ["M1", "照片只拍到了前厅。"],
    ["M1", "那就核对铃响的时间。"],
    ["M1", "我提议搜一人的箱子。"],
    ["M2", ""],
    ["M1", ""],
    ["M2", ""],
    ["M1", ""],
    ["M1", ""],
  ];
  let i = 0;
  let waiting = false;
  let totalTools = 0;
  const session: Session = {
    route: () =>
      Promise.resolve({
        sdk: lib.version,
        account: "test",
        exact: model,
        inventory: "fixture",
        routeMs: 0,
      }),
    host: lib.host,
    chat(req) {
      assert.equal(req.exact_model, model);
      assert.equal(req.web_search, false);
      assert.equal(req.max_output_tokens, 512);
      assert.equal(keys.has(req.idempotency_key), false);
      keys.add(req.idempotency_key);
      const role = i % 17;
      const xllm = i >= 17 && [2, 6, 8, 15].includes(role);
      assert.equal(!!req.tools?.length, xllm && !waiting);
      const tool = !!req.tools?.length;
      if (tool) {
        assert.doesNotMatch(JSON.stringify(req.messages), /前厅留影相纸|封匣照/);
        totalTools++;
        waiting = true;
      } else if (waiting) {
        const evidence = JSON.stringify(req.messages.at(-1));
        assert.match(evidence, /侧门入场底联/);
        assert.doesNotMatch(evidence, /前厅留影相纸|封匣照/);
        assert.equal(evidence.includes("冲印柜留底"), role >= 8);
        waiting = false;
      }
      const [move, line] = fixtures[role];
      const text = JSON.stringify({ move, line, cite: role === 11 ? "E1" : "无", expression: "常态" });
      const content = tool
        ? { type: "tool_use", name: "read_evidence", args: {}, call_id: "test" + i }
        : { type: "text", text };
      if (!tool) i++;
      return Promise.resolve({
        status: "succeeded",
        task_id: "test" + keys.size,
        message: { role: "assistant", content: [content] },
        route_trace: { final_model: model },
        finish_reason: tool ? "tool_calls" : "stop",
      });
    },
  };
  const db = new Archive(":memory:");
  try {
    const data = await experiment(db, session, new AbortController().signal, () => {}, (r) => {
      assert.equal(db.load(r.game.id).game.phase, "closed");
      if (base) exportRun(db, r, base + "/replays");
    });
    const [a, b] = data.games;
    assert.equal(i, 34);
    assert.equal(totalTools, 4);
    assert.equal(keys.size, 38);
    assert.equal(a.outcome, "solved");
    assert.equal(b.outcome, "solved");
    assert.equal(metrics(a.decisions).requests, 17);
    assert.equal(metrics(b.decisions).requests, 21);
    assert.equal(metrics(b.decisions).tools, 4);
    assert.equal(metrics(b.decisions).totalTokens, null);
    assert.deepEqual(a.decisions.map((d) => d.inputHash), b.decisions.map((d) => d.inputHash));
    assert.ok(b.decisions.every((d) => d.source === "model" && d.acceptedEventId));
    assert.ok(
      b.decisions.filter((d) => d.driver === "xllm").every((d) =>
        d.seat === "xiaoman" && d.tools === 1
      ),
    );
    assert.ok(!JSON.stringify(data).includes("模拟开场"));
    if (base) {
      persist(base, data);
      const path = base + "/" + data.id + "/index.html";
      Deno.writeTextFileSync(path, comparison(data, "../replays/"));
      console.log("模拟回执，未访问模型，未产生费用", path);
    }
  } finally {
    db.close();
  }
}

if (import.meta.main) await simulate(".local/ai-rehearsal");
