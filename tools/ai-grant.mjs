import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { operate } from "../../buckyos-app-cookbook/tools/test-grant/cli.mjs";
import { commands, control, requireValid } from "../../buckyos-app-cookbook/tools/test-grant/grant.mjs";
import { password, zoneCheck } from "../../buckyos-app-cookbook/tools/pikg-delivery/runtime.mjs";
import { gateway, loadSdk } from "../app/ai/gateway.ts";
import { limits, modelInfo, reason } from "../app/ai/models.ts";
import { levelNames, preview } from "./level-trial.mjs";
import { lookupNames } from "./lookup-report.mjs";
import { contextNames, isContextStudy, sources } from "./context-trial.mjs";
import { trialNames } from "./player-trial.mjs";
import { studyLabel } from "../app/ai/scene.ts";
import { digest } from "../app/engine/hash.ts";
import { baseline, budget, cases, pair, saveJson } from "./ai-validation.mjs";

const home = fileURLToPath(new URL("../", import.meta.url));
const directory = ".local/test-grant";
const help = `在迷雾剧场根目录运行 node tools/ai-grant.mjs <命令>
  demo    合成回执，自动跑完，不登录
  auto    本机隐藏登录一次，直接跑完，默认 1 批
  open    登录并等待控制命令，未指定批数时只读
  选项    --case last-vote|empty-stage|both   --minutes 1..1440   --batches 1..9999
  --study levels    三档路由预检、全 AI 混合演出、每案三个保存点各试低中高，两案最多 83 次推理
  --study lookup --source ID     同一批 player 存档的 14 个时刻，五种上下文与查证组合，每批最多 140 次推理
  --study context --source ID    使用一批已完成的两案 player 实测。两条分支及 14 组同局面查证对照，每批最多 76 次推理
  --study player    真人席用固定输入，三席模型。首案公开与保密两场，次案时间线一场，两案共限 64 次请求
  --study xiaoman   《最后一票》四场，查证策略与调查顺序分别对照，共用开场，每批最多 71 次推理
  status ID | check ID | run ID | stop ID | report ID
默认按指定案件先全席 AICC 再小满 xLLM。auto 和获准的 run 会消耗真实额度。`;
const print = (data) => console.log(JSON.stringify(data));

export function planFor([command, ...args]) {
  if (commands.includes(command) || command === "report") {
    requireValid(args.length === 1 && /^[0-9a-f]{16}$/.test(args[0]));
    return { command, id: args[0] };
  }
  requireValid(["auto", "demo", "open"].includes(command));
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      study: { type: "string" },
      source: { type: "string" },
      case: { type: "string" },
      minutes: { type: "string" },
      batches: { type: "string" },
    },
  });
  requireValid(tokens.length === Object.keys(values).length);
  const number = (v, defaultValue, maximum) => {
    if (v === undefined) return defaultValue;
    requireValid(/^[1-9]\d{0,3}$/.test(v) && Number(v) <= maximum);
    return Number(v);
  };
  const context = isContextStudy(values.study);
  const choice = values.case ?? (context || values.study === "levels" ? "both" : "last-vote");
  requireValid(
    context
      ? choice === "both" && /^[0-9a-f]{16}$/.test(values.source ?? "")
      : values.source === undefined,
  );
  requireValid(choice === "both" || Object.hasOwn(cases, choice));
  const study = values.study;
  requireValid(
    context || study === undefined || study === "levels" || study === "player" ||
      (study === "xiaoman" && choice === "last-vote"),
  );
  const ids = Object.freeze(choice === "both" ? Object.keys(cases) : [choice]);
  return Object.freeze({
    command,
    ids,
    study,
    ...(context ? { source: values.source } : {}),
    minutes: number(values.minutes, choice === "both" ? 60 : 30, 1440),
    batches: number(values.batches, command === "open" ? 0 : 1, 9999),
  });
}

function target() {
  const info = JSON.parse(readFileSync("/opt/buckyos/etc/node_gateway_info.json", "utf8"));
  const app = JSON.parse(readFileSync("dapp_meta/app.json", "utf8"));
  const owner = app.owner.slice(8);
  const zone = info.node_info.this_zone_host;
  requireValid(
    /^[a-z0-9-]+$/.test(owner) && app.did === "did:bns:mist-theater." + owner &&
      typeof zone === "string" && /^[a-z0-9.-]+$/.test(zone),
  );
  const stamp = digest(JSON.stringify([app, info.node_info.this_node_id]));
  return {
    owner,
    zone,
    version: app.version,
    pin: () => {
      const current = JSON.parse(readFileSync("/opt/buckyos/etc/node_gateway_info.json", "utf8"));
      zoneCheck(current, { zone });
      if (
        digest(
          JSON.stringify([
            JSON.parse(readFileSync("dapp_meta/app.json", "utf8")),
            current.node_info.this_node_id,
          ]),
        ) !== stamp
      ) {
        throw Error("target_changed");
      }
    },
  };
}

export function offline(lib) {
  const model = "offline@fixture";
  return {
    refresh: () => Promise.resolve(),
    close: () => Promise.resolve(null),
    session: {
      host: lib.host,
      route: () =>
        Promise.resolve({
          exact: model,
          sdk: lib.version,
          account: "test",
          inventory: "synthetic",
          routeMs: 0,
        }),
      chat(q) {
        const options = q.tools?.[0]?.args_json_schema?.properties?.query?.enum;
        const used = q.messages.flatMap((m) =>
          m.content.filter((c) => c.type === "tool_use").map((c) => c.args?.query)
        );
        const selector = options?.find((k) => !used.includes(k));
        const speech = !q.response_format.json_schema.schema.properties.line.enum;
        const content = q.tools?.length && (!options || selector) &&
            !JSON.stringify(q.messages).includes("可自行决定是否调用")
          ? {
            type: "tool_use",
            name: "read_evidence",
            args: selector ? { query: selector } : {},
            call_id: crypto.randomUUID(),
          }
          : {
            type: "text",
            text: JSON.stringify({
              move: "M1",
              ...(q.response_format.json_schema.schema.properties.note
                ? { note: q.response_format.json_schema.schema.properties.note.enum.at(-1) }
                : {}),
              expression: "常态",
              cite: "无",
              line: speech ? "模拟台词，先核对公开记录。" : "",
            }),
          };
        return Promise.resolve({
          status: "succeeded",
          task_id: crypto.randomUUID(),
          message: { role: "assistant", content: [content] },
          route_trace: { final_model: model },
          finish_reason: content.type === "tool_use" ? "tool_calls" : "stop",
        });
      },
    },
  };
}

export function adapter(
  plan,
  { login, pin, version, base, archive, output = print, source: setupSource },
) {
  if (isContextStudy(plan.study)) requireValid(setupSource?.grant === plan.source);
  let connection, selected, batch = 0, step = 0;
  const history = {
    mode: plan.command,
    version,
    study: plan.study,
    source: plan.source,
    cases: plan.ids,
    baseline: baseline(),
    pairs: [],
  };
  const route = async (option) => {
    pin();
    const r = await connection.session.route(option);
    if (!modelInfo(r.exact).providerTag || !r.inventory) throw Error("invalid_route");
    if (plan.study === "levels") {
      if (!selected) {
        selected = r;
        history.route = { sdk: r.sdk, account: r.account, inventory: r.inventory };
      }
      if (["inventory", "account", "sdk"].some((k) => r[k] !== selected[k])) {
        throw Error("route_changed");
      }
      return r;
    }
    if (!selected) {
      selected = r;
      history.route = { ...modelInfo(r.exact), sdk: r.sdk, inventory: r.inventory, account: r.account };
      output({ route: history.route });
    }
    if (["exact", "inventory", "account", "sdk"].some((key) => selected[key] !== r[key])) {
      throw Error("route_changed");
    }
    return r;
  };
  const job = {
    name: "mist-theater/" + plan.ids.join("+") + (plan.study ? "/" + plan.study : ""),
    writes: plan.ids.length,
    modelRequests: plan.ids.reduce((sum, id) => sum + budget(id, plan.study), 0),
    prepare: ({ get }) => get("/route"),
    check: ({ get }) => get("/route"),
    async run({ post }) {
      batch++;
      step = 0;
      for (const id of plan.ids) await post("/pair/" + id, { batch }, budget(id, plan.study));
    },
  };
  const session = {
    async refresh(signal) {
      pin();
      await connection.refresh(signal);
    },
    async request(path, { body, signal, guard, source }) {
      guard();
      if (path === "/route" && !body) {
        if (plan.study !== "levels") return route();
        history.routePreviews = await preview((p) => {
          guard();
          return route(p);
        });
        output({ routePreviews: history.routePreviews });
        return history.route;
      }
      const id = plan.ids[step++];
      requireValid(source && id && path === "/pair/" + id && body?.batch === batch);
      const file = join(source.dir, source.id + "-results.json");
      const index = history.pairs.length;
      let shown = 0;
      const progress = (row) => {
        history.pairs[index] = { batch, ...row };
        saveJson(file, history);
        if (row.adopted >= shown + 4) {
          shown = row.adopted;
          output({ batch, caseId: id, adopted: shown, requests: row.requests, tools: row.tools });
        }
      };
      output({ id: source.id, batch, caseId: id, results: file });
      try {
        const result = await pair({
          id,
          study: plan.study,
          source: setupSource,
          session: connection.session,
          signal,
          guard: () => {
            guard();
            pin();
          },
          route,
          base,
          archive,
          progress,
        });
        output({
          batch,
          caseId: id,
          passed: result.passed,
          report: result.report,
          requests: result.requests,
          games: result.verified.map((g) => ({
            variant: g.variant,
            outcome: g.outcome,
            tools: g.usage.tools,
            calls: g.usage.calls,
            tokens: g.usage.totalTokens,
            credit: g.credit,
            warnings: g.warnings,
          })),
        });
      } catch (e) {
        output({ batch, caseId: id, error: reason(e), results: file });
        throw e;
      }
    },
    async close() {
      return connection ? await connection.close() : null;
    },
  };
  return {
    job,
    session,
    login: async () => {
      pin();
      connection = await login();
    },
  };
}

export async function launch(plan, setup, controller, dir = directory, output = print) {
  let driving, final;
  async function drive(id) {
    for (let i = 0; i < plan.batches; i++) {
      const response = await control(dir, id, "run");
      output(response);
      if (!response.ok) throw Error("batch_not_confirmed");
    }
  }
  try {
    await operate(plan, setup, controller.signal, (state) => {
      output(state);
      if (state.ready && output === print) {
        console.error("离线回看　node tools/ai-grant.mjs report " + state.id);
      }
      if (state.ready && plan.command !== "open") {
        driving = drive(state.id).catch(() => {
          controller.abort();
        });
      }
      if (state.ended) final = state;
    }, dir);
  } finally {
    await driving;
  }
  if (
    plan.command !== "open" &&
    (!final || final.reason !== "exhausted" || final.completed !== plan.batches)
  ) {
    throw Error("incomplete_grant");
  }
  return final;
}

export async function readGrant(id, dir = directory) {
  requireValid(/^[0-9a-f]{16}$/.test(id));
  const read = (suffix) => {
    const path = join(dir, id + suffix + ".json");
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  };
  let receipt = read("");
  if (!receipt && existsSync(join(dir, id + ".sock"))) {
    const state = await control(dir, id, "status").catch(() => null);
    if (state && !state.error) receipt = { ...state, reason: state.reason ?? "active" };
    else receipt = read("");
  }
  const data = read("-results");
  if (!receipt && !data) throw Error("no_receipt");
  return { receipt, data };
}

async function summary(id) {
  const { receipt, data } = await readGrant(id);
  const rows = data?.pairs ?? [];
  const total = (k) => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  const requests = total("requests"), reported = total("reported");
  print({
    id,
    mode: receipt?.mode ?? data?.mode,
    route: data?.route,
    routePreviews: data?.routePreviews,
    reason: receipt?.reason ?? "unconfirmed",
    loggedOut: receipt?.loggedOut ?? null,
    completed: receipt?.completed,
    remaining: receipt?.remaining,
    expires: receipt?.expires,
    checks: receipt?.checks,
    failure: receipt?.failure,
    reserved: receipt?.reservedModelRequests,
    requests,
    reported,
    knownTokens: reported ? total("knownTokens") : null,
    totalTokens: reported && reported === requests ? total("knownTokens") : null,
  });
  for (const row of rows) {
    print({
      batch: row.batch,
      case: row.caseId,
      study: row.study,
      passed: row.passed || row.error ? row.passed : null,
      requests: row.requests,
      adopted: row.adopted,
      tools: row.tools,
      matchedInputs: row.matchedInputs,
      error: row.error,
      report: row.report,
    });
    if (row.verified.length) {
      console.table(row.verified.map((g) => ({
        "场次": row.study === "levels"
          ? levelNames[g.variant]
          : row.study === "lookup"
          ? lookupNames[g.variant]
          : row.study === "context"
          ? contextNames[g.variant]
          : row.study === "player"
          ? trialNames[g.variant]
          : row.study
          ? studyLabel(g.variant)
          : g.variant === "mixed"
          ? "小满 xLLM"
          : "全席 AICC",
        "结局": g.outcome === "paired" ? "同局面" : g.outcome,
        "请求": g.usage.calls,
        "查证": g.usage.tools,
        ...(row.study === "levels"
          ? { "笔记": g.notes, "提名与密票": g.correct + "/" + g.questions, "路由变化": g.changed }
          : isContextStudy(row.study)
          ? {
            "首轮 Token": g.firstTokens ?? "未知",
            "引用": g.citations,
            "提名与密票": g.correct + "/" + g.questions,
          }
          : row.study === "player"
          ? {
            "固定输入步数": g.human,
            "模型决策": g.usage.adopted,
            "输入 Token": g.usage.inputTokens.reported === g.usage.calls
              ? g.usage.inputTokens.known
              : "未知",
            "输出 Token": g.usage.outputTokens.reported === g.usage.calls
              ? g.usage.outputTokens.known
              : "未知",
          }
          : {
            "重复结果": g.evidenceAudit?.repeated ?? "未知",
            "小满 Token": g.xiaoman?.totalTokens ?? "未知",
          }),
        "Token": g.usage.totalTokens ?? "未知",
        "决策中位 ms": g.usage.decisionMs.median ?? "未知",
        "Credit": g.credit ?? "未知",
        "需复核": g.warnings.join(" "),
      })));
    }
  }
}

async function main() {
  if (process.argv.length === 2 || process.argv[2] === "--help") {
    console.log(help);
    return;
  }
  const plan = planFor(process.argv.slice(2));
  requireValid(resolve(home) === process.cwd());
  if (plan.command === "report") return summary(plan.id);
  if (plan.id) {
    const response = await control(directory, plan.id, plan.command);
    print(response);
    if (response.error) process.exitCode = 1;
    return;
  }
  process.umask(0o077);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  requireValid(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077));
  const demo = plan.command === "demo";
  const lib = await loadSdk();
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const site = demo ? { version: "demo", pin: () => {} } : target();
    const login = async () => {
      if (demo) return offline(lib);
      if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error("local_terminal_required");
      const value = await password(site.owner, controller.signal).catch(() => {
        throw Error("login_cancelled");
      });
      controller.signal.throwIfAborted();
      site.pin();
      return gateway(lib).login(site.owner, value);
    };
    const setup = adapter(plan, {
      login,
      pin: site.pin,
      version: site.version,
      base: demo ? ".local/grant-demo" : ".local",
      archive: demo ? ":memory:" : ".local/theater.sqlite",
      source: isContextStudy(plan.study)
        ? sources(directory, ".local/theater.sqlite", plan.source, plan.study)
        : undefined,
    });
    console.error(
      "脚本基准 4/4 通过。",
      demo
        ? "离线合成演出，不登录、不计费。"
        : site.zone + " · " + site.owner + " · 本机普通用户，计划使用 llm.chat。",
    );
    console.error(
      plan.study === "levels"
        ? "五种路由预检 · 每案一场四席混合演出、三个保存点各试低中高。"
        : plan.study === "lookup"
        ? "来源 " + plan.source + " · 14 个决策点，完整、目录、原文、目录定向、原文定向各一次。"
        : plan.study === "context"
        ? "来源 " + plan.source + " · 对质前分支两场，14 对 xLLM 上下文对照。"
        : plan.study === "player"
        ? "真人席自动验收，固定输入与三名模型演员。"
        : plan.study
        ? "小满四场对照，每轮或按需查证，老魏或小满先手，共用开场。"
        : "固定案件",
      plan.ids.map((id) => id === "last-vote" ? "《最后一票》" : "《空台报幕》").join("、"),
      plan.minutes + " 分钟",
      plan.batches + " 批，最多 " + plan.batches * setup.job.modelRequests + " 次推理。",
    );
    if (!demo) {
      console.error(
        plan.batches
          ? "本轮将把角色可见案情和台词提交给模型。每次最多 " + limits.output +
            " 输出 Token，串行，单步 90 秒，每案 20 分钟，不重试。可能消耗 Credit，无金额硬上限。"
          : "只做会话和路由检查，不发起推理。",
      );
    }
    console.error(
      plan.command === "open"
        ? "等待同一系统用户的控制命令。Ctrl+C 可停止。"
        : "将自动顺序执行全部批次并退出。Ctrl+C 可停止。",
    );
    await launch(plan, setup, controller);
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (e) {
    console.error("测试未完成", reason(e), "请先核对授权终端和 .local/test-grant/ 回执，勿盲目重试。");
    process.exitCode = 1;
  }
}
