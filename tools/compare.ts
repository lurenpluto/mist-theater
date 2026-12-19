import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import process from "node:process";
import { Archive } from "../app/engine/store.ts";
import { type Experiment, experiment } from "../app/ai/experiment.ts";
import { gateway, loadSdk } from "../app/ai/gateway.ts";
import { limits, modelInfo, reason } from "../app/ai/models.ts";
import { comparison, persist, summarize } from "../app/ai/report.ts";
import { exportRun } from "./rehearse.ts";

export async function secret() {
  if (!Deno.stdin.isTerminal() || !Deno.stderr.isTerminal()) throw Error("local_terminal_required");
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  console.error("在本机输入 BuckyOS 登录密码，输入不显示，回车继续。");
  try {
    const password = await prompt.question("");
    if (!password) throw Error("cancelled");
    return password;
  } finally {
    prompt.close();
    process.stdin.pause();
  }
}

async function sessionToken(file: string) {
  const info = await Deno.lstat(file);
  if (
    !info.isFile || info.size > 32768 || info.size === 0 ||
    (info.mode !== null && (info.mode & 0o077) !== 0)
  ) throw Error("unsafe_session_file");
  return (await Deno.readTextFile(file)).trim();
}

async function main() {
  const [op, owner, ...rest] = Deno.args;
  const caseId = rest[0] === "--empty-stage" ? "empty-stage" : "last-vote";
  if (caseId === "empty-stage") rest.shift();
  const [file, ...extra] = rest;
  if (
    extra.length || !["--check", "--live"].includes(op) || !/^[a-zA-Z0-9_-]{1,64}$/.test(owner ?? "")
  ) {
    throw Error("usage");
  }
  if (file?.startsWith("-")) throw Error("usage");
  const lib = await loadSdk();
  console.log("BuckyOS SDK", lib.version, "· 本机网关 ·", op === "--live" ? "真实推理" : "只读预检");
  if (op === "--live") {
    console.log(
      caseId === "last-vote" ? "《最后一票》" : "《空台报幕》",
      "先全 AICC 后小满 xLLM，两局共最多",
      caseId === "last-vote" ? limits.calls : 36,
      "次请求，串行，无重试。每次最多",
      limits.output,
      "输出 Token，每步 90 秒，批次 20 分钟。会将可见案情与台词发送给 Zone 配置的模型，可能消耗账户 Credit，无金额硬上限。",
    );
  }
  const connection = gateway(lib);
  const login = file
    ? await connection.userSession(owner, await sessionToken(file))
    : await connection.login(owner, await secret());
  const controller = new AbortController();
  const stop = () => controller.abort();
  Deno.addSignalListener("SIGINT", stop);
  let last: Experiment | undefined;
  try {
    if (op === "--check") {
      const r = await login.session.route();
      console.log("可用路由", modelInfo(r.exact), r.routeMs + " ms");
      return;
    }
    const base = ".local/ai";
    Deno.mkdirSync(base, { recursive: true, mode: 0o700 });
    const db = new Archive(".local/theater.sqlite");
    let previous = "";
    try {
      await experiment(db, login.session, controller.signal, (data) => {
        last = data;
        persist(base, data);
        const match = data.games.at(-1)!;
        const d = match.decisions.at(-1);
        const label = d ? d.id + ":" + d.source : match.id;
        if (label !== previous) {
          console.log(
            match.variant,
            match.id,
            match.decisions.length + (caseId === "last-vote" ? "/17" : "/16"),
            d?.seat ?? "",
            d?.acceptedEventId ? "采纳" : d?.error ? "停止" : d ? "决策中" : "已创建",
            data.model,
          );
          previous = label;
        }
      }, (run) => {
        exportRun(db, run);
      }, caseId);
    } finally {
      db.close();
      if (last) {
        const index = base + "/" + last.id + "/index.html";
        Deno.writeTextFileSync(index, comparison(last, "../../replays/"));
        console.table(last.games.map((g) => {
          const { all, xiaoman } = summarize(g);
          return {
            "场次": g.variant === "mixed" ? "小满 xLLM" : "全席 AICC",
            "计票": g.tally ?? "未完成",
            "采纳": all.adopted,
            "模型请求": all.requests,
            "工具": all.tools,
            "Token": all.totalTokens ?? "未知",
            "小满 Token": xiaoman.totalTokens ?? "未知",
            "决策中位 ms": all.medianMs ?? "未知",
            "Credit": g.billing?.credit ?? "未知",
          };
        }));
        console.log("比较报告", index);
      }
    }
  } finally {
    Deno.removeSignalListener("SIGINT", stop);
    await login.close();
    console.log(file ? "保留用户提供的会话" : "本次临时登录已注销");
  }
}
if (import.meta.main) {
  try {
    await main();
  } catch (e) {
    console.error("排演未完成", reason(e));
    if (reason(e) === "usage") {
      console.error(
        "用法　deno task compare --check 或 --live，后接用户名，可选 --empty-stage 和受保护的短期会话文件路径",
      );
    }
    Deno.exitCode = 1;
  }
}
