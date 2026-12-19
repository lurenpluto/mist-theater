import { readFileSync } from "node:fs";
import { phases } from "../engine/frames.ts";
import { replay, type Run, type View } from "../engine/play.ts";
import type { Archive } from "../engine/store.ts";
import { escape } from "../programme.ts";

const css = readFileSync(new URL("./reader.css", import.meta.url), "utf8");
const player = readFileSync(new URL("./reader.js", import.meta.url), "utf8");
export function page(title: string, label: string, content: string, script = "") {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <meta name="color-scheme" content="dark">
 <title>${escape(title)} · 迷雾剧场</title><style>${css}</style></head><body>
 <main><header><div class="brand">
 <svg width="38" height="38" aria-hidden="true" viewBox="0 0 46 46" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 23 23 2 44 23 23 44ZM5 23Q23 3 41 23Q23 43 5 23ZM23 4V12M23 34V42"/><path fill="currentColor" d="M23 15 28 23 23 31 18 23Z"/></svg>
 迷雾剧场</div><div class="edition">雾港剧院 <i>◆</i> ${escape(label)}</div></header>
 ${content}</main>${script}</body></html>`;
}

export function views(run: Run) {
  return [
    { id: "public", label: "观众", view: { kind: "public" } },
    ...run.play.troupe.cast.map(({ id, name }) => ({
      id,
      label: name,
      view: { kind: "seat" as const, seat: id },
    })),
    { id: "director", label: "导演", view: { kind: "director" } },
  ] as const satisfies readonly { id: string; label: string; view: View }[];
}

export function comic(
  db: Archive,
  run: Run,
  viewId: string,
  options: { nav?: string; through?: number } = {},
) {
  const choice = views(run).find((v) => v.id === viewId);
  if (!choice) throw Error("未知视角");
  const book = replay(run, choice.view, options.through);
  const { troupe, story } = run.play;
  const cast = Object.fromEntries(
    troupe.cast.map(({ id, name, portrait: { left, right } }) => [id, { name, left, right }]),
  );
  const data = {
    schema: book.schema,
    gameId: book.gameId,
    view: book.view,
    frames: book.frames,
    cast,
    width: troupe.portraitSheet.width,
    phases,
    images: db.images(book),
  };
  const script = `<script type="application/json" id="book">${
    JSON.stringify(data).replaceAll("<", "\\u003c")
  }</script><script>${player}</script>`;
  const content = `${options.nav ?? ""}
 <section class="ribbon">
  <h1>${escape(story.opening.title)}</h1>
  <span class="view">${escape(choice.label)}视角</span>
  <button id="evidence" type="button">证物簿 <b id="count">0</b></button>
 </section>
 <nav id="acts" aria-label="按幕跳转"></nav>
 <article id="spread" aria-live="polite">
  <div class="visual"><div id="art"></div><div class="edge"></div><div class="film" id="stamp"></div>
    <div id="names"></div><div id="artTitle"></div></div>
  <div id="letter">
   <div class="byline"><span id="by"></span><small id="scope"></small></div>
   <div class="speech"><h2 id="words"></h2><p id="detail"></p></div>
   <div id="references"></div>
   <div class="folio"><span></span>◆<span></span></div>
  </div>
 </article>
 <div class="scrub"><span id="pageNo"></span><input aria-label="翻到指定一格" type="range" id="location" min="1" step="1"><span id="total"></span></div>
 <section class="controls"><button id="prev">‹　上一格</button><button id="auto">▶　连播</button><button id="next">下一格　›</button></section>
 <p class="hint">←　→ 翻页　 ·　 空格暂停　 ·　 本场原话与画面均来自存档</p>
 <dialog id="drawer"><form method="dialog"><h2>证物簿</h2><button aria-label="合上证物簿">关闭</button></form><div id="items"></div></dialog>`;
  return page(story.opening.title, "分镜回放", content, script);
}
