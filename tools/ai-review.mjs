import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { Archive } from "../app/engine/store.ts";
import { digest } from "../app/engine/hash.ts";
import { metrics, usage } from "../app/ai/experiment.ts";
import { facts } from "../app/engine/state.ts";
import { candidates } from "../app/domain/review.ts";
import { providerCost } from "../app/ai/report.ts";
import { contextReview, isContextStudy, sources } from "./context-trial.mjs";
import { trialNames } from "./player-trial.mjs";
import { escape } from "../app/programme.ts";
import { page } from "../app/reader/page.ts";
import { cases, inspectSeats, verifyGame } from "./ai-validation.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const n = (v) => v == null ? "未知" : v.toLocaleString("zh-CN");
const sec = (ms) => ms == null ? "未知" : (Math.round(ms / 10) / 100).toFixed(2) + " 秒";
const pct = (a, b) =>
  a && b != null ? ((b > a ? "+" : "") + ((b / a - 1) * 100).toFixed(1) + "%") : "未知";
const headers = ["全席 AICC", "小满 xLLM"];

export function collect(ids, caseId, base = ".local") {
  assert.ok(ids.length && Object.hasOwn(cases, caseId), "指定测试授权编号和案件");
  const db = new Archive(join(base, "theater.sqlite"), { readOnly: true });
  const batches = [], seen = new Set(), games = new Set();
  let pinned;
  try {
    for (const id of ids) {
      assert.match(id, /^[0-9a-f]{16}$/);
      const history = read(join(base, "test-grant", id + "-results.json"));
      assert.ok(["open", "auto"].includes(history.mode));
      const rows = history.pairs.filter((row) => !row.study && row.caseId === caseId && row.passed);
      assert.ok(rows.length, "找不到已通过的同案批次");
      for (const row of rows) {
        assert.match(row.id, uuid);
        const dir = join(base, "ai", row.id);
        const trace = read(join(dir, "trace.json"));
        assert.ok(trace.account === "user" && !trace.error && trace.id === row.id);
        assert.deepEqual(trace.games.map((g) => g.variant), ["aicc", "mixed"]);
        const scope = [history.version, trace.sdk, trace.model, trace.providerTag, trace.inventory];
        pinned ??= scope;
        assert.deepEqual(scope, pinned, "模型、应用、SDK 或路由版本不同");
        const shows = trace.games.map((g) => {
          assert.ok(uuid.test(g.id) && g.finished && !games.has(g.id), "重复或未完成的场次");
          games.add(g.id);
          const { verified, picks } = verifyGame(db, g, caseId, dir, seen);
          const counts = verified.evidenceAudit;
          assert.equal(picks.length, 4);
          return { game: g, picks, counts, verified };
        });
        batches.push({
          id: trace.id,
          date: trace.date,
          title: trace.title,
          model: trace.model,
          sdk: trace.sdk,
          shows,
        });
      }
    }
    return batches.sort((a, b) => a.date.localeCompare(b.date));
  } finally {
    db.close();
  }
}

function summary(batches) {
  const sides = headers.map((_, i) => {
    const shows = batches.map((b) => b.shows[i]);
    const all = shows.flatMap((r) => r.game.decisions);
    const extra = shows.map((s) => s.counts.followUpTokens);
    return {
      all: metrics(all),
      seat: metrics(all.filter((d) => d.seat === "xiaoman")),
      solved: shows.filter((s) => s.game.outcome === "solved").length,
      seconds: shows.reduce((sum, s) => sum + s.game.seconds, 0),
      second: extra.every((v) => v != null) ? extra.reduce((x, y) => x + y, 0) : null,
      repeat: shows.reduce((sum, s) => sum + s.counts.repeated, 0),
      credit: shows.map((s) => escape(s.verified.credit ?? "未知")).join("、"),
      cost: shows.map((s) => escape(s.verified.providerCost ?? "未知")).join("、"),
    };
  });
  const [left, right] = sides;
  const row = (label, get) =>
    `<tr><th>${label}</th>${sides.map((v) => "<td>" + get(v) + "</td>").join("")}</tr>`;
  return `<div class="shelf numbers">
  <div class="ticket"><small>整场 Token 变化</small><h2>${
    pct(left.all.totalTokens, right.all.totalTokens)
  }</h2><p>${n(left.all.totalTokens)} → ${n(right.all.totalTokens)}</p></div>
  <div class="ticket"><small>小满一席 Token 变化</small><h2>${
    pct(left.seat.totalTokens, right.seat.totalTokens)
  }</h2><p>${n(left.seat.totalTokens)} → ${n(right.seat.totalTokens)}</p></div>
 </div>
 <table class="compare"><thead><tr><th>每组 ${batches.length} 场</th><th>全席 AICC</th><th>小满 xLLM</th></tr></thead><tbody>
 ${row("查明案件", (s) => s.solved + " / " + batches.length)}
 ${row("总用时", (s) => s.seconds.toFixed(2) + " 秒")}
 ${row("推理请求", (s) => s.all.requests + " 次")}
 ${row("小满决策中位", (s) => sec(s.seat.medianMs))}
 ${row("小满查证", (s) => s.seat.tools + " 次，重复 " + s.repeat + " 次")}
 ${row("查证后再推理", (s) => n(s.second) + " Token")}
 ${row("逐场 Credit", (s) => s.credit)}
 ${row("逐场供应商成本", (s) => s.cost)}
 </tbody></table>`;
}

function section(batch, i) {
  const [a, b] = batch.shows;
  const match = a.picks.filter((p, j) => p.input === b.picks[j].input).length;
  return `<section id="pair-${i}">
  <div class="tools"><h2>第 ${
    i + 1
  } 批</h2><a href="./${batch.id}/index.html">本批用量和漫画 ↗</a></div>
  <p>${escape(batch.date.slice(0, 19).replace("T", " "))} UTC　·　小满 ${match} / 4 次基础输入相同</p>
  <div class="shelf">${
    batch.shows.map(({ game: g, picks, counts, verified: v }, k) => {
      const exposure = counts.checks
        ? (counts.confirmed === counts.checks ? "工具摘要已核对" : "按当时可见证物重建")
        : "单轮决策";
      return `<article class="ticket"><small>${headers[k]}　·　${
        g.outcome === "solved" ? "查明" : g.outcome === "mistaken" ? "误判" : "未通过"
      }</small>
     <h2>${escape(g.tally)} · 小满${
        g.xiaomanVote === "反对" || g.xiaomanVote === "弃权"
          ? g.xiaomanVote
          : "投给" + escape(g.xiaomanVote)
      }</h2>
     <p>整场 ${n(v.usage.totalTokens)} Token　·　${g.seconds.toFixed(2)} 秒<br>小满 ${
        n(v.xiaoman.totalTokens)
      } Token　·　${sec(v.xiaoman.medianMs)} / 次（中位数）</p>
     <p>调查时可直接取证 ${counts.investigationChoices} 项　·　${exposure}</p>
     ${
        picks.map((p, j) =>
          `<a class="moment" href="../replays/${g.id}/xiaoman.html#${p.eventId}"><small>${
            ["开幕", "调查", "对质", "密投"][j]
          } · ${a.picks[j].input === b.picks[j].input ? "同基础输入" : "已分叉"} · ${
            n(p.tokens)
          } Token · ${sec(p.ms)} ↗</small>
     <div>${escape(p.caption)}</div><span>已见　${escape(p.docs.join("、") || "无证物")}${
            p.repeat ? "　·　本场已查过相同内容" : ""
          }</span></a>`
        ).join("")
      }
    </article>`;
    }).join("")
  }</div></section>`;
}

export function render(batches) {
  const { title, model, sdk } = batches[0];
  return page(
    "小满的选择",
    "实测复盘 · 含密票",
    `
 <style>.numbers{margin:20px 0 8px}.numbers h2{font-size:32px}.numbers .ticket p{margin-bottom:0}section{margin:26px 0}
 .moment{display:block;border-top:1px solid #bdaf8366;padding:12px 0}.moment div{font:18px/1.65 var(--serif);margin:6px 0}
 .moment span,section>p,footer{color:var(--faint);font-size:14px}.moment:hover div{color:var(--gold)}
 section>p{margin:10px 0 16px}.compare{table-layout:fixed}.compare th{white-space:normal}main{overflow-wrap:anywhere}
 </style>
 <div class="ribbon"><h1>${escape(title)}</h1><span class="view">小满的选择</span></div>
 <p>${batches.length} 批 · ${batches.length * 2} 场　/　${escape(model)}　/　SDK ${escape(sdk)}</p>
 ${summary(batches)}
 <p>点击小满的台词或选票进入当时那一格。xLLM 提示要求先查证，再做决定。工具只能核对她已经见过的证物。后续情节有分叉，不能把结局差异单独归因于工具。</p>
 ${batches.map(section).join("")}
 <footer>重复按每场内相同的工具返回内容计算。旧场次从存档复原，先核对基础提示摘要，新场次另核对工具摘要。Credit 是账户扣费。供应商成本单独核对，缺少完整报价时记为未知。此页含角色隐私和剧透，请勿公开分享。</footer>`,
  );
}

export function playerReview(db, history, base = ".local") {
  assert.equal(history.study, "player");
  assert.ok(history.pairs.length);
  const seen = new Set(), games = new Set(), all = [], shows = [];
  const driverName = (d) => d.driver === "xllm" ? "xLLM" : "AICC";
  let free = 0;
  const table = (head, rows) =>
    `<div class="scroll"><table class="compare"><thead><tr>${
      head.map((h) => "<th>" + h + "</th>").join("")
    }</tr></thead><tbody>${
      rows.map((r) => "<tr>" + r.map((x) => "<td>" + x + "</td>").join("") + "</tr>").join("")
    }</tbody></table></div>`;
  const actors = (decisions, by) =>
    [...new Set(decisions.map(by))].map((label) => {
      const group = decisions.filter((d) => by(d) === label);
      const m = metrics(group);
      return [
        escape(label),
        m.adopted,
        m.requests,
        n(m.totalTokens),
        n(m.totalTokens === null ? null : Math.round(m.totalTokens / m.adopted)),
        sec(m.medianMs),
        m.citations,
        m.tools,
      ];
    });
  const labels = ["决策", "请求", "Token", "每步 Token", "中位耗时", "引用", "工具"];
  for (const row of history.pairs) {
    assert.ok(row.study === "player" && row.passed && uuid.test(row.id));
    const dir = join(base, "ai", row.id);
    const trace = read(join(dir, "trace.json"));
    for (const k of ["model", "providerTag", "sdk", "account"]) {
      assert.equal(trace[k], history.route[k]);
    }
    assert.equal(trace.study, history.study);
    assert.equal(trace.caseId, row.caseId);
    assert.deepEqual(
      trace.games.map((g) => g.variant),
      row.caseId === "last-vote" ? ["show", "seal"] : ["timer"],
    );
    assert.equal(row.verified.length, trace.games.length);
    const before = all.length;
    for (const [i, game] of trace.games.entries()) {
      const v = row.verified[i];
      assert.ok(uuid.test(game.id) && game.id === v.id && v.variant === game.variant);
      assert.ok(!games.has(game.id));
      games.add(game.id);
      const run = db.load(game.id), { seat } = trace;
      assert.equal(seat, row.caseId === "last-vote" ? "xiaoman" : "gu");
      assert.equal(run.play.participation.seat, seat);
      assert.equal(run.game.phase, "closed");
      assert.equal(run.game.mystery.id, row.caseId);
      const events = run.log.filter((r) => r.event.kind === "action");
      const steps = events.filter((r) => r.event.actor !== seat);
      assert.equal(events.length - steps.length, 5);
      assert.equal(v.human, 5);
      assert.equal(steps.length, game.decisions.length);
      const cast = run.play.troupe.cast;
      const lead = cast.find((c) => run.game.seats[c.id].kind === "xllm");
      const { counts } = inspectSeats(run, game, lead.id);
      assert.equal(counts.confirmed, metrics(game.decisions).tools);
      for (const [j, d] of game.decisions.entries()) {
        const { event: e, frame } = steps[j];
        assert.deepEqual([
          d.gameId,
          d.seat,
          d.acceptedEventId,
          d.requestId,
          d.action,
          d.phase,
          d.driver,
          d.revision,
        ], [
          game.id,
          e.actor,
          e.eventId,
          e.requestId,
          e.action.kind,
          frame.phase,
          run.game.seats[e.actor].kind,
          events.indexOf(steps[j]),
        ]);
        assert.ok(
          d.source === "model" && !d.error && !d.rejectedTools && !d.late &&
            d.calls.length === 1 + d.tools,
        );
        for (const c of d.calls) {
          assert.ok(!c.error && !c.late);
          if (c.taskId) {
            assert.ok(!seen.has(c.taskId));
            seen.add(c.taskId);
          }
          if (c.model) assert.equal(c.model, trace.model);
          if (c.providerTag) assert.equal(c.providerTag, trace.providerTag);
        }
        if (e.action.kind === "speak") {
          const count = e.action.references.length;
          if (d.citations != null) assert.equal(d.citations, count);
          d.citations = count;
        }
        all.push(d);
      }
      const m = metrics(game.decisions);
      assert.deepEqual(
        read(join(dir, game.variant + ".json")),
        JSON.parse(JSON.stringify(usage(game))),
      );
      assert.deepEqual([m.requests, m.totalTokens, m.tools, m.adopted], [
        v.usage.calls,
        v.usage.totalTokens,
        v.usage.tools,
        v.usage.adopted,
      ]);
      const { disclosed, ids, deals } = facts(run);
      const proof = candidates(ids, run.play.story.evidence.filter((e) => disclosed.has(e.id)));
      const supported = proof.length === 1 && proof[0] === run.play.story.truth.responsible;
      const tally = run.log.find((r) => r.event.kind === "tally").frame;
      const result = run.log.find((r) => r.event.kind === "reveal").frame;
      const root = "../replays/" + game.id + "/";
      const reveal = events.filter((r) => r.event.action.kind === "publish").map(({ event, frame }) =>
        `<a href="${root}public.html#${event.eventId}">${escape(frame.title)} · ${
          escape(frame.caption)
        } ↗</a>`
      ).join("　");
      const promises = [...deals.values()];
      const credit = game.billing?.events === m.requests ? game.billing.credit : null;
      assert.equal(credit ?? null, v.credit);
      if (game.billing?.events === m.requests) free += game.billing.creditStatuses?.free ?? 0;
      const label = (d) => cast.find((c) => c.id === d.seat).name + " · " + driverName(d);
      const evidence = supported
        ? "公开物证足以唯一定位"
        : "单看公开物证仍有 " + proof.length + " 名人选";
      const kept = promises.filter((d) => d.status === "kept").length,
        broken = promises.filter((d) => d.status === "broken").length;
      const title = escape(run.play.story.opening.title) + " · " + trialNames[game.variant];
      shows.push({
        title,
        seconds: game.seconds,
        m,
        credit,
        html: `<section><h2>${title}</h2><p>${escape(result.title)}　·　${
          escape(tally.caption)
        }　·　${evidence}</p>
      <div class="strip">${reveal || "未出示新物证"}</div>
      <p>${
          promises.length
            ? "保密提议 " + promises.length + " 次，守约 " + kept + " 次，违约 " + broken + " 次。"
            : ""
        }${escape(cast.find((c) => c.id === seat).name)}由固定输入代演，共 5 步。</p>
      ${table(["角色", ...labels], actors(game.decisions, label))}
      <small>输入 ${n(m.inputTokens)}　/　输出 ${n(m.outputTokens)}　·　供应商成本 ${
          escape(providerCost(game.billing, m) ?? "未知")
        }</small>
      <div class="strip"><a href="${root}${seat}.html">入座漫画 ↗</a><a href="${root}public.html">观众漫画 ↗</a></div></section>`,
      });
    }
    assert.equal(metrics(all.slice(before)).requests, row.requests);
  }
  const m = metrics(all);
  return page(
    "三席同台",
    "实测复盘 · 含剧透",
    `<style>
  .scroll{overflow:auto}.compare td,.compare th{white-space:nowrap;padding-right:16px}.compare{margin:10px 0}
  section{margin-top:24px;border-top:1px solid var(--line);padding-top:18px}
  section h2,small{color:var(--gold)}p{margin:10px 0} .strip{flex-wrap:wrap} .strip a{overflow-wrap:anywhere}
  </style><div class="ribbon"><h1>三席同台</h1><span class="view">${shows.length} 场 · ${m.adopted} 次决策</span></div>
  <p>${escape(history.route.model)}　/　SDK ${
      escape(history.route.sdk)
    }　·　固定输入代演一席，三席走模型。</p>
  ${
      table(
        ["场次", "耗时", "请求", "输入", "输出", "合计 Token", "Credit"],
        shows.map(
          (s) => [
            s.title,
            sec(s.seconds * 1000),
            s.m.requests,
            n(s.m.inputTokens),
            n(s.m.outputTokens),
            n(s.m.totalTokens),
            escape(s.credit ?? "未知"),
          ],
        ),
      )
    }
  <p>合计 ${n(m.totalTokens)} Token　·　${m.citations} 次原话或物证引用　·　${m.tools} 次工具调用</p>
  ${
      free
        ? "<small>账单中 " + free + " / " + m.requests +
          " 次请求标记为免费。供应商实际成本单独列在每场下方。</small>"
        : ""
    }
  ${table(["模式", ...labels], actors(all, driverName))}
  <p>角色与轮次不同，不能单凭均值判断模式优劣。各场独立开局。下方只根据投票前公开的物证推导候选人，未采用角色陈述和私人物证。</p>
  ${shows.map((s) => s.html).join("")}`,
  );
}

function renderStudy(ids, study) {
  assert.equal(ids.length, 1);
  assert.match(ids[0], /^[0-9a-f]{16}$/);
  const path = join(".local", "test-grant", ids[0]);
  const end = read(path + ".json"), history = read(path + "-results.json");
  const demo = end.mode === "demo" && isContextStudy(study);
  assert.ok(end.mode === history.mode && end.reason === "exhausted" && history.study === study);
  assert.ok(
    demo
      ? history.route.account === "test"
      : ["open", "auto"].includes(end.mode) && end.loggedOut && history.route.account === "user",
  );
  assert.equal(history.pairs.length, end.completed * history.cases.length);
  const db = demo ? null : new Archive(".local/theater.sqlite", { readOnly: true });
  try {
    if (isContextStudy(study)) {
      const source = sources(".local/test-grant", ".local/theater.sqlite", history.source, study);
      return contextReview(history, source, demo ? ".local/grant-demo" : ".local", db);
    }
    return playerReview(db, history);
  } finally {
    db?.close();
  }
}

if (import.meta.main) {
  const [caseId, ...ids] = process.argv.slice(2);
  try {
    const batches = (caseId === "player" || isContextStudy(caseId)) ? null : collect(ids, caseId);
    const data = batches ? render(batches) : renderStudy(ids, caseId);
    const key = batches ? batches.map((b) => b.id).join(",") : caseId + "/" + ids[0];
    const demo = isContextStudy(caseId) &&
      read(join(".local", "test-grant", ids[0] + ".json")).mode === "demo";
    const dest = (demo ? ".local/grant-demo" : ".local") + "/ai/review-" + digest(key).slice(0, 16) +
      ".html";
    writeFileSync(dest, data, { mode: 0o600 });
    console.log(dest);
  } catch {
    console.error(
      "复盘未通过，请检查案件、授权编号、版本和完整存档。用法　node tools/ai-review.mjs lookup <授权编号>、context <授权编号>、player <授权编号> 或 last-vote <授权编号> [更多编号]",
    );
    process.exitCode = 1;
  }
}
