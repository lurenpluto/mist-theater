import assert from "node:assert/strict";
import { evidencePayload, evidenceSpec } from "../app/ai/models.ts";
import { metrics } from "../app/ai/experiment.ts";
import { page } from "../app/reader/page.ts";
import { escape } from "../app/programme.ts";

export const lookupNames = {
  full: "完整上下文",
  compact: "目录 · 全量查证",
  history: "原文 · 全量查证",
  targeted: "目录 · 定向查证",
  combined: "原文 · 定向查证",
};
export const lookupModes = Object.keys(lookupNames);
const number = (v) => v == null ? "未知" : v.toLocaleString("zh-CN");
const delta = (a, b) =>
  a && b != null ? (b > a ? "+" : "") + ((b / a - 1) * 100).toFixed(1) + "%" : "—";
const seconds = (v) => v == null ? "未知" : (v / 1000).toFixed(2);

export function lookupStats(groups) {
  const data = Object.fromEntries(
    lookupModes.map((mode) => [
      mode,
      groups.filter((g) => g.variant === mode).flatMap((g) => g.decisions),
    ]),
  );
  const base = data.full;
  assert.ok(base.length);
  for (const mode of lookupModes) {
    const rows = data[mode];
    assert.equal(rows.length, base.length);
    for (const [i, d] of rows.entries()) {
      const f = base[i];
      assert.equal(d.driver, "xllm");
      assert.deepEqual([d.tag, d.seat, d.phase, d.revision, d.baseHash], [
        f.tag,
        f.seat,
        f.phase,
        f.revision,
        f.inputHash,
      ]);
      assert.equal(d.calls.length, 1 + d.tools);
      const targeted = mode === "targeted" || mode === "combined";
      assert.equal(Boolean(d.toolQuery), targeted && d.tools === 1);
      assert.equal(d.toolChars > 0, d.tools === 1);
      assert.equal(d.specHash, (targeted ? data.targeted[i] : f).specHash);
      if (targeted) {
        assert.equal(d.inputHash, (mode === "targeted" ? data.compact : data.history)[i].inputHash);
      }
    }
  }
  for (const i of base.keys()) {
    const row = lookupModes.map((mode) => data[mode][i]);
    assert.equal(new Set(row.map((d) => d.rank)).size, lookupModes.length);
    assert.notEqual(data.full[i].specHash, data.combined[i].specHash);
  }
  return lookupModes.map((mode) => {
    const rows = data[mode], m = metrics(rows);
    const bills = groups.filter((g) => g.variant === mode).map((g) =>
      g.billing?.events === metrics(g.decisions).requests ? g.billing?.credit : null
    );
    const first = metrics(rows.map((d) => ({ ...d, calls: d.calls.slice(0, 1) })));
    return {
      mode,
      rows,
      ...m,
      credit: bills.every((v) => v != null) ? bills.join(" + ") : null,
      firstInput: first.inputTokens,
      first: first.totalTokens,
      followup: m.totalTokens == null ? null : m.totalTokens - first.totalTokens,
      chars: rows.reduce((a, d) => a + d.chars, 0),
      returned: rows.reduce((a, d) => a + d.toolChars, 0),
      same: rows.filter((d, i) => d.choice === base[i].choice).length,
      correct: rows.filter((d) => d.goal === true).length,
      graded: rows.filter((d) => d.goal != null).length,
    };
  });
}

const table = (labels, rows, style = "") =>
  `<div class="scroll"><table class="compare ${style}"><thead><tr>${
    labels.map((label) => `<th>${label}</th>`).join("")
  }</tr></thead><tbody>${
    rows.map(([label, ...cells]) =>
      `<tr><th>${label}</th>${cells.map((x) => `<td>${x}</td>`).join("")}</tr>`
    ).join("")
  }</tbody></table></div>`;

export function inspectQueries({ full, targeted, combined }) {
  const base = evidencePayload(full), visible = JSON.parse(base);
  return evidenceSpec(targeted).args_schema.properties.query.enum.map((query) => {
    const text = evidencePayload(targeted, query);
    assert.equal(text, evidencePayload(combined, query));
    const entries = Object.entries(JSON.parse(text));
    assert.ok(entries.some(([, rows]) => rows.length));
    for (const [key, rows] of entries) {
      for (const item of rows) {
        assert.ok(visible[key].some((x) => JSON.stringify(item) === JSON.stringify(x)));
      }
    }
    const type = query.startsWith("E")
      ? "物证"
      : query.startsWith("T")
      ? "证词"
      : query.includes(":")
      ? "时段"
      : "人物";
    return { type, full: base.length, selected: text.length };
  });
}
function queryReport(audit) {
  if (!audit.length) return "";
  const rows = ["物证", "证词", "人物", "时段", "总计"].flatMap((type) => {
    const group = type === "总计" ? audit : audit.filter((r) => r.type === type);
    if (!group.length) return [];
    const sum = (field) => group.reduce((n, x) => n + x[field], 0);
    const a = sum("full"), b = sum("selected");
    return [[type, group.length, number(a), number(b), delta(a, b)]];
  });
  return `<h2>离线核对 · ${audit.length} 个可选查询</h2>
 <p>各时刻每个选项各算一次，并与该时刻全量返回比较。统计的是返回 JSON 字符数，不含工具定义和重复上下文。实际请求按模型的选择另算。</p>
 ${table(["查证范围", "选项数", "全量返回字符", "定向返回字符", "变化"], rows)}`;
}
export function lookupBreakdown(whole, scoped) {
  const indexes = whole.rows.flatMap((x, i) => x.tools && scoped.rows[i].tools ? [i] : []);
  const costs = [whole, scoped].map((m) => {
    const shared = indexes.map((i) => m.rows[i]);
    return {
      firstInput: m.firstInput,
      returned: shared.reduce((n, d) => n + d.toolChars, 0),
      followup: metrics(shared.map((d) => ({ ...d, calls: d.calls.slice(1) }))).totalTokens,
      total: metrics(shared).totalTokens,
    };
  });
  return {
    shared: indexes.length,
    stopped: whole.tools - indexes.length,
    started: scoped.tools - indexes.length,
    costs,
  };
}

function toolComparison(modes) {
  const rows = [["目录", modes.compact, modes.targeted], ["原文", modes.history, modes.combined]].map(
    ([label, left, right]) => {
      const { shared, stopped, started, costs } = lookupBreakdown(left, right);
      const pair = (k) => costs.map((x) => number(x[k])).join(" → ");
      return [
        label,
        pair("firstInput"),
        stopped + " / " + started,
        shared,
        ...["returned", "followup", "total"].map((key) => shared ? pair(key) : "—"),
      ];
    },
  );
  return "<h2>定向查证省在哪里</h2><p>从全量切到定向。首轮输入覆盖所有决策，右侧三列只看两边都查证的相同局面。返回量按字符统计，续答和合计按 Token 统计。</p>" +
    table(["物证", "首轮输入", "少查 / 多查", "都查证", "返回字符", "续答 Token", "合计 Token"], rows);
}

export function lookupPage(groups, route, id, audit = []) {
  const stats = lookupStats(groups), [base] = stats;
  const all = metrics(groups.flatMap((g) => g.decisions));
  const simulated = route.account === "test";
  const title = ({ "last-vote": "最后一票", "empty-stage": "空台报幕", both: "雾港双案" })[id];
  const byMode = Object.fromEntries(stats.map((m) => [m.mode, m]));
  const pairs = [
    ["full", "history"],
    ["compact", "history"],
    ["compact", "targeted"],
    [
      "history",
      "combined",
    ],
    ["targeted", "combined"],
    ["full", "combined"],
  ];
  const common = simulated
    ? "合成响应只用于核对调用上限、权限和统计，不代表实际表现。"
    : `${escape(route.model)}　·　${all.requests} 次请求　·　${all.tools} 次查证　·　${
      number(all.totalTokens)
    } Token`;
  const max = Math.max(...stats.map((m) => m.totalTokens ?? 0));
  const bars = simulated || !max || !stats.every((s) => s.totalTokens != null)
    ? ""
    : `<figure><figcaption>决策用量　<span>■ 首轮</span>　<b>■ 查证续答</b></figcaption>${
      stats.map((m) =>
        `<div class="cost">${lookupNames[m.mode]}<div aria-hidden="true"><span style="width:${
          100 * m.first / max
        }%"></span><b style="width:${100 * m.followup / max}%"></b></div><strong>${
          number(m.totalTokens)
        }</strong></div>`
      ).join("")
    }</figure>`;
  return page(
    "查证与上下文",
    simulated ? "离线模拟" : "真实推理 · 含剧透",
    `
 <style>.scroll{overflow:auto}.compare{min-width:730px;font-variant-numeric:tabular-nums}.compare td{white-space:nowrap}.moves td{white-space:normal;min-width:158px;vertical-align:top}p,h2{margin:16px 0}figure{background:#0d252588;margin:20px 0;padding:16px;font-variant-numeric:tabular-nums}.cost{display:grid;grid-template-columns:9em 1fr 5em;align-items:center;margin-top:12px}.cost strong{text-align:right}.cost div{display:flex;height:13px;background:#ffffff0a}.cost div>*{background:currentColor}figure span{color:#8cd7bd}figure b{color:#edb871;font-weight:400}@media(max-width:540px){figure{font-size:13px;padding:12px}.cost{grid-template-columns:8em 1fr 4em}}</style>
 <div class="ribbon"><h1>${title}</h1><span class="view">角色查证实验</span></div>
 <p>${common}</p>
 <h2>${base.decisions} 个相同局面 · 五组独立决策</h2>
 <p>完整组保留全部可见行动。其余四组只保留最近三条，分别提供物证目录或物证原文。全量查证返回本席可见的整份资料，定向查证只取一个编号、一人或一个时间段。</p>
 ${bars}
 ${
      simulated
        ? table(
          ["条件", "正文字符", "模拟请求", "模拟查证", "模拟返回字符"],
          stats.map(
            (m) => [lookupNames[m.mode], number(m.chars), m.requests, m.tools, number(m.returned)],
          ),
        )
        : table(
          [
            "条件",
            "正文字符",
            "请求",
            "查证",
            "首轮输入",
            "续答 Token",
            "总 Token",
            "对比完整",
            "中位耗时 (秒)",
          ],
          stats.map(
            (m) => [
              lookupNames[m.mode],
              number(m.chars),
              m.requests,
              m.tools,
              number(m.firstInput),
              number(m.followup),
              number(m.totalTokens),
              m === base ? "—" : delta(base.totalTokens, m.totalTokens),
              simulated ? "—" : seconds(m.medianMs),
            ],
          ),
        )
    }
 <p>续答合计包含重新提交的上下文、工具结果与回答。正文字符和返回字符分别测量，不折算成 Token。${
      simulated ? "" : "账户 Credit 按案列出，未核对到完整账单时显示未知。供应商成本另计。"
    }</p>
 ${
      simulated ? "" : table(
        [
          "条件",
          "工具返回字符",
          "总输入",
          "总输出",
          "同完整组动作",
          "引用",
          "提名及表决",
          "账户 Credit",
        ],
        stats.map(
          (m) => [
            lookupNames[m.mode],
            number(m.returned),
            number(m.inputTokens),
            number(m.outputTokens),
            m === base ? "—" : m.same + " / " + m.decisions,
            m.citations,
            m.correct + " / " + m.graded,
            escape(m.credit ?? "未知"),
          ],
        ),
      )
    }
 ${queryReport(audit)}
 ${
      simulated ? "" : "<h2>改变条件后</h2>" + table(
        ["对照", "查证次数", "总 Token", "用量变化", "动作相同"],
        pairs.map(([a, b]) => {
          const x = byMode[a], y = byMode[b];
          return [
            lookupNames[a] + " → " + lookupNames[b],
            x.tools + " → " + y.tools,
            number(x.totalTokens) + " → " + number(y.totalTokens),
            delta(x.totalTokens, y.totalTokens),
            x.rows.filter((d, i) => d.choice === y.rows[i].choice).length + " / " + x.decisions,
          ];
        }),
      )
    }
 ${simulated ? "" : toolComparison(byMode)}
 <h2>逐步回看</h2>
 ${
      table(
        ["原场次 / 步", ...stats.map((m) => lookupNames[m.mode])],
        base.rows.map((
          d,
          i,
        ) => [
          ({ show: "公开局", seal: "保留局", timer: "倒推局" })[d.tag] + " · " + (d.revision + 1),
          ...stats.map((m) => {
            const t = m.rows[i];
            return `${escape(t.label)}<small>${
              escape(t.toolQuery ?? (t.tools ? "全量查证" : "直接作答"))
            } · ${
              simulated ? number(t.toolChars) + " 字符" : number(metrics([t]).totalTokens) + " Token"
            }</small>`;
          }),
        ]),
        "moves",
      )
    }
 <p>同一时刻的选择彼此独立，均不写回原局。动作对比只看选项，提名及表决按案情评分。含私密选择，仅供本机查看。</p>`,
  );
}
