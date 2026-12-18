import assert from "node:assert/strict";
import { cases, troupe } from "../app/content/fogport/index.ts";
import { publicHandler } from "../app/main.ts";
import { auditionSheet, escape, programme } from "../app/programme.ts";
import { authorNotes } from "../tools/preview.ts";

Deno.test("匿名试词无案件与造型提示，台词顺序与人物册不同，展开后能核对", async () => {
  const sheet = await auditionSheet();
  const [visible, answers] = sheet.split("<details>");
  assert.doesNotMatch(sheet, /data:image|最后一票|空台报幕/);
  const lines = [...visible.matchAll(/<li>「(.*?)」<\/li>/g)].map((m) => m[1]);
  const castOrder = troupe.cast.map((c) => escape(c.audition));
  assert.deepEqual([...lines].sort(), [...castOrder].sort());
  assert.notDeepEqual(lines, castOrder);
  for (const c of troupe.cast) {
    assert.ok(answers.includes((lines.indexOf(escape(c.audition)) + 1) + "　" + c.name));
  }
});

Deno.test("节目册源文件仅含公开信息，制作手册另行收录身份、证物与谜底", async () => {
  const publicBook = await programme();
  const authorBook = await programme(new Map(cases.map((story) => [story.id, authorNotes(story)])));
  assert.match(publicBook, /data:image\/webp;base64,/);
  assert.doesNotMatch(publicBook, /<script|幕后手册|导演底稿|私人身份|玻璃珠|封匣照/);
  for (const actor of troupe.cast) {
    assert.ok(publicBook.includes(escape(actor.name)));
    assert.ok(publicBook.includes(escape(actor.audition)));
  }
  for (const story of cases) {
    assert.ok(publicBook.includes(escape(story.opening.premise)));
    assert.ok(publicBook.includes(escape(story.opening.question)));
    const hidden = [
      story.truth.reveal,
      story.truth.method,
      story.truth.motive,
      story.direction.alternatePath,
    ];
    for (const role of Object.values(story.roles)) {
      hidden.push(role.secret, role.wish, role.opening, role.dilemma, ...role.observations);
    }
    for (const item of story.evidence) {
      if (item.access.kind === "public") {
        assert.ok(publicBook.includes(escape(item.caption)));
      } else {
        hidden.push(item.title, item.caption);
      }
    }
    for (const text of hidden) {
      assert.ok(!publicBook.includes(escape(text)), story.id + " 公开页含私密内容 " + text);
      assert.ok(authorBook.includes(escape(text)), story.id + " 缺少制作资料 " + text);
    }
  }
});

Deno.test("公开入口仅提供节目册，不能下载案件源文件和本地制作手册", async () => {
  const book = await programme();
  const handle = publicHandler(book);
  const request = (path: string, method = "GET") =>
    handle(new Request("http://localhost" + path, { method }));
  assert.equal(await request("/").text(), book);
  assert.equal(await request("/?director=true").text(), book);
  const head = request("/", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(request("/", "POST").status, 405);
  for (
    const path of [
      "/content/fogport/cases/last-vote.ts",
      "/.local/mist-theater.html",
      "/.local/fogport.json",
      "/tools/preview.ts",
      "/art/storyboard.png",
    ]
  ) {
    assert.equal(request(path).status, 404);
  }
});
