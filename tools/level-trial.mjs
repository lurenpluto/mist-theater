import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../../buckyos-app-cookbook/tools/ai-usage/index.mjs";
import { actorPlan, levels, plans } from "../app/ai/actors.ts";
import { metrics, usage } from "../app/ai/experiment.ts";
import { limits, modelInfo } from "../app/ai/models.ts";
import { digest } from "../app/engine/hash.ts";
import { replay } from "../app/engine/play.ts";
import { Archive } from "../app/engine/store.ts";
import { castGame, partner } from "../app/play/game.ts";
import { escape } from "../app/programme.ts";
import { page, views } from "../app/reader/page.ts";
import { exportRun } from "./rehearse.ts";

export const levelNames = { mixed: "混合演出", low: "低", medium: "中", high: "高" };
const seats = { gu: "顾团长", xiaoman: "小满", wei: "老魏", shenlan: "沈岚" };
const mixedCap = { "last-vote": 25, "empty-stage": 24 };
export const levelBudget = (id) => mixedCap[id] + 17;
export { plans };

export async function preview(route) {
  const rows = [];
  for (const { level, tools, route: option } of plans) {
    const r = await route(option);
    rows.push({ level, tools, ...modelInfo(r.exact), routeMs: r.routeMs });
  }
  return rows;
}

function render(record, verified) {
  const game = record.games[0];
  const label = record.account === "test" ? "离线合成，未调用模型" : "真实推理";
  const cards = verified.map((g) =>
    `<article class="ticket"><small>${g.usage.calls} 次请求　${g.usage.tools} 次查证</small>
   <h2>${levelNames[g.variant]} · ${g.usage.totalTokens ?? "未知"} Token</h2>
   <p>决策中位 ${g.usage.decisionMs.median} ms · ${
      escape(g.credit ?? "未知")
    } Credit · 采纳 ${g.usage.adopted} 步</p>
   <p>预检与实际不同 ${g.changed} 次 · 无路由回执 ${g.unknown} 次</p>
   <p>${g.usage.models.map((m) => escape(m.model ?? "未知")).join(" / ")}</p></article>`
  ).join("");
  const points = record.games[1].decisions.map((d, i) =>
    `<article class="ticket"><small>第 ${d.revision + 1} 步</small>
  <h2>${seats[d.seat]} · ${
      ({ investigation: "调查", confrontation: "对质", ballot: "表决" })[d.phase]
    }</h2>
  ${
      record.games.slice(1).map((g) => {
        const item = g.decisions[i];
        return `<p>${levelNames[g.variant]} · ${escape(item.choice)} · ${
          metrics([item]).totalTokens ?? "未知"
        } Token</p>`;
      }).join("")
    }</article>`
  ).join("");
  return page(
    record.title,
    "演员档位对照",
    `<h1 class="subheading">${escape(record.title)} · ${label}</h1>
  <p>含剧透。全场采用混合档和阶段调度，低、中、高分别从同一组三个保存点独立决策。对照包含资料和工具的差异。模型由 AI 中心选择。</p>
  <div class="tools"><a href="../../replays/${game.id}/public.html">观众漫画</a></div>
  <div class="shelf">${cards}</div><h2>同局面选择</h2><div class="shelf">${points}</div>`,
  );
}

export async function levelTrial({ db, id, base, session, row, guard, signal, progress, save }) {
  const owner = "levels";
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limits.batchMs)]);
  const options = {
    level: "medium",
    overrides: { wei: "low", xiaoman: "high" },
    dynamic: true,
    budget: mixedCap[id],
  };
  let run = db.create(castGame(id, null, "model", owner, "xiaoman", options));
  row.id = crypto.randomUUID();
  const dir = join(base, "ai", row.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  row.report = join(dir, "index.html");
  const first = await session.route(actorPlan(run).route);
  const games = ["mixed", ...levels].map((variant) => ({ variant, decisions: [] }));
  const record = {
    study: "levels",
    title: run.play.story.opening.title,
    caseId: id,
    sdk: first.sdk,
    account: first.account,
    options,
    games,
  };
  const [mixed, ...groups] = games;
  mixed.id = run.game.id;
  const saveTrace = () => save(join(dir, "trace.json"), record);
  const tasks = new Set();
  const play = async (archive, current, game) => {
    guard();
    stop.throwIfAborted();
    const expected = actorPlan(current);
    const next = await partner(archive, current, session, stop, guard);
    const { run: after, trace: d } = next;
    const item = after.log[current.log.length];
    assert.equal(d.level, expected.level);
    assert.equal(item.actor.level, d.level);
    assert.ok(d.tools <= expected.checks && !d.rejectedTools && d.calls.length === 1 + d.tools);
    assert.equal(after.play.actors.spent, current.play.actors.spent + d.calls.length);
    for (const call of d.calls) {
      if (call.taskId) {
        assert.ok(!tasks.has(call.taskId));
        tasks.add(call.taskId);
      }
    }
    d.choice = item.frame.title;
    d.noted = !!item.actor.note;
    if (["vote", "nominate"].includes(d.action)) {
      const responsible = current.play.story.truth.responsible;
      const target = item.event.action.target;
      d.correct = d.action === "vote" && current.play.story.opening.ballot === "search"
        ? (target !== null) ===
          (current.log.find((r) => r.event.action?.kind === "nominate").event.action.target ===
            responsible)
        : target === responsible;
      d.choice = target ? seats[target] : "反对或弃权";
    }
    game.decisions.push(d);
    const m = metrics(games.flatMap((g) => g.decisions));
    Object.assign(row, {
      adopted: m.adopted,
      tools: m.tools,
      knownTokens: m.knownTokens,
      reported: m.reported,
    });
    saveTrace();
    progress(row);
    return after;
  };
  const checkpoints = [];
  while (run.game.phase !== "closed") {
    const rev = run.game.revision;
    run = await play(db, run, mixed);
    const d = mixed.decisions.at(-1);
    if (
      (d.seat === "xiaoman" && ((rev >= 8 && d.phase === "investigation") || d.phase === "ballot")) ||
      (d.seat === "gu" && d.phase === "confrontation" &&
        (id === "empty-stage" || d.action === "nominate"))
    ) {
      checkpoints.push(rev);
    }
  }
  const finished = db.load(mixed.id);
  assert.equal(checkpoints.length, 3);
  assert.equal(finished.play.actors.spent, metrics(mixed.decisions).requests);
  for (const { view } of views(finished)) replay(finished, view);
  exportRun(db, finished, join(base, "replays"));
  mixed.outcome = finished.log.find((r) => r.event.kind === "reveal").event.verdict.outcome;
  const scratch = new Archive(":memory:");
  try {
    for (const [i, rev] of checkpoints.entries()) {
      for (let j = 0; j < groups.length; j++) {
        const group = groups[(i + j) % groups.length];
        const fork = scratch.fork(db, mixed.id, rev, owner, { level: group.variant });
        assert.deepEqual(
          fork.log.map((x) => x.event.eventId),
          finished.log.slice(0, fork.log.length).map((x) => x.event.eventId),
        );
        await play(scratch, fork, group);
      }
    }
  } finally {
    scratch.close();
  }
  assert.deepEqual(db.load(mixed.id), finished);
  for (const game of games) {
    const ds = game.decisions;
    if (game !== mixed) assert.deepEqual(ds.map((d) => d.revision), checkpoints);
    const calls = ds.flatMap((d) => d.calls);
    const keys = ds.flatMap((d) =>
      d.calls.map((_, i) => digest("mist-theater/" + d.requestId + "/" + i))
    );
    game.billing = await session.bill?.(keys).catch(() => undefined);
    const log = usage(game), report = analyze(log);
    const m = metrics(ds);
    assert.deepEqual([report.duplicates, report.calls, report.adopted, report.totalTokens], [
      0,
      calls.length,
      ds.length,
      m.totalTokens,
    ]);
    const warnings = [];
    if (report.reported !== report.calls) warnings.push("partial_usage");
    if (game.billing?.credit == null) warnings.push("credit_unconfirmed");
    if (!game.billing?.financeComplete && m.priced !== m.requests) {
      warnings.push("provider_cost_unknown");
    }
    const unknown = calls.filter((c) => !c.providerTag).length;
    const changed = ds.reduce((n, d) =>
      n + d.calls.filter((c) =>
        c.providerTag &&
        (c.providerTag !== d.planned.providerTag || c.model !== d.planned.model)
      ).length, 0);
    if (unknown) warnings.push("missing_model");
    if (changed) warnings.push("route_changed");
    row.verified.push({
      id: game.id,
      variant: game.variant,
      usage: report,
      credit: game.billing?.credit ?? null,
      warnings,
      outcome: game.outcome ?? "paired",
      unknown,
      changed,
      notes: ds.filter((d) => d.noted).length,
      correct: ds.filter((d) => d.correct).length,
      questions: ds.filter((d) => d.correct !== undefined).length,
    });
    save(join(dir, game.variant + ".json"), log);
    saveTrace();
  }
  assert.equal(row.verified.reduce((n, g) => n + g.usage.calls, 0), row.requests);
  row.matchedInputs = checkpoints.length;
  writeFileSync(row.report, render(record, row.verified), { mode: 0o600 });
  row.passed = true;
  return row;
}
