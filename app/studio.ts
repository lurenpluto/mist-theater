import { stage } from "./play/server.ts";
import { productions } from "./content/fogport/productions.ts";
import { phases } from "./engine/frames.ts";
import { replay, type Run } from "./engine/play.ts";
import { advance } from "./engine/rehearse.ts";
import { type Archive, command } from "./engine/store.ts";
import { escape } from "./programme.ts";
import { comic, page, views } from "./reader/page.ts";

function library(db: Archive) {
  const choices = productions.map(({ story, script }) =>
    `<article class="ticket">
  <small>${escape(story.opening.location)}</small><h2>${escape(story.opening.title)}</h2>
  <p>${escape(script.name)}　·　四人脚本</p>
  <form action="/studio" method="post">
   <input type="hidden" name="script" value="${escape(script.id)}">
   <button class="primary" name="mode" value="start">开幕</button>
   <button name="mode" value="finish">演完整场</button>
  </form></article>`
  ).join("");
  const history = db.list().map((item) =>
    `<a class="ticket" href="/studio?id=${item.id}${item.phase === "closed" ? "" : "#latest"}">
  <small>${escape(new Date(item.startedAt).toLocaleString("zh-CN"))}　·　${item.id.slice(0, 8)}</small>
  <h2>${escape(item.title)}</h2>
  <p>${escape(item.script)}　 /　 ${item.revision} 次行动　 /　 ${phases[item.phase]}</p>
  ${
      item.phase === "closed"
        ? "重读漫画"
        : productions.some((p) => p.script.name === item.script)
        ? "接着演"
        : "查看进度"
    }　→</a>`
  ).join("");
  return page(
    "排演室",
    "本机制作",
    `<div class="ribbon"><h1>排演室</h1><span class="view">0.3</span></div>
 <p>每次行动自动存档。可随时离开，稍后从下方的场次恢复。切换视角仅影响阅读。</p>
 <div class="tools"><a class="primary" href="/play">选角入座 · 离线试玩</a><a href="/programme">查看人物与案情</a></div>
 <h2 class="subheading">新开一场</h2><div class="shelf">${choices}</div>
 <h2 class="subheading">我的存档</h2><div class="shelf">${history || "这里还没有演出。"}</div>`,
  );
}

function toolbar(run: Run, seat: string) {
  const { game } = run;
  const opts = views(run).map(({ id, label }) =>
    `<option value="${id}" ${id === seat ? "selected" : ""}>${escape(label)}视角</option>`
  ).join("");
  const scripts = `<form method="post" action="/studio" class="tools">
   <input type="hidden" name="id" value="${game.id}">
   <input type="hidden" name="rev" value="${game.revision}">
   <input type="hidden" name="view" value="${seat}">
   <input type="hidden" name="request" value="${command(run).requestId}">
   <button class="primary" name="mode" value="one">演一步</button>
   ${
    ["opening", "investigation"].includes(game.phase)
      ? `<button name="mode" value="until-publication">${
        run.play.script.confrontation[0]?.kind === "publish" ? "演至出示前" : "演至对质前"
      }</button>`
      : ""
  }
   <button name="mode" value="finish">演至散场</button>
 </form>`;
  return `<div class="toolbar"><a href="/studio">‹ 所有场次</a>　
 <span>${escape(run.play.script.name)} · 已存 ${game.revision} 步</span>
 <select id="switch" aria-label="选择阅读视角">${opts}</select></div>
 ${game.phase === "closed" || run.play.drivers ? "" : scripts}`;
}

function navigate(id: string, view: string, anchor = "") {
  return "/studio?id=" + encodeURIComponent(id) + "&view=" + encodeURIComponent(view) + anchor;
}

function reader(db: Archive, url: URL) {
  const id = url.searchParams.get("id");
  if (!id) return library(db);
  const run = db.load(id);
  if (run.play.participation) throw Error("请用入座入口重开");
  const view = url.searchParams.get("view") ?? "public";
  const current = views(run).find((v) => v.id === view);
  if (!current) throw Error("未知视角");
  const at = url.searchParams.get("at");
  if (at) {
    const seq = run.log.find((row) => row.event.eventId === at)?.event.sequence;
    if (!seq) throw Error("不存在的分镜");
    const pos = replay(run, current.view, seq).frames.length;
    return new Response(null, { status: 303, headers: { "location": navigate(id, view, "#" + pos) } });
  }
  return comic(db, run, view, { nav: toolbar(run, view) });
}

async function update(db: Archive, request: Request) {
  const form = await request.formData();
  const read = (id: string) => String(form.get(id) ?? "");
  const mode = read("mode");
  if (mode !== "finish" && mode !== "one" && mode !== "until-publication" && mode !== "start") {
    throw Error("未知操作");
  }
  const fresh = read("script");
  const view = read("view") || "public";
  const input = productions.find((p) => p.script.id === fresh);
  if (fresh && !input) throw Error("演出不存在");
  if (input && (mode !== "start" && mode !== "finish" || view !== "public")) {
    throw Error("开场请求无效");
  }
  let run = input ? db.create(input) : db.load(read("id"));
  if (run.play.participation) throw Error("请用入座入口重开");
  const current = views(run).find((v) => v.id === view);
  if (!current) throw Error("未知视角");
  const oldSize = replay(run, current.view).frames.length;
  if (mode !== "start") {
    run = advance(
      db,
      run,
      mode,
      input ? undefined : {
        requestId: read("request"),
        expectedRevision: Number(read("rev")),
        gameId: run.game.id,
      },
    );
  }
  const last = replay(run, current.view).frames.length;
  const cursor = mode === "finish" || mode === "start"
    ? 1
    : mode === "one"
    ? Math.min(oldSize + 1, last)
    : last;
  return new Response(null, {
    status: 303,
    headers: { location: navigate(run.game.id, view, "#" + cursor) },
  });
}

export function studio(db: Archive, programme: (r: Request) => Response) {
  const play = stage(db, "local", undefined, true);
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
    "referrer-policy": "same-origin",
  };
  return async (request: Request) => {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      return new Response(null, { status: 403 });
    }
    if (url.pathname === "/play") return play(request);
    if (url.pathname === "/programme") {
      return programme(new Request(new URL("/", url), { method: request.method }));
    }
    if (url.pathname !== "/" && url.pathname !== "/studio") return new Response(null, { status: 404 });
    try {
      if (request.method === "POST") {
        if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
        return await update(db, request);
      }
      if (request.method !== "GET") return new Response(null, { status: 405 });
      const result = reader(db, url);
      return typeof result === "string" ? new Response(result, { headers }) : result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "读取存档失败";
      return new Response(
        page(
          "排演未完成",
          "本机制作",
          `<h2 class="subheading">${escape(message)}</h2><a href="/studio">返回排演室</a>`,
        ),
        { status: 409, headers },
      );
    }
  };
}
