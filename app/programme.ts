import type { CharacterCard, Evidence } from "./domain/content.ts";
import { cases, troupe } from "./content/fogport/index.ts";
import { publicOpening } from "./domain/review.ts";

const names = new Map(troupe.cast.map((c) => [c.id, c.name]));
export function nameOf(id: string) {
  const name = names.get(id);
  if (!name) throw Error("未知角色 " + id);
  return name;
}

export function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll(
    '"',
    "&quot;",
  );
}

export function evidenceDetails({ clue, caption }: Evidence) {
  let entry = "";
  switch (clue.kind) {
    case "admission":
    case "alibi":
      entry = clue.people.map(nameOf).join("、");
      break;
    case "recording":
      entry = "播出 " + clue.playedAt + "　可延时 " + clue.settings.join(" / ") + " 分钟";
      break;
    case "shift":
      entry = clue.slots.map((s) => s.at + " " + nameOf(s.operator)).join("　");
      break;
    case "timer":
      entry = "延时 " + clue.minutes + " 分钟";
      break;
  }
  return (entry ? "<b>" + escape(entry) + "</b>" : "") + "<p>" + escape(caption) + "</p>";
}

function tabs(group: string, items: { title: string; content: string }[]) {
  return '<div class="tabs ' + group + '">' + items.map((item, index) => {
    const key = group + "-" + index;
    return '<input type="radio" name="' + group + '" id="' + key + '" ' +
      (index === 0 ? "checked" : "") + ">" +
      '<label for="' + key + '">' + escape(item.title) + '</label><div class="pane">' + item.content +
      "</div>";
  }).join("") + "</div>";
}

function actor(c: CharacterCard, index: number) {
  const sheet = troupe.portraitSheet;
  const width = c.portrait.right - c.portrait.left;
  const offset = c.portrait.left / (sheet.width - width) * 100;
  const style = "aspect-ratio:" + width + "/" + sheet.height + ";background-size:" +
    sheet.width / width * 100 + "% 100%;background-position:" + offset + "% 0";
  const relations = Object.entries(c.relations).map(([id, line]) =>
    "<dt>" + escape(nameOf(id)) + "</dt><dd>" + escape(line) + "</dd>"
  ).join("");
  return `<article class="actor">
    <figure><span class="serial">Nº ${String(index + 1).padStart(2, "0")}</span>
      <div class="portrait" role="img" aria-label="${
    escape(c.portrait.signature)
  }" style="${style}"></div>
    </figure>
    <div class="copy">
      <div class="eyebrow">雾港剧院　／　${c.age} 岁</div>
      <h2>${escape(c.name)}<small>${escape(c.job)}</small></h2>
      <div class="traits">${c.traits.map(escape).join(" · ")}</div>
      <blockquote>「${escape(c.audition)}」</blockquote>
      <dl><dt>在意的事</dt><dd>${escape(c.priority)}</dd>
      <dt>说话习惯</dt><dd>${escape(c.speech.rhythm)}${escape(c.speech.manner)}</dd>
      <dt>被追问时</dt><dd>${escape(c.speech.pressure)}</dd></dl>
      <details><summary>人物关系</summary><dl>${relations}</dl></details>
      <details><summary>演出提示与同场试词</summary>
        <dl><dt>同题试词</dt><dd>${escape(troupe.auditionPrompt)}</dd>
        <dt>声线</dt><dd>${escape(c.performance.voice)}</dd>
        <dt>习惯动作</dt><dd>${escape(c.performance.gesture)}</dd>
        <dt>表情规划</dt><dd>${c.performance.expressions.map(escape).join("、")}</dd>
        <dt>表演边界</dt><dd>${escape(c.speech.avoid)}</dd></dl>
      </details>
    </div>
  </article>`;
}

function audition() {
  const lines = troupe.cast.toSorted((a, b) => a.audition.localeCompare(b.audition, "zh-Hans"));
  return `<article class="case audition">
    <div class="eyebrow">同场试词　／　四段独白</div>
    <h2>灯灭的十秒</h2><p>${escape(troupe.auditionPrompt)}</p>
    <h4>猜猜每句是谁说的</h4>
    <p>${troupe.cast.map((c) => escape(c.name) + "（" + escape(c.job) + "）").join("、")}</p>
    <ol>${lines.map((c) => "<li>「" + escape(c.audition) + "」</li>").join("")}</ol>
    <details><summary>核对人物和说话习惯</summary><dl>${
    lines.map((c, i) =>
      "<dt>" + (i + 1) + "　" + escape(c.name) + "</dt><dd>" + escape(c.speech.rhythm) + "</dd>"
    ).join("")
  }</dl></details></article>`;
}

const stylesheet = new URL("./programme.css", import.meta.url);

export async function auditionSheet() {
  return page(
    await Deno.readTextFile(stylesheet),
    '<div class="book"><div class="pane">' + audition() + "</div></div>",
    "匿名试词",
  );
}

export async function programme(notes?: ReadonlyMap<string, string>) {
  const [css, bytes] = await Promise.all([
    Deno.readTextFile(stylesheet),
    Deno.readFile(new URL(troupe.portraitSheet.path, import.meta.url)),
  ]);
  const cast = tabs("cast", troupe.cast.map((c, i) => ({ title: c.name, content: actor(c, i) })));
  const stories = tabs(
    "stories",
    cases.map(publicOpening).map((story, index) => ({
      title: story.title,
      content: `<article class="case">
      <div class="eyebrow">案件 ${String(index + 1).padStart(2, "0")}　／　${
        escape(story.location)
      }</div>
      <h2>${escape(story.title)}</h2>
      <p>${escape(story.premise)}</p>
      <blockquote>${escape(story.question)}</blockquote>
      <dl><dt>表决</dt><dd>${
        story.ballot === "search" ? "提名一人，密投是否搜查其行李" : "四人密投，各自指认一人或弃权"
      }。至少 ${story.majority} 票通过。</dd>
      <dt>调查机会</dt><dd>全场共 ${story.investigationLimit} 次主动调查</dd>
      ${
        story.evidence.map((e) =>
          "<dt>公开证据</dt><dd><h4>" + escape(e.title) + "</h4>" + evidenceDetails(e) + "</dd>"
        ).join("")
      }</dl>
      ${notes?.get(story.id) ?? ""}</article>`,
    })),
  );
  const content = tabs("book", [
    { title: "人物册", content: cast },
    { title: "案件簿", content: stories },
    { title: "试词台", content: audition() },
  ]);
  const art = `:root{--cast:url("data:image/webp;base64,${bytes.toBase64()}")}`;
  return page(art + css, content, notes ? "本地制作手册 · 含谜底" : "剧场节目册");
}

function page(css: string, content: string, edition: string) {
  return `<!doctype html><html lang="zh-CN"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>迷雾剧场 · 雾港剧院 · ${edition}</title>
  <style>${css}</style>
  </head><body><main>
    <header><div class="mark">
    <svg viewBox="0 0 46 46" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 23 23 2 44 23 23 44ZM5 23Q23 3 41 23Q23 43 5 23ZM23 4V12M23 34V42"/><path fill="currentColor" d="M23 15 28 23 23 31 18 23Z"/></svg>
    <h1>迷雾剧场</h1></div>
    <div class="edition">第一季　雾港剧院<span>${edition}</span></div></header>
    ${content}
    <footer><span>雾港剧院</span><i></i>◆<i></i><span>定角与定案　0.0</span></footer>
  </main></body></html>`;
}
