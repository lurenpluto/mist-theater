import assert from "node:assert/strict";
import { actorPlan, plans, preference } from "../app/ai/actors.ts";
import type { Session } from "../app/ai/experiment.ts";
import { evidenceReader } from "../app/ai/models.ts";
import { prepare } from "../app/ai/scene.ts";
import { replay } from "../app/engine/play.ts";
import { Archive, command } from "../app/engine/store.ts";
import { castGame, partner, perspective } from "../app/play/game.ts";
import { stage } from "../app/play/server.ts";

const signal = new AbortController().signal;
const session = (): Session => ({
  route: () =>
    Promise.resolve({
      exact: "one@private",
      inventory: "v1",
      account: "test",
      routeMs: 1,
      sdk: "demo",
    }),
  host: () => {
    throw Error("no_tool_budget");
  },
  chat: (q) => {
    assert.equal(q.logical_model, "llm.chat");
    assert.ok(!("exact_model" in q) && q.disable.web_search);
    const props = (q.response_format as {
      json_schema: { schema: { properties: Record<string, { enum?: string[] }> } };
    }).json_schema.schema.properties;
    const text = JSON.stringify({
      move: "M1",
      expression: "常态",
      line: props.line.enum ? "" : "我看见了。",
      cite: "无",
      ...(props.note ? { note: props.note.enum!.at(-1) } : {}),
    });
    return Promise.resolve({
      status: "succeeded",
      route_trace: {
        final_model: "two@different",
        usecase_layer: "user",
        fallback: { kind: "unavailable" },
      },
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
  },
});
const production = (options: unknown) => castGame("last-vote", null, "model", "test", "gu", options);

Deno.test("只允许三个档位与当前 AI 席，不能从前端注入路由或请求余额", () => {
  for (
    const input of [
      { level: "xhigh" },
      { overrides: { gu: "bad" } },
      { overrides: { nobody: "high" } },
      { budget: 65 },
      { budget: 0 },
      { budget: 2.5 },
      { dynamic: 1 },
      { route_group: "fake" },
      { exact_model: "test@demo" },
      { spent: -1 },
      { overrides: JSON.parse('{"__proto__":"high"}') },
      [],
    ]
  ) {
    assert.throws(() => production(input), /invalid_actors/);
  }
  assert.throws(
    () => castGame("last-vote", "gu", "model", "owner", "gu", { overrides: { gu: "high" } }),
    /invalid_actors/,
  );
  assert.throws(() => castGame("last-vote", null, "practice", "owner", null, {}), /invalid_actors/);
  assert.deepEqual(plans.map((p) => [p.route.policy?.profile, p.route.requirements.tool_call]), [
    ["fast", undefined],
    [undefined, undefined],
    [undefined, true],
    ["quality", undefined],
    ["quality", true],
  ]);
});

Deno.test("三档预检不推理、不建局、不返回渠道名，单项不可用不影响其他结果", async () => {
  const db = new Archive(":memory:");
  try {
    const api = session();
    let count = 0, closed = 0;
    api.chat = () => {
      throw Error("no_generation");
    };
    api.route = (option) => {
      assert.deepEqual(option, plans[count++].route);
      return count === 2 ? Promise.reject(Error("private")) : session().route();
    };
    const web = stage(
      db,
      "test",
      () => Promise.resolve({ session: api, close: () => Promise.resolve(++closed) }),
    );
    const url = "https://app.invalid/ai/play";
    const html = await (await web(new Request(url))).text();
    const ticket = html.match(/"ticket":"([a-f0-9-]+)"/)![1];
    const post = (body: unknown) =>
      web(
        new Request(url, {
          method: "POST",
          headers: { "x-mist-ticket": ticket, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    assert.deepEqual(await (await post({ action: "preview" })).json(), {
      ready: 4,
      distinct: 1,
      unavailable: ["中档直答"],
    });
    assert.equal(count, 5);
    assert.equal(closed, 1);
    assert.equal(db.list("test").length, 0);
    const create = { action: "create", caseId: "last-vote", seat: "gu", mode: "model" };
    assert.equal((await post({ ...create, actors: null })).status, 409);
    assert.equal((await post({ ...create, actors: { overrides: { gu: "high" } } })).status, 409);
    const { id } =
      await (await post({ ...create, actors: { level: "high", overrides: { wei: "low" } } })).json();
    assert.equal(db.load(id).play.actors?.overrides.wei, "low");
    assert.equal(db.load(id).play.actors?.level, "high");
  } finally {
    db.close();
  }
});

Deno.test("笔记只在本人下一轮出现，重开保留引用，其他席与漫画不含笔记和路由", async () => {
  const db = new Archive(":memory:");
  try {
    let run = db.create(production({ level: "high", budget: 21 }));
    const api = session();
    for (let i = 0; i < 4; i++) {
      const plan = actorPlan(run)!;
      assert.equal(plan.checks, 0);
      const t = prepare(run, "full", plan);
      assert.ok(!t.prompt.includes("本席以往判断"));
      const { run: next, trace } = await partner(db, run, api, signal);
      assert.equal(trace?.calls[0].model, "two");
      assert.equal(trace?.calls[0].layer, "user");
      assert.equal(trace?.calls[0].fallback, "unavailable");
      assert.equal(trace?.planned?.model, "one");
      run = db.load(next.game.id);
    }
    const first = run.log.find((r) => r.event.kind === "action")!.actor!;
    assert.ok(first.note);
    const t = prepare(run, "full", actorPlan(run));
    assert.equal(t.seat, "gu");
    assert.equal(JSON.parse(t.prompt).本席以往判断可修正[0][0], first.note);
    assert.equal(run.play.actors!.spent, 4);
    for (
      const data of [
        perspective(run, "test"),
        replay(run, { kind: "director" }),
        replay(run, { kind: "seat", seat: "gu" }),
      ]
    ) {
      assert.doesNotMatch(JSON.stringify(data), /存疑 |本席以往判断|providerTag|fallback|planned|two@/);
    }
    const fork = db.fork(db, run.game.id, 2, "test", { level: "low" });
    assert.equal(fork.play.actors!.spent, 0);
    assert.equal(actorPlan(fork)?.level, "low");
    assert.equal(db.load(run.game.id).play.actors!.spent, 4);
  } finally {
    db.close();
  }
});

Deno.test("开场降档、调查按席、对质与密投升档，预留每步一次并遵守低档覆盖", async () => {
  const db = new Archive(":memory:");
  try {
    let run = db.create(
      production({ overrides: { wei: "low", xiaoman: "high" }, dynamic: true, budget: 21 }),
    );
    while (run.game.phase !== "closed") {
      const plan = actorPlan(run)!;
      const t = prepare(run, "full", plan);
      assert.equal(plan.checks, 0);
      const level = run.game.phase === "opening" || t.seat === "wei"
        ? "low"
        : run.game.phase === "investigation" && t.seat !== "xiaoman"
        ? "medium"
        : "high";
      assert.equal(plan.level, level);
      assert.deepEqual(plan.route, preference(level, false));
      if (level === "low") {
        assert.ok(JSON.parse(t.prompt).已见行动.length <= 3);
        assert.equal(t.notes, undefined);
      }
      if (run.game.phase === "ballot") assert.ok(!t.notes);
      run = (await partner(db, run, session(), signal)).run;
    }
    assert.equal(run.play.actors!.spent, 21);
  } finally {
    db.close();
  }
});

Deno.test("预检失败不扣预算，已派发的失败不退还，旧进度及超额重试不再调用模型", async () => {
  const db = new Archive(":memory:");
  try {
    const r = db.create(production({ level: "low", budget: 1 }));
    const api = session();
    let calls = 0;
    api.chat = () => {
      calls++;
      throw Error("unavailable");
    };
    await assert.rejects(
      partner(db, r, { ...api, route: () => Promise.reject(Error("no_route")) }, signal),
      /no_route/,
    );
    assert.equal(db.load(r.game.id).play.actors?.spent, 0);
    await assert.rejects(partner(db, r, api, signal), /unavailable/);
    assert.throws(() => db.reserve(command(r), 0), /budget_or_stale/);
    await assert.rejects(partner(db, r, api, signal), /budget_or_stale/);
    const saved = db.load(r.game.id);
    assert.equal(saved.game.revision, 0);
    assert.equal(saved.play.actors?.spent, 1);
    await assert.rejects(partner(db, saved, api, signal), /budget_exhausted/);
    assert.equal(calls, 1);
  } finally {
    db.close();
  }
});

Deno.test("高档只允许两个不同的查证目标，非法私人笔记不可落盘", async () => {
  const db = new Archive(":memory:");
  try {
    const r = db.create(production({ level: "high" }));
    const plan = actorPlan(r)!;
    assert.equal(plan.checks, 2);
    const t = prepare(r, "full", plan);
    const reader = evidenceReader(t, { tools: 0, rejectedTools: 0 }, signal);
    const query = t.documents[0].key;
    reader.call({ query });
    assert.throws(() => reader.call({ query }), /invalid_tool/);
    const noRoom = db.create(production({ level: "high", budget: 21 }));
    const api = session();
    api.chat = () =>
      Promise.resolve({
        status: "succeeded",
        message: {
          role: "assistant",
          content: [{
            type: "text",
            text: JSON.stringify({
              move: "M1",
              expression: "常态",
              cite: "无",
              line: "问一句。",
              note: "采信 T999",
            }),
          }],
        },
      });
    await assert.rejects(partner(db, noRoom, api, signal), /invalid_note/);
    assert.equal(db.load(noRoom.game.id).game.revision, 0);
  } finally {
    db.close();
  }
});
