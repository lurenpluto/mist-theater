import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { productions } from "../app/content/fogport/productions.ts";
import { replay, type Run, schedule } from "../app/engine/play.ts";
import { advance } from "../app/engine/rehearse.ts";
import { facts, seatState } from "../app/engine/state.ts";
import { Archive, command } from "../app/engine/store.ts";
import { comic, views } from "../app/reader/page.ts";
import { studio } from "../app/studio.ts";
import { publicHandler } from "../app/main.ts";

const [show, keep, refuse, stage] = productions;
function temporary(fn: (path: string) => void) {
  Deno.mkdirSync(".local", { recursive: true });
  const dir = Deno.makeTempDirSync({ dir: ".local", prefix: "rehearsal-test-" });
  try {
    fn(dir + "/test.sqlite");
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
}

function result(run: Run) {
  const last = run.log.find((r) => r.event.kind === "reveal")?.event;
  const tally = run.log.find((r) => r.event.kind === "tally")?.event;
  assert.ok(last?.kind === "reveal" && tally?.kind === "tally");
  return { verdict: last.verdict, counts: tally.counts, abstain: tally.abstentions };
}

Deno.test("两案共用阶段、席位与结算，三种相纸选择分别得到三票、两票、三票", () => {
  const db = new Archive(":memory:");
  try {
    for (const [i, prod] of productions.entries()) {
      const run = advance(db, db.create(prod), "finish");
      const { game, log } = run;
      assert.equal(game.phase, "closed");
      assert.equal(game.revision, schedule(prod).length);
      assert.deepEqual(log.flatMap(({ event: e }) => e.kind === "phase" ? [e.phase] : []), [
        "opening",
        "investigation",
        "confrontation",
        "ballot",
        "reveal",
        "closed",
      ]);
      assert.equal(new Set(log.map((x) => x.event.eventId)).size, log.length);
      assert.deepEqual(log.map((x) => x.event.sequence), log.map((_, i) => i + 1));
      assert.equal(log.filter((r) => r.event.kind === "wish").length, 4);
      assert.equal(log.filter((r) => r.event.kind === "tally").length, 1);
      assert.equal(log.filter((r) => r.event.kind === "reveal").length, 1);
      for (const c of prod.troupe.cast) {
        assert.equal(game.seats[c.id].kind, "script");
        const actions = log.flatMap(({ event: e }) =>
          e.kind === "action" && e.actor === c.id ? [e.action] : []
        );
        const line = actions[0];
        assert.ok(line.kind === "speak" && line.text === prod.story.roles[c.id].opening);
        assert.equal(actions.filter((a) => a.kind === "vote").length, 1);
      }
      const { counts, verdict } = result(run);
      assert.equal(counts[prod.story.truth.responsible], [3, 2, 3, 4][i]);
      assert.equal(verdict.outcome, prod === keep ? "undecided" : "solved");
      const { disclosed } = facts(run);
      if (prod === refuse) assert.ok(disclosed.has("foyer-negative") && !disclosed.has("foyer-print"));
      if (prod === keep) assert.deepEqual([...disclosed.keys()], ["entry"]);
      if (prod === stage) {
        assert.deepEqual([...disclosed.keys()], ["broadcast", "roster", "timer-slip"]);
      }
      assert.equal(views(run).length, 6);
      for (const { view } of views(run)) {
        const frames = replay(run, view).frames;
        const seen = new Set<string>();
        for (const f of frames) {
          if (f.privateTo && view.kind !== "director") {
            assert.ok(view.kind === "seat" && f.privateTo.includes(view.seat));
          }
          for (const s of f.sources) assert.ok(seen.has(s.eventId));
          seen.add(f.eventId);
        }
        assert.equal(frames.at(-1)?.phase, "closed");
      }
      assert.throws(() => db.step(command(run)), /已结束/);
    }
    assert.equal(db.list().length, 4);
  } finally {
    db.close();
  }
});

Deno.test("在出示前关闭 SQLite，恢复持有权、私下原话、进度与引用，重试和过期请求不重复出示", () =>
  temporary((path) => {
    let db = new Archive(path);
    try {
      const before = advance(db, db.create(show), "until-publication");
      assert.equal(before.game.revision, 12);
      const key = command(before);
      const gu = seatState(before, "gu");
      const wei = seatState(before, "wei");
      const xiao = seatState(before, "xiaoman");
      assert.ok(gu.heldEvidence.includes("foyer-print"));
      assert.ok(wei.knownEvidence.includes("foyer-print") && !wei.heldEvidence.includes("foyer-print"));
      assert.deepEqual(xiao.knownEvidence, ["entry"]);
      assert.ok(
        xiao.knowledge.some((k) => k.kind === "claim" && k.speaker === "gu" && k.text.includes("担保")),
      );
      const oldBook = comic(db, before, "public");
      assert.doesNotMatch(oldBook, /foyer-print|seal-photo|电话号码|两颗蓝玻璃珠|jewel/);
      assert.doesNotMatch(comic(db, before, "xiaoman"), /前厅留影相纸|电话号码|jewel/);
      assert.match(comic(db, before, "gu"), /电话号码/);
      db.close();
      db = new Archive(path);
      const restored = db.load(key.gameId);
      assert.deepEqual(seatState(restored, "gu"), gu);
      assert.deepEqual(
        restored.log.map((r) => r.event.eventId),
        before.log.map((r) => r.event.eventId),
      );
      const after = db.step(key);
      assert.ok(seatState(after, "xiaoman").knownEvidence.includes("foyer-print"));
      assert.equal(comic(db, after, "public", { through: before.log.length }), oldBook);
      assert.deepEqual(
        db.step(key).log.map((r) => r.event.eventId),
        after.log.map((r) => r.event.eventId),
      );
      assert.throws(() => db.step({ ...key, requestId: "other" }), /过期/);
      assert.throws(() => db.step({ ...key, expectedRevision: 13 }), /不同进度/);
      db.close();
      db = new Archive(path);
      const finished = advance(db, db.step(key), "finish");
      assert.equal(result(finished).counts.shenlan, 3);
      assert.equal(
        finished.log.filter(({ event: e }) => e.kind === "action" && e.action.kind === "publish")
          .length,
        1,
      );
      assert.equal(comic(db, finished, "public", { through: before.log.length }), oldBook);
      assert.doesNotMatch(comic(db, finished, "public"), /电话号码|私交给|的密票|的私愿|seal-photo/);
      assert.doesNotMatch(comic(db, finished, "xiaoman"), /电话号码|私交给|老魏的密票|老魏的私愿/);
      assert.match(comic(db, finished, "director"), /私交给顾团长/);
    } finally {
      db.close();
    }
  }));

Deno.test("投票过半时重开，选票仍密封，最后一票与结算要么全部写入，要么全部回滚", () =>
  temporary((path) => {
    let db = new Archive(path);
    try {
      let run = db.create(stage);
      while (run.game.revision < schedule(stage).length - 1) run = db.step(command(run));
      assert.equal(Object.keys(facts(run).votes).length, 3);
      assert.doesNotMatch(comic(db, run, "public"), /的密票|开票结果|的私愿/);
      db.close();
      db = new Archive(path);
      const inspect = new DatabaseSync(path);
      try {
        inspect.exec(
          "CREATE TRIGGER fail BEFORE UPDATE ON shows BEGIN SELECT RAISE(ABORT,'fail-commit'); END;",
        );
        const key = command(run);
        assert.throws(() => db.step(key), /fail-commit/);
        assert.deepEqual(db.load(run.game.id).log, JSON.parse(JSON.stringify(run.log)));
        inspect.exec("DROP TRIGGER fail");
        const closed = db.step(key);
        assert.equal(result(closed).counts.wei, 4);
        assert.equal(db.step(key).game.phase, "closed");
        assert.equal(closed.log.filter((r) => r.event.kind === "tally").length, 1);
      } finally {
        inspect.close();
      }
    } finally {
      db.close();
    }
  }));

Deno.test("不允许公开引用私证、私下原话、错人出示和跳过调查条件", () => {
  const db = new Archive(":memory:");
  try {
    for (const kind of ["private", "speaker", "holder", "order"]) {
      const input = structuredClone(kind === "order" ? stage : show);
      input.script.investigation = kind === "private"
        ? [{ seat: "gu", kind: "speak", text: "证据。", cite: ["seal-photo"] }]
        : kind === "speaker"
        ? [{ seat: "gu", kind: "speak", target: "wei", whisper: true, text: "秘密" }, {
          seat: "xiaoman",
          kind: "speak",
          text: "听到了",
          quote: "gu",
        }]
        : kind === "holder"
        ? [{ seat: "gu", kind: "publish", evidenceId: "foyer-print" }]
        : [{ seat: "gu", kind: "investigate", evidenceId: "timer-slip" }];
      const run = db.create(input);
      assert.throws(() => advance(db, run, "finish"), /不能引用|不可引用|权限|调查条件/);
      const left = db.load(run.game.id);
      assert.equal(left.game.phase, "investigation");
      assert.throws(() => replay(left, { kind: "seat", seat: "ghost" }), /席位/);
      assert.throws(() => replay(left, { kind: "public" }, left.log.length + 1), /超出/);
    }
  } finally {
    db.close();
  }
});

Deno.test("空台报幕更换延时档位后改投另一人，旧案的同一局号、原画和分镜不变", () =>
  temporary((path) => {
    let db = new Archive(path);
    try {
      const variant = structuredClone(stage);
      const old = advance(db, db.create(variant), "finish");
      const frozen = comic(db, old, "director");
      variant.story.version++;
      variant.story.id = "another-recording";
      const slip = variant.story.evidence.find((e) => e.clue.kind === "timer")!;
      slip.clue = { kind: "timer", minutes: 5 };
      variant.story.truth.responsible = "shenlan";
      variant.story.truth.reveal = "测试局 · 五分钟";
      variant.story.direction.endings.solved = "记录与交班表吻合。";
      variant.story.roles.gu.opening = "改版试验";
      const changed = advance(db, db.create(variant), "finish");
      assert.equal(result(changed).counts.shenlan, 4);
      assert.notEqual(changed.game.mystery.digest, old.game.mystery.digest);
      db.close();
      db = new Archive(path);
      assert.equal(comic(db, db.load(old.game.id), "director"), frozen);
      assert.equal(result(db.load(old.game.id)).counts.wei, 4);
    } finally {
      db.close();
    }
  }));

Deno.test("不能用空白游戏覆盖未知版本的存档", () =>
  temporary((path) => {
    const sql = new DatabaseSync(path);
    sql.exec("PRAGMA user_version=2");
    sql.close();
    assert.throws(() => new Archive(path), /不支持/);
  }));

Deno.test("本机排演室按请求逐步演出，公开服务没有制作或存档入口", async () => {
  const db = new Archive(":memory:");
  const origin = "http://127.0.0.1:18787";
  const local = studio(db, publicHandler("public"));
  const call = (params: Record<string, string>, caller = origin) =>
    local(
      new Request(origin + "/studio", {
        method: "POST",
        headers: { origin: caller },
        body: new URLSearchParams(params),
      }),
    );
  try {
    assert.equal(
      (await call({ script: show.script.id, mode: "start" }, "http://example.org")).status,
      403,
    );
    assert.equal(db.list().length, 0);
    assert.equal((await call({ script: show.script.id, mode: "start" })).status, 303);
    const { id } = db.list()[0];
    const params = { id, mode: "one", rev: "0", request: "1" };
    assert.equal((await call(params)).status, 303);
    assert.equal((await call(params)).status, 303);
    assert.equal(db.load(id).game.revision, 1);
    assert.equal((await call({ ...params, request: "2" })).status, 409);
    assert.equal((await local(new Request(origin + "/.local/theater.sqlite"))).status, 404);
    assert.equal(publicHandler("public")(new Request(origin + "/studio?id=" + id)).status, 404);
    assert.equal(await (await local(new Request(origin + "/programme"))).text(), "public");
  } finally {
    db.close();
  }
});

Deno.test("改坏存档中的图片时不把错误字节送进页面，原话与票数仍可回看", () =>
  temporary((path) => {
    const db = new Archive(path);
    try {
      const run = advance(db, db.create(show), "finish");
      const view = { kind: "public" } as const;
      const frames = replay(run, view);
      assert.ok(db.images(frames).question);
      const sql = new DatabaseSync(path);
      try {
        sql.prepare("UPDATE assets SET webp = x'010203' WHERE digest=?").run(
          run.play.assets.question.digest,
        );
      } finally {
        sql.close();
      }
      const again = db.load(run.game.id);
      const images = db.images(replay(again, view));
      assert.ok(images.cast && !images.question);
      assert.deepEqual(replay(again, view).frames, JSON.parse(JSON.stringify(frames.frames)));
      assert.equal(result(again).counts.shenlan, 3);
      assert.ok(comic(db, again, "public").includes("师父，这两个名字里只剩一个人了。"));
    } finally {
      db.close();
    }
  }));

Deno.test("多次转交后，只有共同见过的那次交付能作为私聊依据", () => {
  const db = new Archive(":memory:");
  try {
    const prod = structuredClone(show);
    prod.script.investigation = [
      { kind: "give", seat: "wei", to: "gu", evidenceId: "foyer-print" },
      { kind: "give", seat: "gu", to: "shenlan", evidenceId: "foyer-print" },
      {
        kind: "speak",
        seat: "gu",
        target: "wei",
        whisper: true,
        text: "这张照片，只有我们知道？",
        cite: ["foyer-print"],
      },
    ];
    const run = advance(db, db.create(prod), "until-publication");
    const a = replay(run, { kind: "seat", seat: "wei" }).frames;
    const line = a.find((f) => f.caption.includes("只有我们知道"))!;
    assert.equal(line.sources[0].eventId, a.find((f) => f.title === "老魏私交给顾团长")?.eventId);
    assert.equal(a.some((f) => f.title === "顾团长私交给沈岚"), false);
    assert.equal(seatState(run, "gu").heldEvidence.includes("foyer-print"), false);
    assert.throws(() => db.step(command(run)), /权限/);
  } finally {
    db.close();
  }
});
