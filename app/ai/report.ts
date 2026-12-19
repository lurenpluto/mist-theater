import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { type Experiment, type Match, type Measured, metrics, usage } from "./experiment.ts";
import { escape } from "../programme.ts";
import { page } from "../reader/page.ts";
import { optionalCheck, studyLabel } from "./scene.ts";

const display = (n: number | null | undefined) =>
  n === null || n === undefined ? "未知" : n.toLocaleString("zh-CN");
export function summarize(game: Match) {
  const d = game.decisions;
  return {
    all: metrics(d),
    xiaoman: metrics(d.filter((a) => a.seat === "xiaoman")),
    outcome: game.outcome,
    correctVotes: game.correctVotes,
    tally: game.tally,
    xiaomanVote: game.xiaomanVote,
    xiaomanCorrect: game.xiaomanCorrect,
    privateGoals: game.resolvedWishes,
    evidence: game.evidence,
    billing: game.billing,
  };
}
export function providerCost(bill: Match["billing"], all: ReturnType<typeof metrics>) {
  const cost =
    bill?.events === all.requests && bill.financeComplete !== false && bill.finance?.length &&
      bill.finance.every((f) => Number.isFinite(f.amount) && /^[A-Z]{3,10}$/.test(f.currency))
      ? bill.finance.map((f) => [f.currency, f.amount] as const)
      : all.priced > 0 && all.priced === all.requests
      ? Object.entries(all.knownCost)
      : [];
  return cost.length ? cost.map(([c, n]) => n.toPrecision(5) + " " + c).join("、") : null;
}

export function comparison(data: Experiment, root: string, live = false) {
  const [a, b] = data.games;
  const pair = b?.decisions.filter((t) =>
    t.seat === "xiaoman" &&
    a.decisions.some((s) => s.revision === t.revision && s.inputHash === t.inputHash)
  ).length ?? 0;
  function block(game: Match) {
    const label = data.study
      ? studyLabel(game.variant)
      : game.variant === "mixed"
      ? "小满使用 xLLM"
      : "全席 AICC";
    const { all, xiaoman } = summarize(game);
    const bill = game.billing;
    const outcome = game.outcome === "solved"
      ? "查明"
      : game.outcome === "mistaken"
      ? "误判"
      : game.finished
      ? "未通过"
      : "未完成";
    return `<article class="ticket"><small>${outcome}　/　${
      display(game.seconds)
    } 秒</small><h2>${label}</h2>
   <p>${escape(game.tally ?? "等待计票")}　·　投对 ${display(game.correctVotes)} 人　·　私愿达成 ${
      display(game.resolvedWishes)
    } 人　·　公开证物 ${display(game.evidence)} 件</p>
   <dl class="costs">
   <dt>回执模型</dt><dd>${escape(all.models.join("、") || "等候中")}</dd>
   <dt>模型决策</dt><dd>${all.adopted} / ${
      all.decisions - game.decisions.filter((d) => d.source === "local").length
    } 采纳</dd>
   <dt>推理请求</dt><dd>${all.requests} 次　·　工具 ${all.tools} 次</dd>
   <dt>总 Token</dt><dd>${display(all.totalTokens)}　·　回执 ${all.reported} / ${all.requests}</dd>
   <dt>决策中位数</dt><dd>${display(all.medianMs)} ms</dd>
   <dt>供应商成本</dt><dd>${escape(providerCost(bill, all) ?? "未知")}</dd>
   <dt>实扣 Credit</dt><dd>${escape(bill?.credit ?? "未知")}${
      bill?.creditStatuses?.free === all.requests && all.requests
        ? " · " + all.requests + " 条 free"
        : ""
    }</dd>
   <dt>小满一席</dt><dd>${display(xiaoman.totalTokens)} Token　·　${xiaoman.requests} 请求</dd>
   <dt>小满中位数</dt><dd>${display(xiaoman.medianMs)} ms</dd>
   <dt>小满的票</dt><dd>${escape(game.xiaomanVote ?? "尚未揭晓")}</dd>
   <dt>小满引用</dt><dd>${xiaoman.citations} 次公开物证</dd>
   </dl>
   ${
      game.finished || live
        ? `<div class="strip"><a href="${root}${game.id}/public.html">观众版</a><a href="${root}${game.id}/xiaoman.html">小满视角</a><a href="${root}${game.id}/director.html">导演版</a></div>`
        : ""
    }
  </article>`;
  }
  if (data.study) {
    const rows = data.games.map((g) => {
      const active = g.decisions.filter((d) => d.phase !== "opening");
      const all = metrics(active), x = metrics(active.filter((d) => d.seat === "xiaoman"));
      const link = (d: Measured) => {
        const title = ({
          investigate: "取证",
          publish: "出示",
          give: "交付",
          speak: "发言",
          pass: "沉默",
          vote: g.xiaomanVote ?? "投票",
        } as Record<string, string>)[d.action ?? ""] ?? "待定";
        return g.finished && d.acceptedEventId
          ? '<a href="' + root + g.id + "/xiaoman.html#" + d.acceptedEventId + '">' + escape(title) +
            "</a>"
          : escape(title);
      };
      return "<tr><th>" + studyLabel(g.variant).replace(" · ", "<br>") + "</th><td>" +
        display(all.totalTokens) + "<small>" + all.requests + " 次请求</small></td><td>" +
        display(x.totalTokens) + "<small>" + x.tools + " 次查证</small></td><td>" +
        display(x.medianMs) + " ms<small>" + x.citations + " 次引用</small></td><td>" +
        active.filter((d) => d.seat === "xiaoman").map(link).join(" · ") + "<small>" +
        escape(g.tally ?? "待计票") + " · " +
        (g.outcome === "solved" ? "查明" : g.finished ? "未通过" : "未完成") + "</small></td></tr>";
    });
    const m = metrics(data.games.flatMap((g) => g.decisions));
    const groups = [false, true].map((mode) => {
      const turns = data.games.filter((g) => optionalCheck(g.variant) === mode).flatMap((g) =>
        g.decisions.filter((d) => d.phase !== "opening")
      );
      return { all: metrics(turns), seat: metrics(turns.filter((d) => d.seat === "xiaoman")) };
    });
    const [fixed, optional] = groups;
    const change = (title: string, left: number | null, right: number | null) => {
      if (
        !left || right == null || data.error || data.games.length !== 4 ||
        !data.games.every((g) => g.finished)
      ) return "";
      return '<div class="ticket"><small>' + title + " · 每轮查证 → 按需查证</small><h2>" +
        ((right / left - 1) * 100).toLocaleString("zh-CN", {
          signDisplay: "exceptZero",
          maximumFractionDigits: 1,
        }) + "%</h2><p>" + display(left) + " → " + display(right) + " Token</p></div>";
    };
    const cards = change("小满", fixed.seat.totalTokens, optional.seat.totalTokens) +
      change("全席", fixed.all.totalTokens, optional.all.totalTokens);
    return page(
      "小满的四场对照",
      "AI 排演 · 含密票",
      `
    <style>main{overflow-wrap:anywhere}.compare{table-layout:fixed;margin:12px 0 0}.compare th{white-space:normal}.compare a{display:inline-block}.study{margin-top:14px}.study .ticket h2{font-size:34px}.study p{margin:0}.summary{margin:14px 0}.compare tr:nth-child(3){border-top:2px solid #b89d64}@media(max-width:650px){.compare th,.compare td{font-size:13px;padding:7px 3px}.compare small{font-size:11px}.compare thead th{padding-right:8px}.compare thead th:last-child{padding-right:0}.study .ticket{padding:10px 14px}}</style>
    <div class="ribbon"><h1>${escape(data.title)}</h1><span class="view">小满的四场对照</span></div>
    <p>${data.account === "test" ? "模拟回执，未调用真实模型" : "本机用户"}　·　${
        escape(data.model ?? "未知")
      }　·　SDK ${escape(data.sdk)}</p>
    <p>合计 ${m.requests} 次推理 · ${m.tools} 次查证 · ${
        display(m.totalTokens)
      } Token · ${m.adopted} 次新决策</p>
    <h2 class="subheading">从调查到密投</h2>
    <p>每种查证策略各两场，分别由老魏和小满先调查。比较用量时统一扣除开场。</p>
    ${cards ? '<div class="shelf study">' + cards + "</div>" : ""}
    <p class="summary">点击行动进入小满的漫画。同一策略下，两场沿用相同的开场白。耗时取小满三次决策的中位数。</p>
    <table class="compare"><thead><tr><th>查证与顺序</th><th>全席<br>Token</th><th>小满<br>Token</th><th>小满<br>耗时</th><th>调查 · 对质 · 密投</th></tr></thead><tbody>${
        rows.join("")
      }</tbody></table>
    <h2 class="subheading">四场实际用量</h2>
    <p class="summary">下方包含开场的新请求。复用的开场台词不重复计费，场次总量不能直接横比。每种条件各一场，后续情节随选择变化。</p>
    <div class="shelf">${data.games.map(block).join("")}</div>
    <p>查证只读本席已见的证物。Credit 与供应商成本分别核对。此页含剧透，请勿公开分享。</p>
    ${data.error ? "<p>批次停止 · " + escape(data.error) + "</p>" : ""}`,
    );
  }
  return page(
    "两场对照",
    "AI 排演",
    `<div class="ribbon"><h1>${escape(data.title)}</h1><span class="view">两场对照</span></div>
 <p>SDK ${escape(data.sdk)}　·　计划模型 ${escape(data.model ?? "未知")}　·　${
      data.account === "app"
        ? "应用服务"
        : data.account === "user"
        ? "本机用户"
        : "模拟回执，未调用真实模型，时间仅为本地测试耗时"
    }</p>
 <div class="shelf" style="margin:20px 0">${data.games.map(block).join("")}</div>
 ${b ? seatComparison(a, b, root, live) : ""}
 ${
      b
        ? `<p>小满有 ${pair} 次决策的基础输入完全相同。开场独立陈述，其余情节随选择分叉。两局只反映本轮表现，投票也受角色私愿影响。</p>`
        : ""
    }
 <p>Token 仅在每次请求都上报时合计。仅使用按请求号核对的完整账单计算 Credit。分享时只取观众版。</p>
 ${data.error ? "<p>批次停止 · " + escape(data.error) + "</p>" : ""}`,
  );
}
function seatComparison(a: Match, b: Match, root: string, live: boolean) {
  const actions: Record<string, string> = {
    speak: "发言",
    vote: "投票",
    publish: "公开证物",
    pass: "沉默",
    investigate: "取证",
    give: "交付",
  };
  const phases: Record<string, string> = {
    opening: "开幕",
    investigation: "调查",
    confrontation: "对质",
    ballot: "密投",
  };
  const describe = (game: Match, d: Match["decisions"][number]) => {
    const m = metrics([d]);
    const label = escape(actions[d.action ?? ""] ?? (d.source === "pending" ? "决策中" : "未采纳"));
    const link = d.acceptedEventId && (game.finished || live)
      ? `<a href="${root}${game.id}/xiaoman.html#${d.acceptedEventId}">${label}</a>`
      : label;
    return link + " · " + display(m.totalTokens) + " Token · " + display(m.medianMs) + " ms";
  };
  const steps = b.decisions.filter((d) => d.seat === "xiaoman").map((d) => {
    const before = a.decisions.find((s) => s.revision === d.revision && s.seat === d.seat);
    if (!before) return "";
    return `<tr><th>${phases[d.phase]}<small>${
      before.inputHash === d.inputHash ? "同输入" : "已分叉"
    }</small></th>
  <td>${describe(a, before)}</td><td>${describe(b, d)}<small>查证 ${d.tools} 次</small></td></tr>`;
  }).join("");
  return `<h2 class="subheading">小满的四次选择</h2><p>点击行动，在小满视角重看当时那一格。</p><table class="compare"><thead><tr><th>幕次</th><th>AICC</th><th>xLLM</th></tr></thead><tbody>${steps}</tbody></table>`;
}
export function persist(base: string, data: Experiment) {
  const dir = base + "/" + data.id;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const write = (name: string, obj: unknown) => {
    const path = dir + "/" + name;
    writeFileSync(path + ".part", JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
    renameSync(path + ".part", path);
  };
  write("trace.json", data);
  for (const game of data.games) if (game.finished) write(game.variant + ".json", usage(game));
  write("summary.json", data.games.map(summarize));
}
