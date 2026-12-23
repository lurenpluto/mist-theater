import assert from "node:assert/strict";
import { test } from "node:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { control, createGrant } from "../../buckyos-app-cookbook/tools/test-grant/grant.mjs";
import { loadSdk } from "../app/ai/gateway.ts";
import { Archive } from "../app/engine/store.ts";
import { lookupBreakdown, lookupStats } from "./lookup-report.mjs";
import { levelReview, playerReview } from "./ai-review.mjs";
import { contextReview, pairedStats, sources } from "./context-trial.mjs";
import { inspectSeats } from "./ai-validation.mjs";
import { adapter, launch, offline, planFor, readGrant } from "./ai-grant.mjs";

const lib = await loadSdk();

test("拦截网络，用发行版 SDK 将一次登录、两次轮换、两批 76 次推理与两轮账单核对连起来", async (t) => {
  const f = fixture(t, ["auto", "--batches", "2"]);
  const api = offline(lib).session;
  const known = new Set();
  let logins = 0, refreshed = 0, charges = 0, logout = 0, withTool = 0;
  const { gateway } = await import("../app/ai/gateway.ts");
  const claims = {
    iss: "verify-hub",
    token_use: "session",
    target_kind: "system",
    appid: "control-panel",
    principal_kind: "user",
    sub: "fixture",
    exp: Math.floor(Date.now() / 1000) + 900,
  };
  const stub = {
    ...lib,
    sdk: {
      ...lib.sdk,
      parseSessionTokenClaims: (key) => key === "session-" + refreshed ? claims : null,
    },
  };
  const raw = globalThis.fetch;
  globalThis.fetch = async (input, opt) => {
    assert.ok(
      ["verify-hub", "aicc"].some((path) => String(input) === "http://127.0.0.1:3180/kapi/" + path),
    );
    assert.equal(opt.redirect, "error");
    const { method, params, sys } = JSON.parse(String(opt.body));
    let result;
    switch (method) {
      case "login_by_password":
        logins++;
        assert.equal(params.login_nonce, sys[0]);
        assert.notEqual(params.password, "synthetic-password");
        assert.deepEqual(params.target, { kind: "system", service_id: "control-panel" });
        result = {
          user_info: { user_id: "fixture" },
          session_token: "session-0",
          refresh_token: "refresh-0",
        };
        break;
      case "verify_token":
        assert.equal(params.session_token, "session-" + refreshed);
        result = true;
        break;
      case "refresh_token":
        assert.equal(params.refresh_token, "refresh-" + refreshed);
        refreshed++;
        result = { session_token: "session-" + refreshed, refresh_token: "refresh-" + refreshed };
        break;
      case "route.resolve":
        assert.equal(params.logical_model, "llm.chat");
        result = { selected_exact_model: "offline@fixture", inventory_revision: "only" };
        break;
      case "chat.completions.create":
        assert.equal(params.exact_model, "offline@fixture");
        assert.equal(params.web_search, false);
        assert.equal(params.max_output_tokens, 512);
        assert.equal(params.response_format.type, "json_schema");
        assert.ok(!known.has(params.idempotency_key));
        known.add(params.idempotency_key);
        if (params.tools?.length) {
          assert.deepEqual(params.tools.map((tool) => tool.name), ["read_evidence"]);
          withTool++;
        }
        result = { ...await api.chat(params), usage: { total_tokens: 9 } };
        break;
      case "usage.query": {
        const ids = params.filters.idempotency_keys;
        assert.ok(ids.every((id) => known.has(id)));
        charges++;
        result = {
          events: ids.map((idempotency_key) => ({ idempotency_key })),
          total: { credit_complete: true, credit_total: "1.25" },
        };
        break;
      }
      case "logout":
        assert.equal(params.refresh_token, "refresh-2");
        logout++;
        result = true;
        break;
      default:
        throw Error("unexpected_rpc");
    }
    return Response.json({ sys: [sys[0]], result });
  };
  try {
    const connection = await gateway(stub).login("fixture", "synthetic-password");
    const route = connection.session.route;
    connection.session.route = async () => ({ ...await route(), account: "test" });
    Object.assign(f.conn, connection);
    await f.run();
    assert.deepEqual([logins, refreshed, known.size, withTool, charges, logout], [1, 2, 76, 8, 4, 1]);
    const { id } = await f.ready;
    const data = f.result(id, "-results");
    assert.equal(data.pairs[1].verified[1].credit, "1.25");
    assert.doesNotMatch(JSON.stringify([f.log, data]), /synthetic-password|session-\d|refresh-\d/);
  } finally {
    globalThis.fetch = raw;
  }
});
function fixture(t, args, source) {
  const base = mkdtempSync(join(tmpdir(), "mist-grant-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const controller = new AbortController();
  t.after(() => controller.abort());
  const plan = planFor(args);
  const state = { login: 0, refresh: 0, close: 0, calls: 0, ok: true, logout: true };
  const conn = offline(lib);
  const original = conn.session.chat;
  conn.session.chat = (...params) => {
    state.calls++;
    return original(...params);
  };
  conn.refresh = () => {
    state.refresh++;
    return Promise.resolve();
  };
  conn.close = () => {
    state.close++;
    return Promise.resolve(state.logout);
  };
  const log = [];
  const ready = Promise.withResolvers();
  const setup = adapter(plan, {
    source,
    output: (msg) => log.push(msg),
    login: () => {
      state.login++;
      return Promise.resolve(conn);
    },
    pin: () => {
      if (!state.ok) throw Error("target_changed");
    },
    base,
    archive: join(base, "database.sqlite"),
    version: "fixture",
  });
  function run() {
    return launch(plan, setup, controller, base, (msg) => {
      log.push(msg);
      if (msg.ready) ready.resolve(msg);
    });
  }
  const result = (id, suffix = "") =>
    JSON.parse(readFileSync(join(base, id + suffix + ".json"), "utf8"));
  return { plan, state, log, controller, setup, conn, base, ready: ready.promise, run, result };
}

test("三档同局面与分阶段混演，预检和每次查证续答同一用途，真实模型可不同", async (t) => {
  const f = fixture(t, ["auto", "--study", "levels"]);
  const profiles = new Set(), keys = new Set();
  let checked;
  const originalRoute = f.conn.session.route;
  const originalChat = f.conn.session.chat;
  f.conn.session.route = async (option) => {
    checked = structuredClone(option);
    const profile = option.policy?.profile ?? "inherit";
    profiles.add(profile);
    return { ...await originalRoute(), exact: profile + "@fixture" };
  };
  f.conn.session.chat = async (q, signal) => {
    assert.equal(q.logical_model, "llm.chat");
    assert.ok(!("exact_model" in q || "reasoning_effort" in q || "route_group" in q));
    assert.deepEqual(q.policy, checked.policy);
    assert.deepEqual(q.disable, { web_search: true });
    assert.deepEqual(q.requirements, checked.requirements);
    assert.ok(!keys.has(q.idempotency_key));
    keys.add(q.idempotency_key);
    return await originalChat(q, signal);
  };
  const done = await f.run();
  const { id } = await f.ready;
  const result = f.result(id, "-results");
  assert.equal(done.reason, "exhausted");
  assert.deepEqual(profiles, new Set(["fast", "quality", "inherit"]));
  assert.equal(result.routePreviews.length, 5);
  assert.equal(keys.size, 83);
  assert.equal(done.reservedModelRequests, 83);
  const db = new Archive(join(f.base, "database.sqlite"), { readOnly: true });
  try {
    assert.match(levelReview(db, result, f.base), /同一局面/);
    const old = result.pairs[0].verified[0].usage.calls;
    result.pairs[0].verified[0].usage.calls++;
    assert.throws(() => levelReview(db, result, f.base));
    result.pairs[0].verified[0].usage.calls = old;
    const file = join(f.base, "ai", result.pairs[0].id, "trace.json");
    const original = readFileSync(file, "utf8");
    const altered = JSON.parse(original);
    const high = altered.games[3].decisions[0];
    assert.deepEqual(high.queries, ["E1", "T1"]);
    high.queries[0] = "T2";
    writeFileSync(file, JSON.stringify(altered));
    assert.throws(() => levelReview(db, result, f.base), /tool_result_changed/);
    writeFileSync(file, original);
  } finally {
    db.close();
  }
  for (const row of result.pairs) {
    assert.ok(row.passed && row.requests === row.cap);
    assert.equal(row.matchedInputs, 3);
    assert.deepEqual(row.verified.slice(1).map((g) => [g.variant, g.usage.calls, g.usage.tools]), [
      ["low", 3, 0],
      ["medium", 5, 2],
      ["high", 9, 6],
    ]);
    assert.ok(row.verified.every((g) => g.changed === g.usage.calls && g.usage.totalTokens === null));
    const trace = readFileSync(join(f.base, "ai", row.id, "trace.json"), "utf8");
    assert.doesNotMatch(trace, /@fixture|采信 |存疑 /);
    const [mixed, ...groups] = JSON.parse(trace).games;
    assert.equal(mixed.decisions.length, row.cap - 21);
    assert.ok(groups[2].decisions.some((d) => d.noted));
    for (const d of groups[2].decisions) {
      assert.equal(new Set(d.queries).size, 2);
    }
  }
});

test("CLI 只接受固定案件和有界批数，控制命令不能改计划", () => {
  assert.equal(planFor(["open"]).batches, 0);
  assert.equal(planFor(["auto"]).batches, 1);
  assert.deepEqual(planFor(["open", "--case", "both", "--batches", "2"]).ids, [
    "last-vote",
    "empty-stage",
  ]);
  for (
    const args of [
      ["auto", "--minutes", "0"],
      ["auto", "--minutes", "1441"],
      ["open", "--case", "constructor"],
      ["auto", "--batches", "10000"],
      ["open", "--batches", "1", "--batches", "2"],
      ["run", "1111111111111111", "--case", "empty-stage"],
      ["auto", "--password", "stub"],
      ["open", "--study", "other"],
      ["open", "--source", "2222222222222222"],
      ["auto", "--study", "lookup"],
      ["auto", "--study", "lookup", "--source", "../x"],
      ["open", "--study", "lookup", "--source", "1111111111111111", "--case", "empty-stage"],
      ["auto", "--study", "context"],
      ["auto", "--study", "context", "--source", "../x"],
      ["open", "--study", "context", "--source", "1111111111111111", "--case", "last-vote"],
      ["open", "--study", "xiaoman", "--case", "both"],
      ["auto", "--study", "xiaoman", "--case", "empty-stage"],
      ["run", "1111111111111111", "--study", "xiaoman"],
      ["run", "../x"],
      ["auto", "--model", "x"],
      ["auto", "--exec", "file"],
    ]
  ) {
    assert.throws(() => planFor(args));
  }
});

test("小满四场独立对照，首席拿底片，重用开场只算一次，按需可以直接决定或查证", async (t) => {
  for (const always of [false, true]) {
    const f = fixture(t, ["auto", "--study", "xiaoman"]);
    const send = f.conn.session.chat;
    const charged = new Set(), keys = new Set();
    let optional = 0, fixed = 0;
    f.conn.session.chat = async (q, stop) => {
      const prompt = JSON.stringify(q.messages);
      if (q.tools?.length) {
        assert.deepEqual(q.tools.map((t) => t.name), ["read_evidence"]);
        if (prompt.includes("可自行决定是否调用")) optional++;
        else {
          assert.match(prompt, /第一步先调用/);
          fixed++;
        }
      }
      assert.ok(!keys.has(q.idempotency_key));
      keys.add(q.idempotency_key);
      const reply = await send(always ? { ...q, messages: [] } : q, stop);
      const content = reply.message.content[0];
      if (content.type === "text" && prompt.includes("独自调查")) {
        content.text = JSON.stringify({ ...JSON.parse(content.text), move: "M9", line: "" });
      } else if (
        content.type === "text" && prompt.includes("最后一次公开对质") &&
        prompt.includes("向全场出示") && prompt.includes("冲印柜留底") &&
        prompt.includes("read_evidence")
      ) {
        content.text = JSON.stringify({ ...JSON.parse(content.text), move: "M6", line: "" });
      }
      return { ...reply, usage: { total_tokens: 10 } };
    };
    f.conn.session.bill = (ids) => {
      for (const k of ids) {
        assert.ok(keys.has(k) && !charged.has(k));
        charged.add(k);
      }
      return Promise.resolve({ events: ids.length, credit: "0" });
    };
    const closed = await f.run();
    const { id } = await f.ready;
    assert.deepEqual([closed.loggedOut, closed.completed, closed.reservedModelRequests], [true, 1, 71]);
    assert.deepEqual([f.state.login, f.state.refresh, f.state.close, f.state.calls], [
      1,
      1,
      1,
      always ? 71 : 64,
    ]);
    assert.deepEqual([fixed, optional], [7, 7]);
    assert.deepEqual(charged, keys);
    const [p] = f.result(id, "-results").pairs;
    assert.ok(p.passed);
    const v = p.verified;
    assert.deepEqual(v.map((g) => g.variant), ["mixed", "on-demand", "first", "on-demand-first"]);
    assert.deepEqual(v.map((g) => g.usage.local), [0, 3, 4, 4]);
    assert.deepEqual(v.map((g) => g.xiaomanAfterOpening.tools), always ? [3, 3, 3, 3] : [3, 0, 3, 0]);
    assert.deepEqual(
      v.map((g) => g.afterOpening.requests),
      always ? [16, 16, 16, 16] : [16, 13, 16, 13],
    );
    assert.deepEqual(v.map((g) => g.evidenceAudit.investigationChoices), [0, 0, 1, 1]);
    assert.deepEqual(v.map((g) => g.xiaomanActions[1]), [
      "speak",
      "speak",
      "investigate",
      "investigate",
    ]);
    assert.equal(v[2].xiaomanActions[2], "publish");
    assert.ok(v[2].evidenceAudit.distinct >= 2);
    assert.equal(p.adopted, 57);
    assert.equal(p.knownTokens, (always ? 71 : 64) * 10);
    assert.equal(v[1].warnings.includes("no_tool_observed"), false);
    const report = readFileSync(p.report, "utf8");
    assert.match(report, /从调查到密投/);
    assert.match(report, always ? /120 → 120 Token/ : /120 → 60 Token/);
    assert.equal(report.match(/xiaoman\.html#/g).length, 12);
    assert.doesNotMatch(JSON.stringify(p), /模拟台词|前厅留影相纸/);
  }
});

test("五组查证实验只读原局，定向参数经 SDK 传递，计入续答与缺失回执", async (t) => {
  const previous = fixture(t, ["auto", "--study", "player", "--case", "both"]);
  await previous.run();
  const sourceId = (await previous.ready).id;
  const file = join(previous.base, "database.sqlite");
  const snapshot = sources(previous.base, file, sourceId);
  const args = ["auto", "--study", "lookup", "--source", sourceId];
  assert.throws(() => fixture(t, args));
  const f = fixture(t, args, snapshot);
  const send = f.conn.session.chat;
  let scoped = 0, queries = 0;
  const keys = new Set();
  f.conn.session.chat = async (q, stop) => {
    assert.ok(!keys.has(q.idempotency_key));
    keys.add(q.idempotency_key);
    const response = await send(q, stop);
    if (q.tools?.length) {
      const spec = q.tools[0].args_json_schema;
      const choices = spec.properties?.query?.enum;
      if (choices) {
        assert.deepEqual(spec.required, ["query"]);
        assert.equal(spec.additionalProperties, false);
        const key = choices[scoped++ % choices.length];
        response.message.content[0].args = { query: key };
      }
      queries++;
    }
    response.usage = { input_tokens: 6, output_tokens: 2, total_tokens: 8 };
    return response;
  };
  const end = await f.run();
  const history = f.result((await f.ready).id, "-results");
  assert.deepEqual([
    end.reservedModelRequests,
    end.completed,
    end.loggedOut,
    queries,
    scoped,
    keys.size,
  ], [140, 1, true, 70, 28, 140]);
  assert.deepEqual(history.pairs.map((r) => [r.passed, r.adopted, r.tools, r.requests]), [[
    true,
    50,
    50,
    100,
  ], [true, 20, 20, 40]]);
  assert.ok(!existsSync(join(f.base, "database.sqlite")) && !existsSync(join(f.base, "replays")));
  assert.deepEqual(sources(previous.base, file, sourceId), snapshot);
  const groups = history.pairs.flatMap((row) =>
    JSON.parse(readFileSync(join(f.base, "ai", row.id, "trace.json"), "utf8")).groups
  );
  const stats = lookupStats(groups);
  assert.equal(stats.length, 5);
  assert.ok(stats.every((m) => m.credit == null));
  const priced = structuredClone(groups);
  for (const g of priced) g.billing = { events: g.decisions.length * 2, credit: "0" };
  assert.equal(lookupStats(priced)[0].credit, "0 + 0");
  priced[0].billing.events--;
  assert.equal(lookupStats(priced)[0].credit, null);
  for (const s of stats) {
    assert.deepEqual([s.firstInput, s.first, s.followup, s.totalTokens, s.same], [
      84,
      112,
      112,
      224,
      14,
    ]);
    assert.equal(
      s.rows.filter((d, i) => d.rank < stats[(stats.indexOf(s) + 1) % 5].rows[i].rank).length,
      7,
    );
  }
  assert.ok(stats[3].returned < stats[1].returned && stats[4].returned < stats[2].returned);
  const [left, right] = structuredClone([stats[1], stats[3]]);
  const both = lookupBreakdown(left, right);
  assert.deepEqual([both.shared, both.stopped, both.started], [14, 0, 0]);
  assert.deepEqual(both.costs.map((m) => [m.followup, m.total]), [[112, 224], [112, 224]]);
  assert.ok(both.costs[0].returned > both.costs[1].returned);
  for (const [m, i] of [[left, 0], [right, 1], [right, 2]]) {
    m.tools--;
    m.rows[i].tools = 0;
    m.rows[i].calls.pop();
  }
  const partial = lookupBreakdown(left, right);
  assert.deepEqual([partial.shared, partial.stopped, partial.started], [11, 2, 1]);
  assert.equal(partial.costs[0].followup, 88);
  delete right.rows[3].calls[1].totalTokens;
  assert.equal(lookupBreakdown(left, right).costs[1].followup, null);
  const original = new Archive(file, { readOnly: true });
  try {
    const summary = contextReview(history, snapshot, f.base, original);
    assert.match(summary, /14 个相同局面/);
    assert.match(summary, /个可选查询/);
    assert.doesNotMatch(summary, /模拟台词|director\.html/);
  } finally {
    original.close();
  }
  const bad = structuredClone(groups);
  delete bad[0].decisions[0].calls[1].totalTokens;
  assert.equal(lookupStats(bad)[0].followup, null);
  bad[3].decisions[0].rank = bad[0].decisions[0].rank;
  assert.throws(() => lookupStats(bad));
});

test("只从已结束的两案试玩重演。两条后续落库，十四组同局面对照隔离，续答全部计入", async (t) => {
  const previous = fixture(t, ["auto", "--study", "player", "--case", "both"]);
  await previous.run();
  const sourceId = (await previous.ready).id;
  const file = join(previous.base, "database.sqlite");
  const snapshot = sources(previous.base, file, sourceId);
  const args = ["auto", "--study", "context", "--source", sourceId];
  assert.throws(() => fixture(t, args));
  assert.throws(() => fixture(t, args, { ...snapshot, grant: "0000000000000000" }));
  const f = fixture(t, args, snapshot);
  const chat = f.conn.session.chat;
  const keys = new Set();
  f.conn.session.chat = async (q, signal) => {
    assert.ok(!keys.has(q.idempotency_key));
    keys.add(q.idempotency_key);
    const r = await chat(q, signal);
    r.usage = { input_tokens: 7, output_tokens: 2, total_tokens: 9 };
    return r;
  };
  const end = await f.run();
  assert.deepEqual([end.reservedModelRequests, end.completed, end.loggedOut, keys.size], [
    76,
    1,
    true,
    76,
  ]);
  const { id } = await f.ready;
  const history = f.result(id, "-results");
  assert.equal(history.source, sourceId);
  assert.deepEqual(
    history.pairs.map((r) => [r.passed, r.adopted, r.requests, r.tools, r.knownTokens]),
    [[true, 34, 60, 26, 540], [true, 8, 16, 8, 144]],
  );
  assert.throws(() => sources(f.base, join(f.base, "database.sqlite"), id));
  assert.deepEqual(sources(previous.base, file, sourceId), snapshot);
  const traces = history.pairs.map((row) =>
    JSON.parse(readFileSync(join(f.base, "ai", row.id, "trace.json"), "utf8"))
  );
  const all = traces.flatMap((t) => t.groups);
  const totals = pairedStats(all);
  assert.deepEqual([
    totals.full.firstInput,
    totals.full.firstTokens,
    totals.full.followup,
    totals.compact.totalTokens,
    totals.same,
  ], [98, 126, 126, 252, 14]);
  const change = structuredClone(all);
  const short = change.find((g) => g.variant === "compact").decisions;
  short[0].calls.pop();
  short[0].tools = 0;
  assert.deepEqual([pairedStats(change).cheaper, pairedStats(change).skipped], [1, 1]);
  assert.deepEqual(pairedStats(change).byLookup, [
    { label: "仅完整组查证", pairs: 1, full: 18, compact: 9 },
    { label: "两组都查证", pairs: 13, full: 234, compact: 234 },
  ]);
  delete short[0].calls[0].totalTokens;
  assert.equal(pairedStats(change).byLookup[0].compact, null);
  assert.equal(pairedStats(change).cheaper, null);
  short[0].baseHash = "stale";
  assert.throws(() => pairedStats(change));
  const [show, seal] = traces[0].groups;
  assert.equal(show.prefix, seal.prefix);
  assert.deepEqual(show.parent, seal.parent);
  assert.equal(show.parent.gameId, snapshot.seeds.show.id);
  assert.notEqual(show.id, seal.id);
  const db = new Archive(join(f.base, "database.sqlite"), { readOnly: true });
  try {
    assert.equal(db.list("trial").length, 2);
    const summary = contextReview(history, snapshot, f.base, db);
    assert.match(summary, /14 对独立决策/);
    assert.match(summary, /原始三场的 14 个决策点/);
    assert.match(summary, /合成回执/);
    assert.doesNotMatch(summary, /director\.html|模拟台词/);
    const bad = structuredClone(history);
    bad.pairs[1].verified[1].usage.calls++;
    assert.throws(() => contextReview(bad, snapshot, f.base, db));
    for (const branch of [show, seal]) {
      const run = db.load(branch.id);
      assert.equal(run.game.revision, 21);
      assert.equal(
        run.log.filter((r) => r.event.kind === "action")[12].event.action.kind,
        branch === show ? "publish" : "pass",
      );
      assert.equal(branch.decisions.length, 7);
      assert.deepEqual(readdirSync(join(f.base, "replays", branch.id)).sort(), [
        "index.html",
        "public.html",
        "xiaoman.html",
      ]);
    }
  } finally {
    db.close();
  }
  for (const [index, trace] of traces.entries()) {
    const [f, c] = trace.groups.slice(-2);
    assert.equal(f.decisions.length, index ? 4 : 10);
    assert.equal(f.decisions.length, c.decisions.length);
    const [first, second] = history.pairs[index].verified.slice(-2);
    assert.equal(first.firstTokens, second.firstTokens);
    assert.equal(first.firstTokens * 2, second.usage.totalTokens);
    for (const [i, d] of f.decisions.entries()) {
      const other = c.decisions[i];
      assert.equal(d.inputHash, other.baseHash);
      assert.notEqual(d.inputHash, other.inputHash);
      assert.equal(d.toolResultHash, other.toolResultHash);
      assert.equal(d.choice, other.choice);
      assert.deepEqual([d.rank, other.rank], [i % 2, 1 - i % 2]);
      assert.equal(d.revision, other.revision);
      assert.equal(d.seat, other.seat);
      assert.equal(d.driver, "xllm");
    }
  }
});

test("真人入座的固定输入只向三席派发推理，两案限 64 次，导出物仅含本人及观众", async (t) => {
  const f = fixture(t, ["auto", "--study", "player", "--case", "both"]);
  const chat = f.conn.session.chat;
  f.conn.session.chat = async (...args) => {
    const reply = await chat(...args);
    const content = reply.message.content[0];
    if (content.type === "text") {
      const answer = JSON.parse(content.text);
      if (answer.line) content.text = JSON.stringify({ ...answer, cite: "E1" });
    }
    return reply;
  };
  const closed = await f.run();
  const { id } = await f.ready;
  assert.deepEqual([closed.reservedModelRequests, closed.completed, closed.loggedOut, f.state.calls], [
    64,
    1,
    true,
    64,
  ]);
  const history = f.result(id, "-results");
  const { pairs } = history;
  const db = new Archive(join(f.base, "database.sqlite"), { readOnly: true });
  try {
    const report = playerReview(db, history, f.base);
    assert.match(report, /固定输入代演一席/);
    assert.match(report, /17 次工具调用/);
    assert.match(report, /36 次原话或物证引用/);
    assert.match(report, /公开物证足以唯一定位/);
    assert.match(report, /单看公开物证仍有 4 名人选/);
    assert.equal(report.match(/public\.html">观众漫画/g).length, 3);
    assert.doesNotMatch(report, /模拟台词|director\.html/);
    const bad = structuredClone(history);
    bad.pairs[0].verified[0].usage.calls++;
    assert.throws(() => playerReview(db, bad, f.base));
  } finally {
    db.close();
  }
  assert.deepEqual(pairs.map((r) => [r.study, r.passed, r.adopted, r.requests, r.tools]), [[
    "player",
    true,
    32,
    44,
    12,
  ], ["player", true, 15, 20, 5]]);
  assert.deepEqual(pairs.flatMap((r) => r.verified.map((v) => [v.variant, v.human])), [["show", 5], [
    "seal",
    5,
  ], ["timer", 5]]);
  for (const r of pairs) {
    const role = r.caseId === "last-vote" ? "xiaoman" : "gu";
    const trace = JSON.parse(readFileSync(join(f.base, "ai", r.id, "trace.json"), "utf8"));
    for (const g of r.verified) {
      const dir = join(f.base, "replays", g.id);
      assert.deepEqual(readdirSync(dir).sort(), [role + ".html", "index.html", "public.html"].sort());
      const decisions = trace.games.find((x) => x.id === g.id).decisions;
      assert.ok(decisions.every((d) => d.seat !== role && d.source === "model"));
      assert.equal(decisions.filter((d) => d.citations === 1).length, 12);
      assert.ok(decisions.some((d) => d.driver === "xllm"));
      assert.ok(decisions.some((d) => d.driver === "aicc"));
    }
  }
});

test("自动模式单次登录连跑两批，按请求核对回执、漫画、私有文件和注销", async (t) => {
  const f = fixture(t, ["auto", "--batches", "2"]);
  const chat = f.conn.session.chat;
  f.conn.session.chat = async (...args) => ({
    ...await chat(...args),
    usage: { total_tokens: 10, input_tokens: 8, output_tokens: 2 },
  });
  f.conn.session.bill = (keys) => Promise.resolve({ events: keys.length, credit: "0.0123" });
  const closed = await f.run();
  const { id, expires } = await f.ready;
  assert.deepEqual([f.state.login, f.state.refresh, f.state.close], [1, 2, 1]);
  assert.equal(closed.completed, 2);
  assert.equal(closed.reason, "exhausted");
  assert.equal(closed.expires, expires);
  assert.equal(closed.loggedOut, true);
  assert.equal(closed.reservedModelRequests, 76);
  assert.equal(f.state.calls, 76);
  const record = f.result(id, "-results");
  assert.equal(record.pairs.length, 2);
  assert.equal(record.baseline.length, 4);
  assert.notEqual(record.pairs[0].id, record.pairs[1].id);
  for (const p of record.pairs) {
    assert.ok(p.passed);
    assert.equal(p.knownTokens, 380);
    assert.deepEqual(p.verified[1].evidenceAudit, {
      checks: 4,
      confirmed: 4,
      distinct: 1,
      repeated: 3,
      investigationChoices: 1,
      followUpTokens: 40,
    });
    assert.ok(p.verified[1].warnings.includes("unchanged_tool_result"));
    assert.deepEqual(p.verified.map((g) => g.usage.tools), [0, 4]);
    assert.equal(p.verified[1].credit, "0.0123");
    assert.match(readFileSync(p.report, "utf8"), /小满的四次选择/);
    for (const g of p.verified) {
      const views = ["public", "gu", "shenlan", "xiaoman", "wei", "director"];
      assert.ok(views.every((v) => existsSync(join(f.base, "replays", g.id, v + ".html"))));
    }
  }
  const trace = JSON.parse(readFileSync(join(f.base, "ai", record.pairs[0].id, "trace.json"), "utf8"));
  const game = trace.games[1];
  const db = new Archive(join(f.base, "database.sqlite"), { readOnly: true });
  try {
    const run = db.load(game.id);
    const seat = game.decisions.filter((d) => d.seat === "xiaoman");
    assert.deepEqual(inspectSeats(run, game).picks.map((p) => p.repeat), [false, true, true, true]);
    for (const d of seat) delete d.toolResultHash;
    const legacy = inspectSeats(run, game).counts;
    assert.deepEqual([legacy.confirmed, legacy.distinct, legacy.repeated], [0, 1, 3]);
    seat[0].toolResultHash = "changed";
    assert.throws(() => inspectSeats(run, game), /tool_result_changed/);
    delete seat[0].toolResultHash;
    game.decisions[0].inputHash = "changed";
    assert.throws(() => inspectSeats(run, game), /prompt_changed/);
  } finally {
    db.close();
  }
  assert.doesNotMatch(JSON.stringify(record), /模拟台词|session_token|refresh_token|@fixture/);
  for (const ext of [".json", "-results.json"]) {
    assert.equal(statSync(join(f.base, id + ext)).mode & 0o777, 0o600);
  }
  assert.equal(existsSync(join(f.base, id + ".sock")), false);
  await assert.rejects(control(f.base, id, "run"));
});

test("只读窗口拒绝运行，check 会轮换，status 保持原截止时间并且不登录", async (t) => {
  const f = fixture(t, ["open"]);
  const done = f.run();
  const { id, expires } = await f.ready;
  const send = (cmd) => control(f.base, id, cmd);
  try {
    const { receipt } = await readGrant(id, f.base);
    assert.deepEqual([receipt.reason, receipt.expires, receipt.completed], ["active", expires, 0]);
    assert.equal((await send("run")).error, "read_only");
    assert.equal((await send("status")).maxModelRequests, 0);
    assert.equal(f.state.refresh, 0);
    assert.equal((await send("check")).ok, true);
    assert.equal((await send("status")).expires, expires);
    assert.equal(f.state.refresh, 1);
    assert.equal(f.state.calls, 0);
  } finally {
    await send("stop");
  }
  const end = await done;
  assert.equal(end.reason, "stopped");
  assert.equal(end.loggedOut, true);
  assert.equal((await readGrant(id, f.base)).receipt.loggedOut, true);
});

test("模型或 Zone 发生变化后整窗关闭，失败批不会自动重试", async (t) => {
  for (const change of ["route", "zone"]) {
    const f = fixture(t, ["open", "--batches", "2"]);
    const done = assert.rejects(f.run());
    const { id } = await f.ready;
    const route = f.conn.session.route;
    if (change === "zone") f.state.ok = false;
    else f.conn.session.route = async () => ({ ...await route(), inventory: "v3" });
    const response = await control(f.base, id, "run");
    assert.equal(response.error, change === "zone" ? "refresh" : "check");
    await done;
    const receipt = f.result(id);
    assert.equal(receipt.remaining, 1);
    assert.equal(receipt.completed, 0);
    assert.equal(receipt.loggedOut, true);
    assert.equal(f.state.calls, 0);
  }
});

test("非法动作只消耗一份模拟回执，区分整案预留上限与实际请求", async (t) => {
  const f = fixture(t, ["auto", "--case", "both", "--batches", "2"]);
  f.conn.session.chat = () =>
    Promise.resolve({
      status: "succeeded",
      message: { role: "assistant", content: [{ type: "text", text: "{}" }] },
      usage: { total_tokens: 9 },
    });
  await assert.rejects(f.run());
  const { id } = await f.ready;
  const receipt = f.result(id);
  const rows = f.result(id, "-results").pairs;
  assert.equal(receipt.reason, "failed");
  assert.equal(receipt.failure, "run");
  assert.equal(receipt.reservedModelRequests, 38);
  assert.equal(receipt.loggedOut, true);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].adopted, rows[0].requests, rows[0].knownTokens], [0, 1, 9]);
  assert.equal(rows[0].passed, false);
  assert.equal(rows[0].error, "invalid_shape");
});

test("并发请求被拒绝，stop 中断在途请求，等待结束后注销", async (t) => {
  const f = fixture(t, ["open", "--batches", "2"]);
  const entered = Promise.withResolvers();
  let aborted = false;
  f.conn.session.chat = (_q, signal) =>
    new Promise((_resolve, reject) => {
      entered.resolve();
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(Error("cancelled"));
      }, { once: true });
    });
  const done = f.run();
  const { id } = await f.ready;
  const send = (cmd) => control(f.base, id, cmd);
  const first = send("run");
  await entered.promise;
  try {
    assert.equal((await send("status")).busy, true);
    assert.equal((await send("run")).error, "busy");
    assert.equal((await send("check")).error, "busy");
  } finally {
    await send("stop");
  }
  await first;
  const end = await done;
  assert.ok(aborted);
  assert.equal(end.reason, "stopped");
  assert.equal(end.completed, 0);
  assert.equal(end.remaining, 1);
  assert.equal(f.state.close, 1);
  assert.equal(f.result(id, "-results").pairs[0].adopted, 0);
});

test("绝对截止时间在计时器触发前也受检查，超额批次不会派发", async (t) => {
  const f = fixture(t, ["open", "--minutes", "1", "--batches", "1"]);
  let now = 0;
  const g = createGrant(f.plan, f.setup.job, f.setup.session, f.controller.signal, () => now);
  now = 60001;
  assert.equal((await g.dispatch("run")).error, "closed");
  assert.equal(g.status().reason, "expired");
  assert.equal(f.state.refresh, 0);
  await f.setup.login();
  const job = { ...f.setup.job, modelRequests: 37 };
  const limited = createGrant(f.plan, job, f.setup.session, f.controller.signal);
  assert.equal((await limited.dispatch("run")).error, "budget");
  assert.equal(limited.status().reservedModelRequests, 0);
  assert.equal(f.state.calls, 0);
  await f.setup.session.close();
});

test("未能确认注销时保留失败回执并报错", async (t) => {
  const f = fixture(t, ["open"]);
  f.state.logout = false;
  const done = assert.rejects(f.run());
  const { id } = await f.ready;
  await control(f.base, id, "stop");
  await done;
  assert.equal(f.result(id).loggedOut, false);
});
