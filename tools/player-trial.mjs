import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../../buckyos-app-cookbook/tools/ai-usage/index.mjs";
import { castGame, partner, perspective, submit } from "../app/play/game.ts";
import { metrics, usage } from "../app/ai/experiment.ts";
import { limits, modelInfo } from "../app/ai/models.ts";
import { digest } from "../app/engine/hash.ts";
import { facts } from "../app/engine/state.ts";
import { replay } from "../app/engine/play.ts";
import { page, views } from "../app/reader/page.ts";
import { exportRun } from "./rehearse.ts";

export const trialNames = { show: "公开底片", seal: "保留底片", timer: "倒推时间" };

function choose(s, variant) {
  const stage = variant === "timer";
  let kind = "speak",
    line = stage ? "请各位按值机时间核对，钟声究竟从哪里来？" : "底联背面有存片号。铃响时，谁在前厅？",
    cite = "无";
  if (s.phase === "investigation") {
    if (s.round === 1 || stage) kind = "investigate";
    else {
      line = "师父，铃响的时候您在什么地方？";
      cite = s.board.claims.find((c) => c.public && c.speaker === "沈岚").key;
    }
  } else if (s.phase === "confrontation") {
    if (variant === "seal") kind = "pass";
    else kind = "publish";
  } else if (s.phase === "ballot") kind = "vote";
  const choice = s.moves.find((m) =>
    m.kind === kind &&
    (s.phase !== "investigation" || kind !== "speak" || m.private && m.target === "shenlan") &&
    (kind !== "publish" || m.label.includes(stage ? "定时器" : "冲印柜")) &&
    (kind !== "vote" || !stage || m.label.includes("老魏"))
  );
  assert.ok(choice, "missing_fixture_action");
  return { move: choice.code, line: kind === "speak" ? line : "", cite, expression: s.expressions[0] };
}

export async function trial({ db, id, base, session, row, guard, signal, progress, save }) {
  const owner = "trial", seat = id === "last-vote" ? "xiaoman" : "gu";
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limits.batchMs)]);
  row.id = crypto.randomUUID();
  const dir = join(base, "ai", row.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  row.report = join(dir, "index.html");
  const route = await session.route();
  const record = {
    study: "player",
    caseId: id,
    seat,
    sdk: route.sdk,
    account: route.account,
    ...modelInfo(route.exact),
    games: [],
  };
  const tasks = new Set();
  for (const variant of (seat === "xiaoman" ? ["show", "seal"] : ["timer"])) {
    guard();
    let run = db.create(castGame(id, seat, "model", owner, seat, null));
    const game = { id: run.game.id, variant, decisions: [] };
    record.games.push(game);
    let human = 0;
    const start = performance.now();
    while (run.game.phase !== "closed") {
      guard();
      stop.throwIfAborted();
      const state = perspective(run, owner);
      if (state.moves) {
        if (variant === "timer" && state.phase === "ballot") {
          assert.ok(state.board.timeline.some((t) => t.at === "21:00" && t.label === "按记录倒推"));
        }
        run = submit(db, run, owner, choose(state, variant));
        human++;
      } else {
        const next = await partner(db, run, session, stop, guard);
        const d = next.trace;
        assert.ok(d.source === "model" && !d.rejectedTools && d.calls.length === 1 + d.tools);
        for (const c of d.calls) {
          if (c.taskId) {
            assert.ok(!tasks.has(c.taskId));
            tasks.add(c.taskId);
          }
        }
        run = next.run;
        game.decisions.push(d);
      }
      const m = metrics(record.games.flatMap((g) => g.decisions));
      Object.assign(row, {
        adopted: m.adopted,
        tools: m.tools,
        knownTokens: m.knownTokens,
        reported: m.reported,
      });
      save(join(dir, "trace.json"), record);
      progress(row);
    }
    game.seconds = (performance.now() - start) / 1000;
    assert.equal(human, 5);
    const loaded = db.load(run.game.id);
    assert.equal(loaded.game.revision, seat === "gu" ? 20 : 21);
    assert.equal(Object.keys(facts(loaded).votes).length, 4);
    const item = seat === "gu" ? "timer-slip" : "foyer-negative";
    assert.equal(facts(loaded).disclosed.has(item), variant !== "seal");
    assert.ok(facts(loaded).views.get(seat).has(item));
    for (const { view } of views(loaded)) replay(loaded, view);
    const m = metrics(game.decisions);
    const keys = game.decisions.flatMap((d) =>
      d.calls.map((_, i) => digest("mist-theater/" + d.requestId + "/" + i))
    );
    game.billing = await session.bill?.(keys).catch(() => undefined);
    const log = usage(game);
    const report = analyze(log);
    assert.deepEqual([report.duplicates, report.calls, report.adopted, report.totalTokens], [
      0,
      m.requests,
      loaded.game.revision - 5,
      m.totalTokens,
    ]);
    const warnings = [];
    if (m.reported !== m.requests) warnings.push("partial_usage");
    if (game.billing?.credit == null) warnings.push("credit_unconfirmed");
    if (!game.billing?.finance?.length && m.priced !== m.requests) {
      warnings.push("provider_cost_unknown");
    }
    const result = {
      id: game.id,
      variant,
      seconds: game.seconds,
      usage: report,
      human,
      credit: game.billing?.credit ?? null,
      warnings,
      outcome: loaded.log.find((r) => r.event.kind === "reveal").event.verdict.outcome,
      publicEvidence: facts(loaded).disclosed.size,
    };
    row.verified.push(result);
    save(join(dir, variant + ".json"), log);
    save(join(dir, "trace.json"), record);
    exportRun(db, loaded, join(base, "replays"));
    writeFileSync(
      row.report,
      page(
        loaded.play.story.opening.title,
        "真人席自动验收",
        '<h1 class="subheading">' + loaded.play.story.opening.title +
          "</h1><p>真人席由测试输入驱动，其他三席使用" +
          (route.account === "test" ? "合成回执" : "实际模型") +
          '。两案独立存档，视角含剧透。</p><div class="shelf">' + row.verified.map((g) =>
            '<article class="ticket"><h2>' + trialNames[g.variant] + "</h2><p>" +
            ({ solved: "查明", mistaken: "误判", undecided: "未通过" })[g.outcome] + " · 公开证物 " +
            g.publicEvidence + " 件</p><p>" + g.usage.calls + " 次请求 · " +
            (g.usage.totalTokens ?? "未知") + " Token · " + g.seconds.toFixed(1) +
            ' 秒</p><div class="strip"><a href="../../replays/' + g.id + "/" + seat +
            '.html">入座视角</a><a href="../../replays/' + g.id +
            '/public.html">观众视角</a></div></article>'
          ).join("") + "</div>",
      ),
      { mode: 0o600 },
    );
  }
  assert.equal(row.verified.reduce((n, g) => n + g.usage.calls, 0), row.requests);
  row.passed = true;
  return row;
}
