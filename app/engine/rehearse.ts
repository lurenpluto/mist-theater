import type { Run } from "./play.ts";
import { type Archive, command, type Step } from "./store.ts";

export function advance(
  db: Archive,
  run: Run,
  mode: "one" | "until-publication" | "finish",
  first?: Step,
): Run {
  if (first) {
    if (first.gameId !== run.game.id) throw Error("请求局号不符");
    if (first.expectedRevision !== run.game.revision) return db.step(first);
  }
  while (run.game.phase !== "closed") {
    if (mode === "until-publication" && run.game.phase === "confrontation") break;
    run = db.step(first ?? command(run));
    if (mode === "one") break;
    first = undefined;
  }
  return run;
}
