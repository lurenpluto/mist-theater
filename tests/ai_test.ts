import assert from "node:assert/strict";
import { Archive, command } from "../app/engine/store.ts";
import { replay, schedule } from "../app/engine/play.ts";
import { productions } from "../app/content/fogport/productions.ts";
import { type Answer, prepare, production } from "../app/ai/scene.ts";
import { type Call, type Chat, evidenceReader, infer, type Reply } from "../app/ai/models.ts";
import { type Experiment, experiment, metrics, type Session, usage } from "../app/ai/experiment.ts";
import { comparison } from "../app/ai/report.ts";

const answer: Answer = {
  move: "M1",
  expression: "常态",
  line: "先把门上的记录念给大家听。",
  cite: "无",
};
const model = "fixture@studio";
const halt = new AbortController().signal;

function reply(body: unknown = answer): Reply {
  return {
    status: "succeeded",
    task_id: "fake-task",
    route_trace: { final_model: model },
    message: { role: "assistant", content: [{ type: "text", text: JSON.stringify(body) }] },
    usage: {
      input_tokens: 20,
      output_tokens: 5,
      total_tokens: 25,
      cost: { amount: 0.03, currency: "USD" },
    },
  };
}

function session(chat: Chat): Session {
  return {
    route: () =>
      Promise.resolve({ exact: model, account: "test", inventory: "v1", sdk: "offline", routeMs: 0 }),
    chat,
    host: () => {
      throw Error("unexpected_host");
    },
  };
}

Deno.test("模型席位各自开场，只见自己的身份和原件，私交不泄露给第三席", () => {
  const db = new Archive(":memory:");
  try {
    let r = db.create(production(productions[0], "mixed"));
    const story = r.play.story;
    for (let i = 0; i < 4; i++) {
      const t = prepare(r);
      const prompt = JSON.parse(t.prompt);
      assert.equal(prompt.秘密, story.roles[t.seat].secret);
      assert.deepEqual(prompt.已见行动, []);
      for (const [id, role] of Object.entries(story.roles)) {
        if (id !== t.seat) assert.ok(!t.prompt.includes(role.secret));
        assert.ok(!t.prompt.includes(role.opening));
      }
      assert.ok(!t.prompt.includes(story.truth.reveal));
      assert.equal(t.driver, t.seat === "xiaoman" ? "xllm" : "aicc");
      const step = command(r);
      assert.throws(() => db.step(step), /控制方式/);
      assert.throws(() => db.step(step, { ...answer, cite: "E2" }), /private_reference/);
      assert.throws(() => db.step(step, { ...answer, move: "M42" }), /invalid_move/);
      assert.throws(() => db.step(step, { ...answer, line: "<script>" }), /invalid_line/);
      assert.throws(() => db.step(step, { ...answer, extra: "secret" } as Answer), /invalid_shape/);
      assert.equal(db.load(r.game.id).game.revision, i);
      r = db.step(step, answer);
      assert.equal(db.step(step, answer).game.revision, i + 1);
      assert.throws(() => db.step({ ...step, requestId: crypto.randomUUID() }, answer), /过期/);
    }
    const give = prepare(r).moves.find((m) => m.action.kind === "give" && m.action.to === "gu")!;
    r = db.step(command(r), { ...answer, line: "", move: give.code });
    assert.ok(prepare(r).documents.some((d) => d.id === "foyer-print"));
    const whisper = prepare(r).moves.find((m) =>
      m.action.kind === "speak" && m.action.target === "wei" && m.audience.kind === "private"
    )!;
    r = db.step(command(r), { ...answer, move: whisper.code, line: "只给你看的独白" });
    const turn = prepare(r);
    assert.equal(turn.seat, "xiaoman");
    assert.doesNotMatch(turn.prompt, /只给你看的独白|前厅留影相纸|封匣照/);
    const tool = evidenceReader(turn, { tools: 0, rejectedTools: 0 }, halt);
    assert.deepEqual(JSON.parse(tool.call({})).map((d: { title: string }) => d.title), [
      "侧门入场底联",
    ]);
    assert.throws(() => tool.call({}), /invalid_tool/);
    assert.throws(
      () => evidenceReader(turn, { tools: 0, rejectedTools: 0 }, halt).call({ seat: "gu" }),
      /invalid_tool/,
    );
    assert.doesNotMatch(JSON.stringify(replay(r, { kind: "public" })), /只给你看的独白|前厅留影相纸/);
    assert.match(JSON.stringify(replay(r, { kind: "seat", seat: "gu" })), /只给你看的独白/);
  } finally {
    db.close();
  }
});

Deno.test("两案各席投票独立，不能借票夹带台词或跨局接管脚本", () => {
  const db = new Archive(":memory:");
  try {
    assert.throws(() => db.step(command(db.create(productions[0])), answer), /控制方式/);
    for (const base of [productions[0], productions[3]]) {
      let r = db.create(production(base, "aicc"));
      while (r.game.phase !== "closed") {
        const t = prepare(r);
        const a = t.moves[0].action;
        if (a.kind === "vote") {
          assert.throws(() => db.step(command(r), answer), /extra_dialogue/);
          assert.ok(!JSON.parse(t.prompt).已见行动.some((v: string) => v.includes("密投")));
        }
        r = db.step(command(r), a.kind === "speak" ? answer : { ...answer, line: "" });
      }
      assert.equal(r.game.revision, schedule(r.play).length);
      assert.equal(r.game.revision, base === productions[0] ? 17 : 16);
      assert.equal(
        r.log.filter((row) => row.event.kind === "action" && row.event.action.kind === "vote").length,
        4,
      );
      const book = replay(r, { kind: "public" });
      assert.ok(!book.frames.some((f) => f.privateTo));
      assert.deepEqual(book, replay(db.load(r.game.id), { kind: "public" }));
    }
  } finally {
    db.close();
  }
});

Deno.test("回执和采纳分开统计，缺一条 Token 回执时只显示已知值，路由变化阻止第二场", async () => {
  const db = new Archive(":memory:");
  let seen: Experiment | undefined;
  let n = 0, routes = 0;
  try {
    const s = session(() => {
      n++;
      const result = reply(n > 12 ? { ...answer, line: "" } : answer);
      if (n === 3) delete result.usage;
      return Promise.resolve(result);
    });
    const route = s.route;
    s.route = async () => ({ ...await route(), inventory: "inv" + (++routes) });
    await assert.rejects(
      experiment(db, s, halt, (r) => {
        seen = r;
      }),
      /route_changed/,
    );
    assert.ok(seen);
    assert.equal(seen.games.length, 1);
    assert.ok(seen.games[0].finished);
    const m = metrics(seen.games[0].decisions);
    assert.equal(m.adopted, 17);
    assert.equal(m.tools, 0);
    assert.equal(m.knownTokens, 400);
    assert.equal(m.totalTokens, null);
    assert.equal(m.reported, 16);
    assert.equal(m.priced, 16);
    assert.deepEqual(m.models, ["fixture"]);
    assert.equal(usage(seen.games[0]).format, "ai-usage/v1");
    assert.doesNotMatch(JSON.stringify(seen), /fake-task|@studio|念给大家听/);
    assert.match(comparison(seen, "/"), /route_changed/);
    assert.match(comparison(seen, "/"), /供应商成本<\/dt><dd>未知/);
    seen.games[0].billing = {
      events: 17,
      credit: "0",
      financeComplete: true,
      finance: [{ currency: "USD", amount: 0.025 }],
    };
    const page = comparison(seen, "/");
    assert.match(page, /0\.025000 USD/);
    assert.match(page, /实扣 Credit<\/dt><dd>0</);
    seen.games[0].billing.financeComplete = false;
    assert.match(comparison(seen, "/"), /供应商成本<\/dt><dd>未知/);
  } finally {
    db.close();
  }
});

Deno.test("非法回答或模型变化不重试、不写入动作、不启动下一局", async () => {
  for (
    const bad of [reply({ move: "bogus" }), {
      ...reply(),
      route_trace: { final_model: "other@studio" },
    }, { ...reply(), status: "failed" }]
  ) {
    const db = new Archive(":memory:");
    let seen: Experiment | undefined;
    let sent = 0;
    try {
      await assert.rejects(experiment(
        db,
        session(() => {
          sent++;
          return Promise.resolve(bad);
        }),
        halt,
        (r) => {
          seen = r;
        },
      ));
      assert.ok(seen?.error);
      assert.equal(sent, 1);
      assert.equal(db.list()[0].revision, 0);
      assert.equal(db.list().length, 1);
      const d = seen.games[0].decisions;
      assert.equal(d[0].source, "rejected");
      assert.equal(metrics(d).totalTokens, 25);
      assert.equal(metrics(d).adopted, 0);
    } finally {
      db.close();
    }
  }
});

Deno.test("中止后到达的模型回执仍计量，不采纳，不追加开销", async () => {
  const db = new Archive(":memory:");
  const user = new AbortController();
  let data: Experiment | undefined;
  try {
    await assert.rejects(
      experiment(
        db,
        session(() => {
          user.abort();
          return Promise.resolve(reply());
        }),
        user.signal,
        (r) => {
          data = r;
        },
      ),
      /cancelled/,
    );
    const t = data!.games[0].decisions[0];
    assert.ok(t.late && t.calls[0].late);
    assert.equal(t.calls[0].error, "cancelled");
    assert.equal(t.calls.length, 1);
    assert.equal(t.calls[0].totalTokens, 25);
    assert.equal(db.list()[0].revision, 0);
  } finally {
    db.close();
  }
});

Deno.test("工具越权与隐藏的第二轮推理不能继续", async () => {
  const db = new Archive(":memory:");
  try {
    let r = db.create(production(productions[0], "mixed"));
    for (let i = 0; i < 2; i++) r = db.step(command(r), answer);
    const t = prepare(r);
    assert.equal(t.driver, "xllm");
    const trace = { tools: 0, rejectedTools: 0, calls: [] as Call[] };
    const reserve = () => Promise.resolve();
    const bad: Chat = () =>
      Promise.resolve({
        ...reply(),
        message: { role: "assistant", content: [{ type: "tool_use", name: "get_truth" }] },
      });
    const input = { messages: [] };
    await assert.rejects(
      infer(
        t,
        model,
        "abc",
        bad,
        async (_t, _m, invoke) => {
          await invoke(input);
          return "";
        },
        trace,
        halt,
        reserve,
      ),
      /invalid_tool/,
    );
    assert.equal(trace.rejectedTools, 1);
    const second = { tools: 0, rejectedTools: 0, calls: [] as Call[] };
    await assert.rejects(
      infer(
        t,
        model,
        "abc",
        () => Promise.resolve(reply()),
        async (_t, _m, invoke) => {
          await invoke(input);
          await invoke(input);
          return "";
        },
        second,
        halt,
        reserve,
      ),
      /loop_limit/,
    );
    assert.equal(second.calls.length, 1);
  } finally {
    db.close();
  }
});
