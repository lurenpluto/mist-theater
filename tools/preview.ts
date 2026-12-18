import { cases, troupe } from "../app/content/fogport/index.ts";
import type { Mystery } from "../app/domain/content.ts";
import { checkBook, seatOpening } from "../app/domain/review.ts";
import { auditionSheet, escape, evidenceDetails, nameOf, programme } from "../app/programme.ts";

export function authorNotes(story: Mystery) {
  const { answer, investigations } = checkBook(troupe, story);
  const { direction, truth } = story;
  const titleOf = (id: string) => story.evidence.find((e) => e.id === id)!.title;
  const roles = troupe.cast.map((c) => {
    const { brief, held } = seatOpening(story, c.id);
    return `<details><summary>${escape(c.name)} · 私人身份</summary>
      <blockquote>「${escape(brief.opening)}」</blockquote>
      <dl><dt>你的秘密</dt><dd>${escape(brief.secret)}</dd>
      <dt>亲历线索</dt><dd>${brief.observations.map((s) => "<p>" + escape(s) + "</p>").join("")}</dd>
      <dt>手中证物</dt><dd>${held.map((e) => escape(e.title)).join("、") || "无"}</dd>
      <dt>个人目标</dt><dd>${escape(brief.wish)}</dd>
      <dt>取舍</dt><dd>${escape(brief.dilemma)}</dd></dl></details>`;
  }).join("");
  const evidence = story.evidence.filter((e) => e.access.kind !== "public").map((e) => {
    const a = e.access;
    const via = a.kind === "held"
      ? nameOf(a.holder) + "持有"
      : a.kind === "investigate"
      ? a.location + " · 先取得" + a.requires.map(titleOf).join("、")
      : "公开";
    return "<dt>" + escape(e.title) + "</dt><dd><h4>" + escape(via) + "</h4>" + evidenceDetails(e) +
      "</dd>";
  }).join("");
  const outline = truth.timeline.map((e) =>
    "<dt>" + escape(e.at) + "</dt><dd>" + escape(e.fact) + "</dd>"
  ).join("");
  return `<h3>幕后手册　<small>以下含剧透</small></h3>
    ${roles}
    <details><summary>非公开证物与取得条件</summary><dl>${evidence}</dl></details>
    <details><summary>导演底稿 · 真相与结局</summary>
    <blockquote>${escape(truth.reveal)}</blockquote>
    <dl><dt>责任人</dt><dd>${escape(nameOf(answer))}</dd>
    <dt>手法</dt><dd>${escape(truth.method)}</dd>
    <dt>动机</dt><dd>${escape(truth.motive)}</dd>
    ${outline}
    <dt>第一问</dt><dd>${escape(direction.incitingQuestion)}</dd>
    <dt>转折</dt><dd>${escape(direction.turningPoint)}</dd>
    <dt>沉默时</dt><dd>${escape(direction.alternatePath)}</dd>
    <dt>主动调查</dt><dd>${investigations.map((id) => escape(titleOf(id))).join(" → ")}</dd>
    <dt>查明</dt><dd>${escape(direction.endings.solved)}</dd>
    <dt>误判</dt><dd>${escape(direction.endings.mistaken)}</dd>
    <dt>未通过</dt><dd>${escape(direction.endings.undecided)}</dd></dl></details>`;
}

if (import.meta.main) {
  const dir = new URL("../.local/", import.meta.url);
  await Deno.mkdir(dir, { recursive: true });
  const book = await programme(new Map(cases.map((s) => [s.id, authorNotes(s)])));
  await Deno.writeTextFile(new URL("mist-theater.html", dir), book);
  await Deno.writeTextFile(new URL("programme.html", dir), await programme());
  await Deno.writeTextFile(new URL("audition.html", dir), await auditionSheet());
  await Deno.writeTextFile(
    new URL("fogport.json", dir),
    JSON.stringify({ schema: 1, troupe, cases }, null, 2) + "\n",
  );
  console.log("匿名试词 .local/audition.html");
  console.log("公开节目册 .local/programme.html");
  console.log("本地制作手册与完整案件数据（含剧透） .local/mist-theater.html、.local/fogport.json");
}
