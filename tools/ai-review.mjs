import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { Archive } from "../app/engine/store.ts";
import { digest } from "../app/engine/hash.ts";
import { metrics } from "../app/ai/experiment.ts";
import { escape } from "../app/programme.ts";
import { page } from "../app/reader/page.ts";
import { cases, verifyGame } from "./ai-validation.mjs";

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

if (import.meta.main) {
  const [caseId, ...ids] = process.argv.slice(2);
  try {
    const batches = collect(ids, caseId);
    const dest = ".local/ai/review-" + digest(batches.map((b) => b.id).join(",")).slice(0, 16) +
      ".html";
    writeFileSync(dest, render(batches), { mode: 0o600 });
    console.log(dest);
  } catch {
    console.error(
      "复盘未通过，请检查案件、授权编号、版本和完整存档。用法　node tools/ai-review.mjs last-vote <授权编号> [更多编号]",
    );
    process.exitCode = 1;
  }
}
