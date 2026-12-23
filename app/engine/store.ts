import { readFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import type { Game, Replay } from "../domain/session.ts";
import { perform, start } from "./engine.ts";
import { configure } from "../ai/actors.ts";
import { digest } from "./hash.ts";
import type { Answer } from "../ai/scene.ts";
import type { Play, Production, RecordEntry, Run } from "./play.ts";

export interface Step {
  gameId: string;
  expectedRevision: number;
  requestId: string;
}

export function command(run: Run): Step {
  return { gameId: run.game.id, expectedRevision: run.game.revision, requestId: crypto.randomUUID() };
}

export interface Listing {
  id: string;
  title: string;
  script: string;
  phase: Game["phase"];
  revision: number;
  startedAt: string;
}

export class Archive {
  private db: DatabaseSync;
  constructor(path: string, { readOnly = false } = {}) {
    this.db = new DatabaseSync(path, { readOnly });
    try {
      this.db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;");
      const version = this.db.prepare("PRAGMA user_version").get()!.user_version;
      if (
        !readOnly && version === 0 &&
        !this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table'").get()
      ) {
        this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE shows(id TEXT PRIMARY KEY, game TEXT NOT NULL, play TEXT NOT NULL, startedAt TEXT NOT NULL);
        CREATE TABLE log(show TEXT REFERENCES shows(id), seq INTEGER NOT NULL, request TEXT, revision INTEGER, entry TEXT NOT NULL, PRIMARY KEY(show,seq), UNIQUE(show,request), UNIQUE(show,revision));
        CREATE TABLE assets(digest TEXT PRIMARY KEY, webp BLOB NOT NULL);
        PRAGMA user_version=1;
        COMMIT;`);
      } else if (version !== 1) throw Error("不支持的剧场存档版本 " + version);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  private write<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private append(run: Run, from: number, step?: Step) {
    const insert = this.db.prepare(
      "INSERT INTO log(show,seq,request,revision,entry) VALUES(?,?,?,?,?)",
    );
    let revision = step?.expectedRevision ?? 0;
    for (const row of run.log.slice(from)) {
      const e = row.event;
      insert.run(
        run.game.id,
        e.sequence,
        e.kind === "action" ? e.requestId : null,
        e.kind === "action" ? revision++ : null,
        JSON.stringify(row),
      );
    }
  }

  create(input: Production): Run {
    return this.write(() => {
      const play: Play = { ...structuredClone(input), assets: {} };
      const save = this.db.prepare("INSERT OR IGNORE INTO assets(digest,webp) VALUES(?,?)");
      for (const id of new Set(["cast", ...Object.values(play.pictures)])) {
        if (!/^[a-z0-9-]+$/.test(id)) throw Error("非法美术资源编号");
        const bytes = readFileSync(new URL("../art/" + id + ".webp", import.meta.url));
        const hash = digest(bytes);
        save.run(hash, bytes);
        play.assets[id] = { id, version: 1, digest: hash };
      }
      return this.insert(start(play));
    });
  }

  private insert(run: Run) {
    this.db.prepare("INSERT INTO shows VALUES(?,?,?,?)").run(
      run.game.id,
      JSON.stringify(run.game),
      JSON.stringify(run.play),
      run.game.parent ? new Date().toISOString() : run.log[0].event.at,
    );
    this.append(run, 0);
    return run;
  }

  fork(source: Archive, gameId: string, revision: number, owner: string, actors?: unknown) {
    const run = source.load(gameId);
    if (!owner || run.play.participation?.owner !== owner) throw Error("no_access");
    if (!Number.isSafeInteger(revision) || revision < 0 || revision >= run.game.revision) {
      throw Error("invalid_checkpoint");
    }
    const next = run.log.filter((r) => r.event.kind === "action")[revision].event;
    run.log = run.log.slice(0, next.sequence - 1);
    const last = run.log.at(-1)!;
    const id = crypto.randomUUID();
    run.game = {
      ...run.game,
      id,
      phase: last.frame.phase,
      revision,
      parent: { gameId, throughEvent: last.event.eventId },
    };
    for (const { event } of run.log) event.gameId = id;
    if (actors !== undefined) configure(run.play, actors);
    else if (run.play.actors) run.play.actors.spent = 0;
    return this.write(() => {
      if (source !== this) {
        for (const asset of Object.values(run.play.assets)) {
          if (this.db.prepare("SELECT 1 FROM assets WHERE digest=?").get(asset.digest)) continue;
          const bytes = source.db.prepare("SELECT webp FROM assets WHERE digest=?").get(asset.digest)
            ?.webp;
          if (!(bytes instanceof Uint8Array) || digest(bytes) !== asset.digest) {
            throw Error("missing_asset");
          }
          this.db.prepare("INSERT INTO assets VALUES(?,?)").run(asset.digest, bytes);
        }
      }
      return this.insert(run);
    });
  }

  list(owner?: string): Listing[] {
    return this.db.prepare(`SELECT id, json_extract(play,'$.story.opening.title') title,
      json_extract(play,'$.script.name') script, json_extract(game,'$.phase') phase,
      json_extract(game,'$.revision') revision, startedAt FROM shows WHERE json_extract(play,'$.participation.owner') IS ? ORDER BY rowid DESC`)
      .all(owner ?? null) as unknown as Listing[];
  }

  load(id: string): Run {
    const rows = this.db.prepare(
      "SELECT game,play,entry FROM shows JOIN log ON id=show WHERE id=? ORDER BY seq",
    ).all(id);
    if (!rows.length) throw Error("找不到本场存档");
    const game: Game = JSON.parse(String(rows[0].game));
    const play: Play = JSON.parse(String(rows[0].play));
    const log: RecordEntry[] = rows.map((r) => JSON.parse(String(r.entry)));
    if (
      game.schema !== 1 || game.id !== id ||
      game.revision !== log.filter((r) => r.event.kind === "action").length ||
      log.some(({ event: e, frame: f }, i) =>
        e.sequence !== i + 1 || e.gameId !== id || e.eventId !== f.eventId
      ) ||
      log.at(-1)!.frame.phase !== game.phase
    ) throw Error("存档记录不完整");
    if (play.actors !== undefined) {
      const { version, spent, ...options } = play.actors;
      if (version !== 1 || !Number.isSafeInteger(spent) || spent < 0 || spent > options.budget) {
        throw Error("invalid_actors");
      }
      configure(play, options);
      play.actors.spent = spent;
    }
    return { game, play, log };
  }

  reserve(step: Step, spent: number) {
    const result = this.db.prepare(`UPDATE shows
      SET play=json_set(play, '$.actors.spent', ? + 1)
      WHERE id=? AND json_extract(game,'$.revision')=?
        AND json_extract(play,'$.actors.spent')=?
        AND json_extract(play,'$.actors.budget')>?`).run(
      spent,
      step.gameId,
      step.expectedRevision,
      spent,
      spent,
    );
    if (result.changes !== 1) throw Error("budget_or_stale");
  }

  step(input: Step, answer?: Answer, actor?: RecordEntry["actor"]): Run {
    return this.write(() => {
      const { gameId, expectedRevision, requestId } = input;
      const run = this.load(gameId);
      const prior = this.db.prepare("SELECT revision FROM log WHERE show=? AND request=?").get(
        gameId,
        requestId,
      );
      if (prior) {
        if (prior.revision !== expectedRevision) throw Error("同一请求号对应不同进度");
        return run;
      }
      const from = run.log.length;
      perform(run, expectedRevision, requestId, answer);
      if (actor) run.log[from].actor = actor;
      this.append(run, from, input);
      this.db.prepare("UPDATE shows SET game=? WHERE id=?").run(JSON.stringify(run.game), gameId);
      return run;
    });
  }

  images(book: Pick<Replay, "frames">, from = 0) {
    const images: Record<string, string> = {};
    const get = this.db.prepare("SELECT webp FROM assets WHERE digest=?");
    const sent = new Set(book.frames.slice(0, from).flatMap((f) => f.panels.map((p) => p.image?.id)));
    for (const { panels } of book.frames.slice(from)) {
      for (const { image } of panels) {
        if (!image || sent.has(image.id) || images[image.id]) continue;
        const bytes = get.get(image.digest)?.webp;
        if (!(bytes instanceof Uint8Array) || digest(bytes) !== image.digest) continue;
        images[image.id] = "data:image/webp;base64," + Buffer.from(bytes).toString("base64");
      }
    }
    return images;
  }
}
