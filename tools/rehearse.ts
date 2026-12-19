import { mkdirSync, writeFileSync } from "node:fs";
import { productions } from "../app/content/fogport/productions.ts";
import { Archive, command } from "../app/engine/store.ts";
import { advance } from "../app/engine/rehearse.ts";
import { comic, page, views } from "../app/reader/page.ts";
import type { Run } from "../app/engine/play.ts";
import { escape } from "../app/programme.ts";
import { phases } from "../app/engine/frames.ts";

const root = ".local/replays";
export function exportRun(db: Archive, run: Run, directory = root) {
  const { game, play } = run;
  const dir = directory + "/" + game.id;
  mkdirSync(dir, { recursive: true });
  const player = play.participation;
  const links = views(run).filter((v) => !player || v.id === "public" || v.id === player.seat).map(
    ({ id, label }) => {
      writeFileSync(dir + "/" + id + ".html", comic(db, run, id));
      return `<a href="${id}.html">${label}</a>`;
    },
  ).join("");
  const ticket = `<div class="ticket"><small>${
    phases[game.phase]
  }　·　${game.revision} 次行动</small><h2>${escape(play.story.opening.title)}</h2>
  <p>${escape(play.script.name)}　 /　 ${game.id.slice(0, 8)}</p>
  <div class="strip">${links}</div></div>`;
  writeFileSync(dir + "/index.html", page("本场视角", "本地存档", ticket));
  const tally = run.log.find((r) => r.event.kind === "tally");
  console.log(
    game.id,
    play.story.opening.title,
    play.script.name,
    game.revision + " 步",
    phases[game.phase],
    tally?.frame.caption ?? "",
  );
  return ticket.replaceAll('href="', 'href="' + game.id + "/");
}

function perform(db: Archive, args: string[]) {
  const [op, id, n] = args;
  if (op === "list") {
    for (const row of db.list()) {
      console.log(row.id, row.title, row.script, phases[row.phase], row.revision);
    }
    return;
  }
  if (!op) {
    const cards = productions.map((prod) => exportRun(db, advance(db, db.create(prod), "finish")));
    const content = `<div class="ribbon"><h1>本场漫画</h1></div>
    <p>先看观众版，再读某个人物的私下经历。导演版包含所有人的身份、私话和选票。</p>
    <div class="shelf" style="margin-top:24px">${cards.join("")}</div>
    <p class="hint">本机制作资料　 ·　 对外分享只选单场的 public.html</p>`;
    Deno.writeTextFileSync(root + "/index.html", page("本场漫画", "本地排演", content));
    console.log(root + "/index.html");
    return;
  }
  if (!id || !["start", "resume", "export"].includes(op)) {
    throw Error("请指定 start 脚本号、resume 局号或 export 局号");
  }
  const steps = n === undefined ? (op === "start" ? 0 : Infinity) : Number(n);
  if (n !== undefined && (!Number.isSafeInteger(steps) || steps < 0)) throw Error("步数需要非负整数");
  const prod = productions.find((p) => p.script.id === id);
  if (op === "start" && !prod) throw Error("脚本不存在");
  let run = op === "start" ? db.create(prod!) : db.load(id);
  if (op !== "export") {
    for (let i = 0; i < steps && run.game.phase !== "closed"; i++) run = db.step(command(run));
  }
  exportRun(db, run);
  console.log(root + "/" + run.game.id + "/index.html");
}

if (import.meta.main) {
  Deno.mkdirSync(root, { recursive: true });
  const db = new Archive(".local/theater.sqlite");
  try {
    perform(db, Deno.args);
  } finally {
    db.close();
  }
}
