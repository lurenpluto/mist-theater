import { readFileSync } from "node:fs";
import { plans } from "../ai/actors.ts";
import { type Run } from "../engine/play.ts";
import { type Archive } from "../engine/store.ts";
import { type Session } from "../ai/experiment.ts";
import { type Answer } from "../ai/scene.ts";
import { comic, page } from "../reader/page.ts";
import { cases, troupe } from "../content/fogport/index.ts";
import { escape } from "../programme.ts";
import { castGame, partner, perspective, submit } from "./game.ts";

export type Connect = () => Promise<{ session: Session; close: () => Promise<unknown> }>;
const headers = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
const json = (value: unknown, status = 200) => Response.json(value, { headers, status });
const asset = (file: string) => readFileSync(new URL(file, import.meta.url));
const css = asset("table.css").toString();
const client = asset("table.js").toString();
const art = ["cast", "recorder", "question"].map((name) =>
  "--" + name + ":url(data:image/webp;base64," + asset("../art/" + name + ".webp").toString("base64") +
  ")"
).join(";");
const data = {
  cast: troupe.cast.map(({ id, name, job, traits, portrait }) => ({ id, name, job, traits, portrait })),
  width: troupe.portraitSheet.width,
  cases: cases.map(({ id, opening }) => ({ id, ...opening })),
};
export function stage(db: Archive, owner: string, connect?: Connect, local = false) {
  const ticket = crypto.randomUUID();
  let busy = false;
  const root = local ? "/play" : "/ai/play";
  const mode = connect ? "model" : "practice";
  function present(run: Run, oldLength = 0) {
    const state = perspective(run, owner);
    return { ...state, images: db.images(state, oldLength) };
  }
  const load = (id: string) => {
    const run = db.load(id);
    if (run.play.participation?.owner !== owner) throw Error("no_access");
    return run;
  };
  return async (request: Request) => {
    const url = new URL(request.url);
    if (local && !["127.0.0.1", "localhost"].includes(url.hostname)) {
      return new Response(null, { status: 403 });
    }
    if (url.pathname !== root) return new Response(null, { status: 404 });
    const id = url.searchParams.get("id");
    try {
      if (request.method === "GET") {
        const run = id ? load(id) : undefined;
        if (url.searchParams.has("read")) {
          const view = url.searchParams.get("read")!;
          if (!run || !(view === "public" || run.play.participation!.seat === view)) {
            return new Response(null, { status: 403 });
          }
          return html(
            comic(db, run, view, {
              nav: '<div class="tools"><a href="' + root + "?id=" + run.game.id +
                '">‹ 返回本场</a></div>',
            }),
          );
        }
        const initial = {
          ...data,
          ticket,
          root,
          mode,
          local,
          state: run ? present(run) : null,
          history: run ? [] : db.list(owner),
        };
        return html(
          page(
            "入座",
            "雾港夜场",
            "<style>:root{" + (run ? "" : art) + "}" + css +
              '</style><div id="stage"></div><p id="error" role="alert"></p>',
            '<script type="application/json" id="init">' +
              JSON.stringify(initial).replaceAll("<", "\\u003c") + "</script><script>" + client +
              "</script>",
          ),
        );
      }
      if (request.method !== "POST") return new Response(null, { status: 405 });
      if (
        request.headers.get("x-mist-ticket") !== ticket ||
        request.headers.get("content-type") !== "application/json" ||
        (local && request.headers.get("origin") !== url.origin) ||
        (request.headers.has("sec-fetch-site") &&
          request.headers.get("sec-fetch-site") !== "same-origin")
      ) return new Response(null, { status: 403 });
      const text = await request.text();
      if (text.length > 2048) return new Response(null, { status: 413 });
      const input = JSON.parse(text);
      if (busy) return json({ error: "上一步还在进行，请稍候再刷新。" }, 409);
      if (input.action === "preview" && connect && !id) {
        busy = true;
        try {
          const access = await connect();
          try {
            const routes = new Set<string>();
            const unavailable: string[] = [];
            for (const { level, tools, route } of plans) {
              request.signal.throwIfAborted();
              const r = await access.session.route(route).catch(() => null);
              if (r?.exact) {
                routes.add(r.exact);
              } else {
                const grade = { low: "低", medium: "中", high: "高" }[level];
                unavailable.push(grade + (tools ? "档查证" : "档直答"));
              }
            }
            return json({
              ready: plans.length - unavailable.length,
              distinct: routes.size,
              unavailable,
            });
          } finally {
            await access.close();
          }
        } finally {
          busy = false;
        }
      }
      if (input.action === "create" && !id) {
        if (input.mode !== mode) throw Error("mode_mismatch");
        if (input.actors === null) throw Error("invalid_actors");
        const run = db.create(
          castGame(input.caseId, input.seat, mode, owner, input.first, input.actors),
        );
        return json({ id: run.game.id });
      }
      if (!id) throw Error("no_game");
      const run = load(id);
      if (run.game.revision !== input.revision || run.game.phase === "closed") throw Error("stale");
      if (run.play.participation!.mode !== mode) throw Error("mode_mismatch");
      const previous = perspective(run, owner);
      if (input.action === "submit") {
        const next = submit(db, run, owner, input.answer as Answer);
        return json(present(next, previous.frames.length));
      }
      if (input.action !== "next" || previous.moves) throw Error("wrong_actor");
      busy = true;
      try {
        const access = await connect?.();
        try {
          const next = await partner(db, run, access?.session, request.signal);
          return json(present(next.run, previous.frames.length));
        } finally {
          await access?.close();
        }
      } finally {
        busy = false;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (request.method === "GET") {
        return html(
          page(
            "无法入座",
            "场次",
            '<h2>无法打开该场次</h2><a href="' + escape(root) + '">返回选角</a>',
          ),
          404,
        );
      }
      const errors: Record<string, string> = {
        mode_mismatch: "请用开局时的排演模式进入。",
        invalid_actors: "请检查演员档位和本局请求上限，真人席无需设置。",
        budget_exhausted: "本局模型请求已达上限。已保存进度，可以回看本场。",
        budget_or_stale: "进度或请求余额有变化，请刷新本场。",
        no_candidate_model: "AI 中心没有符合当前用途的可用模型，请检查结构化输出与工具能力。",
        invalid_line: "请填写一句 80 字以内的台词，不含换行或尖括号。",
        private_reference: "这条原话没有向所有听众公开。",
        stale: "进度已经改变，请刷新本场。",
        wrong_actor: "当前席位不能执行该操作。",
        invalid_move: "请重新选择行动。",
      };
      return json({
        error: errors[message] ?? "行动未确认，已暂停。请先刷新检查存档，已发出的请求可能计费。",
      }, 409);
    }
  };
}
