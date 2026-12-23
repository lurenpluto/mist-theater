import assert from "node:assert/strict";
import { prepare, schema } from "../app/ai/scene.ts";
import { evidencePayload, evidenceReader, evidenceSpec, type Trace } from "../app/ai/models.ts";
import { theater } from "../app/ai/service.ts";
import { castGame, partner, perspective, submit } from "../app/play/game.ts";
import { crossCheck, desk } from "../app/play/desk.ts";
import { stage } from "../app/play/server.ts";
import { Archive, command } from "../app/engine/store.ts";
import { facts } from "../app/engine/state.ts";
import { replay, type Run } from "../app/engine/play.ts";

const user = "room";
const service = "https://example.invalid";
const play = (seat: string | null = "gu", first = seat, id = "last-vote") =>
  castGame(id, seat, "practice", user, first);
function pick(run: Run, pattern: RegExp, line = "", cite = "无") {
  const t = prepare(run);
  const action = t.moves.find((m) => pattern.test(m.label));
  assert.ok(action, t.seat + " " + pattern + " " + t.moves.map((m) => m.label).join());
  return { move: action.code, expression: t.expressions[0], line, cite };
}
function step(db: Archive, run: Run, pattern: RegExp, line = "", cite = "无") {
  return db.step(command(run), pick(run, pattern, line, cite));
}
function open(db: Archive, run: Run) {
  while (run.game.phase === "opening") run = step(db, run, /公开陈述/, "我在 21:00 独自值机。");
  return run;
}
function until(db: Archive, run: Run, revision: number) {
  while (run.game.revision < revision) run = step(db, run, /沉默/);
  return run;
}

Deno.test("跨库存档分支只复制可见前缀和素材。旧请求幂等，续演与原局隔离", () => {
  const source = new Archive(":memory:"), target = new Archive(":memory:");
  try {
    const id = open(source, source.create(play("xiaoman"))).game.id;
    const start = source.load(id);
    step(source, start, /公开陈述/, "后续消息不能穿过分支。");
    const original = source.load(id);
    assert.throws(() => target.fork(source, id, 4, "other"), /no_access/);
    for (const invalid of [-1, 0.5, 5, 10]) {
      assert.throws(() => target.fork(source, id, invalid, user), /invalid_checkpoint/);
    }
    const run = target.fork(source, id, 4, user);
    const newId = run.game.id;
    assert.notEqual(newId, id);
    assert.deepEqual(run.game.parent, { gameId: id, throughEvent: start.log.at(-1)!.event.eventId });
    assert.deepEqual(
      run.log,
      start.log.map(({ event, frame }) => ({ event: { ...event, gameId: newId }, frame })),
    );
    assert.deepEqual(run.play, start.play);
    assert.equal(prepare(run).hash, prepare(start).hash);
    assert.throws(() => prepare(run, "compact"), /context_requires_tool/);
    assert.doesNotMatch(JSON.stringify(run), /后续消息不能穿过分支/);
    const request = run.log.filter((r) => r.event.kind === "action")[2].event;
    assert.ok(request.kind === "action");
    const input = { gameId: newId, requestId: request.requestId, expectedRevision: 2 };
    assert.deepEqual(target.step(input), run);
    assert.throws(() => target.step({ ...input, expectedRevision: 0 }), /不同进度/);
    const next = step(target, run, /沉默/);
    assert.equal(next.game.revision, 5);
    assert.equal(JSON.stringify(target.load(newId)), JSON.stringify(next));
    assert.deepEqual(source.load(id), original);
    assert.equal(target.list(user).length, 1);
    assert.equal(target.fork(target, newId, 0, user).game.phase, "opening");
  } finally {
    source.close();
    target.close();
  }
});

Deno.test("两案四人任选与旁观，逐步读档，密票和私愿按视角复现", async () => {
  const db = new Archive(":memory:");
  try {
    for (const id of ["last-vote", "empty-stage"]) {
      for (const seat of ["gu", "wei", "xiaoman", "shenlan", null]) {
        let run = db.create(play(seat, seat, id));
        assert.throws(() => perspective(run, "elsewhere"));
        if (seat) {
          await assert.rejects(
            partner(db, run, undefined, new AbortController().signal),
            /wrong_actor/,
          );
        }
        let inputs = 0;
        while (run.game.phase !== "closed") {
          const s = perspective(run, user);
          assert.deepEqual(
            s.frames,
            replay(run, seat ? { kind: "seat", seat } : { kind: "public" }).frames,
          );
          if (s.moves) {
            assert.equal(s.actor, seat);
            const option = s.moves.find((m) => m.kind === "accept" || m.kind === "investigate") ??
              s.moves[0];
            const answer = {
              move: option.code,
              expression: s.expressions![0],
              line: option.kind === "speak" ? "再听一次。" : "",
              cite: "无",
            };
            assert.throws(() => submit(db, run, "other", answer), /wrong_actor/);
            run = submit(db, run, user, answer);
            inputs++;
          } else run = (await partner(db, run, undefined, new AbortController().signal)).run;
          run = db.load(run.game.id);
        }
        assert.equal(inputs, seat ? seat === "gu" && id === "last-vote" ? 6 : 5 : 0);
        assert.equal(run.game.revision, id === "last-vote" ? 21 : 20);
        const s = perspective(run, user);
        assert.equal(s.frames.filter((f) => f.title.endsWith("的密票")).length, seat ? 1 : 0);
        assert.equal(s.frames.filter((f) => f.title.endsWith("的私愿")).length, seat ? 1 : 0);
        assert.equal(Object.keys(facts(run).votes).length, 4);
        assert.ok(!s.moves);
        assert.ok(!s.frames.some((f) => f.privateTo && (!seat || !f.privateTo.includes(seat))));
        assert.deepEqual(s.board, desk(run, seat));
      }
    }
    assert.equal(db.list().length, 0);
    assert.equal(db.list(user).length, 10);
  } finally {
    db.close();
  }
});

Deno.test("相纸换承诺，接受才移交，两人可见。拒绝、过期、撤回、守约和失信都可由存档重建", () => {
  const db = new Archive(":memory:");
  try {
    for (const status of ["declined", "expired", "withdrawn", "kept", "broken"]) {
      let run = open(db, db.create(play("gu", "wei")));
      run = step(db, run, /向顾团长提出交换.*相纸/);
      assert.ok(!facts(run).views.get("gu")!.has("foyer-print"));
      assert.equal(desk(run, "gu").deals.length, 1);
      assert.equal(desk(run, "xiaoman").deals.length, 0);
      assert.equal(desk(run, null).deals.length, 0);
      if (status === "declined") run = step(db, run, /谢绝/);
      else if (status === "expired" || status === "withdrawn") {
        run = until(db, run, 8);
        if (status === "withdrawn") run = step(db, run, /撤回提议并公开.*相纸/);
        run = until(db, run, 12);
      } else {
        run = step(db, run, /承诺保密.*相纸/);
        assert.equal(facts(run).holders.get("foyer-print"), "gu");
        assert.ok(desk(run, "gu").documents.find((d) => d.id === "foyer-print")?.held);
        assert.ok(!JSON.stringify(crossCheck(desk(run, "shenlan"))).includes("相纸"));
        assert.ok(!JSON.stringify(prepare(run)).includes("前厅留影相纸"));
        run = until(db, run, 9);
        assert.ok(!prepare(run).moves.some((m) => /私交.*相纸/.test(m.label)));
        run = until(db, run, 15);
        run = step(db, run, status === "broken" ? /违约公开.*相纸/ : /沉默/);
        run = step(db, run, /提名搜查沈岚/);
        assert.equal(desk(run, "wei").deals[0].trust, status === "broken" ? "失信" : "守信");
        assert.equal(
          desk(run, null).documents.some((d) => d.id === "foyer-print"),
          status === "broken",
        );
      }
      const loaded = db.load(run.game.id);
      assert.equal([...facts(loaded).deals.values()][0].status, status);
      assert.ok(!replay(run, { kind: "public" }).frames.some((f) => f.caption.includes("替我保密")));
      assert.deepEqual(desk(run, "gu"), desk(loaded, "gu"));
    }
  } finally {
    db.close();
  }
});

Deno.test("精简上下文保留本席记忆与行动，早期原话仍可查证，别人私聊在两种模式均不可见", () => {
  const db = new Archive(":memory:");
  try {
    let r = open(db, db.create(play("xiaoman")));
    r = step(db, r, /私聊.*沈岚/, "只有小满和沈岚知道蓝色戏服。");
    r = step(db, r, /私聊.*顾团长/, "请记住那把红伞。");
    while (r.game.revision < 10) r = step(db, r, /公开陈述/, "对一对时间。");
    const a = prepare(r), b = prepare(r, "compact");
    assert.equal(b.seat, "gu");
    assert.equal(b.driver, "xllm");
    const full = JSON.parse(a.prompt), short = JSON.parse(b.prompt);
    assert.deepEqual(short.已见行动, full.已见行动.slice(-3));
    assert.deepEqual(short.证物, full.证物.map((d: string[]) => d.slice(0, 3)));
    assert.deepEqual(short.亲历, full.亲历);
    assert.deepEqual(short.秘密, full.秘密);
    assert.deepEqual(schema(a), schema(b));
    assert.deepEqual(a.moves, b.moves);
    assert.match(a.prompt, /那把红伞/);
    assert.doesNotMatch(b.prompt, /那把红伞/);
    assert.match(evidencePayload(b), /那把红伞/);
    assert.equal(evidencePayload(b), evidencePayload(a));
    assert.doesNotMatch(a.prompt + b.prompt + evidencePayload(b), /蓝色戏服/);
  } finally {
    db.close();
  }
});

Deno.test("保留证物原文的短历史和定向查证只取本席见过的一项", () => {
  const db = new Archive(":memory:");
  try {
    let r = open(db, db.create(play("xiaoman")));
    r = step(db, r, /私聊.*沈岚/, "只有小满和沈岚知道蓝色戏服，19:15。");
    r = step(db, r, /私聊.*顾团长/, "老门口的红伞，21:09。");
    r = step(db, r, /公开陈述/, "白手帕在 21:10 留下。");
    while (r.game.revision < 10) r = step(db, r, /公开陈述/, "对一对时间。");
    const a = prepare(r),
      b = prepare(r, "history"),
      c = prepare(r, "combined"),
      d = prepare(r, "targeted");
    assert.equal(c.prompt, b.prompt);
    assert.equal(d.prompt, prepare(r, "compact").prompt);
    assert.deepEqual(JSON.parse(a.prompt).证物, JSON.parse(b.prompt).证物);
    assert.deepEqual(JSON.parse(a.prompt).已见行动.slice(-3), JSON.parse(b.prompt).已见行动);
    assert.doesNotMatch(b.prompt, /红伞|蓝色戏服|白手帕/);
    assert.equal(evidencePayload(a), evidencePayload(b));
    assert.deepEqual(evidenceSpec(c), evidenceSpec(d));
    const keys = evidenceSpec(c).args_schema.properties.query!.enum;
    assert.ok(keys.includes("T5") && keys.includes("老魏") && keys.includes("21:00-21:09"));
    assert.ok(!keys.includes("19:10-19:19"));
    for (const key of keys) assert.doesNotMatch(evidencePayload(c, key), /蓝色戏服/);
    const e = JSON.parse(evidencePayload(d, "E1"));
    assert.deepEqual(e, { 证物: [JSON.parse(evidencePayload(a)).证物[0]] });
    const quote = JSON.parse(evidencePayload(c, "T5"));
    assert.deepEqual(quote, { 证词: [a.lookup!.证词[4]] });
    assert.match(quote.证词[0][4], /红伞/);
    const person = JSON.parse(evidencePayload(c, "老魏"));
    assert.deepEqual(person.证词, a.lookup!.证词.filter((q) => q[2] === "老魏"));
    assert.doesNotMatch(JSON.stringify(person), /白手帕/);
    const time = evidencePayload(c, "21:00-21:09");
    assert.match(time, /红伞/);
    assert.doesNotMatch(time, /白手帕/);
    assert.match(evidencePayload(c, "21:10-21:19"), /白手帕/);
    const signal = new AbortController().signal;
    for (
      const args of [
        {},
        { query: "E999" },
        { query: "T0" },
        { query: "19:10-19:19" },
        { query: "E1", seat: "wei" },
        { query: ["E1"] },
        { target: "沈岚" },
      ]
    ) {
      const trace = { tools: 0, rejectedTools: 0 };
      const tool = evidenceReader(c, trace, signal);
      assert.throws(() => tool.call(args), /invalid_tool/);
      assert.deepEqual(trace, { tools: 0, rejectedTools: 1 });
      assert.throws(() => tool.call({ query: "E1" }), /invalid_tool/);
    }
    const trace: Trace = { tools: 0, rejectedTools: 0 };
    const reader = evidenceReader(c, trace, signal);
    assert.equal(reader.call({ query: "T5" }), evidencePayload(c, "T5"));
    assert.equal(trace.toolQuery, "T5");
    assert.throws(() => reader.call({ query: "T6" }), /invalid_tool/);
    assert.throws(() => evidencePayload(a, "T5"), /invalid_tool/);
  } finally {
    db.close();
  }
});

Deno.test("点选原话只允许相同听众，错选不推进，私聊不能用公开引用放大", () => {
  const db = new Archive(":memory:");
  try {
    let r = open(db, db.create(play("wei", "wei")));
    r = step(db, r, /私聊.*顾团长/, "相纸在我这儿。", "T1");
    const c = desk(r, "gu").claims.at(-1)!;
    assert.equal(c.public, false);
    assert.equal(desk(r, "shenlan").claims.length, 4);
    assert.throws(() => step(db, r, /公开陈述/, "不对。", c.key), /private_reference/);
    assert.throws(() => step(db, r, /私聊.*沈岚/, "你也听到了吗？", c.key), /private_reference/);
    assert.equal(db.load(r.game.id).game.revision, 5);
    r = step(db, r, /私聊.*老魏/, "请替我保管。", c.key);
    assert.equal(replay(r, { kind: "seat", seat: "wei" }).frames.at(-1)!.sources[0].eventId, c.eventId);
    assert.ok(!JSON.stringify(replay(r, { kind: "public" })).includes("相纸在我"));
  } finally {
    db.close();
  }
});

Deno.test("按可见记录倒推时间和对照值机说法，不能借查证读取别人持有的纸条", () => {
  const db = new Archive(":memory:");
  try {
    let r = open(db, db.create(play("gu", "gu", "empty-stage")));
    assert.equal(desk(r, "gu").timeline.filter((t) => t.label === "可能的启动时间").length, 4);
    r = step(db, r, /调查值班室/);
    assert.equal(desk(r, "gu").timeline.filter((t) => t.label.startsWith("待核对")).length, 3);
    assert.ok(!desk(r, null).timeline.some((t) => t.label.startsWith("待核对")));
    r = until(db, r, 8);
    r = step(db, r, /调查放音室/);
    assert.ok(desk(r, "gu").timeline.some((t) => t.label === "按记录倒推" && t.at === "21:00"));
    assert.equal(desk(r, null).timeline.filter((t) => t.label === "可能的启动时间").length, 4);
    assert.ok(!JSON.stringify(prepare(r).lookup).includes("按记录倒推"));
    assert.ok(!JSON.stringify(prepare(r).lookup).includes("自称值机"));
  } finally {
    db.close();
  }
});

Deno.test("口语钟点按本席看到的播出时刻换算，原话、疑问和私聊的边界不变", () => {
  const db = new Archive(":memory:");
  try {
    let r = db.create(play("gu", "gu", "empty-stage"));
    r = step(db, r, /公开陈述/, "只记十分钟延时。");
    r = step(db, r, /公开陈述/, "十点过十分？我九点零五值机，只调过音量。");
    r = step(db, r, /公开陈述/, "十点……不，九点十分，我没按过键。");
    r = step(db, r, /公开陈述/, "九点整是我独自值机，九点整。");
    const times = desk(r, null).timeline.filter((t) => t.label.startsWith("T"));
    assert.deepEqual(times.map((t) => t.at), ["21:00", "21:05", "21:10", "22:10"]);
    assert.ok(times.every((t) => t.label.includes("口语")));
    assert.equal(times[0].text, "九点整是我独自值机，九点整。");
    r = step(db, r, /调查值班室/);
    assert.ok(!desk(r, "gu").timeline.some((t) => t.label.startsWith("待核对")));
    r = step(db, r, /私聊.*顾团长/, "我九点零五值机。");
    assert.ok(
      crossCheck(desk(r, "gu")).时间线.some(([at, l]) => at === "21:05" && l.startsWith("待核对")),
    );
    assert.ok(!JSON.stringify(desk(r, "xiaoman")).includes("我九点零五值机。"));
    r = step(db, r, /公开陈述/, "上午九点整，21：10，晚上九点半，二十五点整。");
    const other = desk(r, null).timeline.filter((t) => t.label.startsWith("T5"));
    assert.deepEqual(other.map((t) => t.at), ["09:00", "21:10", "21:30"]);
    assert.ok(!desk(r, null).timeline.some((t) => t.label === "按记录倒推"));
  } finally {
    db.close();
  }
});

Deno.test("入座服务仅允许本人和公开漫画，阻止伪造请求、重复步骤、图片和笔记泄漏", async () => {
  const db = new Archive(":memory:");
  try {
    const app = stage(db, user, undefined, true);
    const origin = "http://127.0.0.1:18787";
    const path = origin + "/play";
    const get = (q = "") => app(new Request(path + q));
    const lobby = await (await get()).text();
    const ticket = lobby.match(/"ticket":"([a-f0-9-]+)"/)![1];
    const send = (q: string, value: unknown, code = ticket, from = origin) =>
      app(
        new Request(path + q, {
          method: "POST",
          headers: { origin: from, "content-type": "application/json", "x-mist-ticket": code },
          body: JSON.stringify(value),
        }),
      );
    const create = { action: "create", caseId: "last-vote", seat: "xiaoman", mode: "practice" };
    assert.equal((await send("", create, "wrong")).status, 403);
    assert.equal((await send("", create, ticket, service)).status, 403);
    assert.equal(db.list(user).length, 0);
    const { id } = await (await send("", create)).json();
    const q = "?id=" + id;
    const first = await (await get(q)).text();
    const r = db.load(id);
    const picture = db.images(replay(r, { kind: "seat", seat: "gu" })).jewel;
    assert.ok(picture);
    assert.ok(!lobby.includes(picture) && !first.includes(picture));
    assert.ok(!first.includes(r.play.story.roles.gu.secret));
    assert.equal((await get(q + "&read=director")).status, 403);
    assert.equal((await get(q + "&read=gu")).status, 403);
    assert.equal((await get(q + "&read=public")).status, 200);
    assert.equal((await get(q + "&read=xiaoman")).status, 200);
    const stranger = db.create(castGame("last-vote", "gu", "practice", "somebody"));
    assert.equal((await get("?id=" + stranger.game.id)).status, 404);
    const input = { action: "submit", revision: 0, answer: pick(r, /公开陈述/, "先等等。") };
    assert.equal((await send(q, { action: "next", revision: 0 })).status, 409);
    assert.equal((await send(q, input)).status, 200);
    assert.equal((await send(q, input)).status, 409);
    assert.equal(db.load(id).game.revision, 1);
    const g = db.create(play("gu"));
    assert.ok((await (await get("?id=" + g.game.id)).text()).includes(picture));
  } finally {
    db.close();
  }
});

Deno.test("安装版核验登录，重开和翻页不调用模型，并发续演只允许一次推理", async () => {
  const db = new Archive(":memory:");
  const wait = Promise.withResolvers<void>();
  const start = Promise.withResolvers<void>();
  let connects = 0, calls = 0, closes = 0;
  try {
    const handler = theater(db, ".local", {
      verify: (t) => Promise.resolve(t === "owner" ? Date.now() + 60000 : 0),
      connect: () => {
        connects++;
        return Promise.resolve({
          session: {
            route: () =>
              Promise.resolve({
                account: "test",
                sdk: "mock",
                routeMs: 0,
                exact: "mock@local",
                inventory: "1",
              }),
            host: () => {
              throw Error("not_expected");
            },
            chat: async () => {
              calls++;
              start.resolve();
              await wait.promise;
              return {
                status: "succeeded",
                message: {
                  role: "assistant",
                  content: [{
                    type: "text",
                    text: JSON.stringify({
                      move: "M1",
                      expression: "常态",
                      line: "先等等。",
                      cite: "无",
                    }),
                  }],
                },
              };
            },
          },
          close: () => {
            closes++;
            return Promise.resolve();
          },
        });
      },
    }, user);
    const id = db.create(castGame("last-vote", null, "model", user)).game.id;
    const path = "/ai/play?id=" + id;
    const get = (url = path, token = "owner") =>
      handler(
        new Request(service + url, { headers: { authorization: token ? "Bearer " + token : "" } }),
      );
    assert.equal((await get(path, "")).status, 401);
    assert.equal((await get(path, "visitor")).status, 403);
    assert.equal((await get("/ai/read/" + id + "/director.html")).status, 403);
    assert.equal((await get(path + "&read=gu")).status, 403);
    assert.equal((await get(path + "&read=public")).status, 200);
    const html = await (await get()).text();
    const ticket = html.match(/"ticket":"([a-f0-9-]+)"/)![1];
    const send = () =>
      handler(
        new Request(service + path, {
          method: "POST",
          headers: {
            authorization: "Bearer owner",
            "x-mist-ticket": ticket,
            "content-type": "application/json",
          },
          body: JSON.stringify({ action: "next", revision: 0 }),
        }),
      );
    assert.equal(connects, 0);
    const first = send();
    await start.promise;
    assert.equal((await send()).status, 409);
    wait.resolve();
    const res = await first;
    assert.equal(res.status, 200);
    assert.equal((await res.json()).revision, 1);
    assert.equal((await send()).status, 409);
    assert.equal((await get(path + "&read=public")).status, 200);
    assert.deepEqual([connects, calls, closes], [1, 1, 1]);
  } finally {
    wait.resolve();
    db.close();
  }
});
