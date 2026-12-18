import assert from "node:assert/strict";
import { cases, troupe } from "../app/content/fogport/index.ts";
import {
  candidates,
  checkBook,
  publicOpening,
  reviewBallot,
  seatOpening,
} from "../app/domain/review.ts";
import type { Mystery } from "../app/domain/content.ts";

const [vote, stage] = cases;
const ids = troupe.cast.map((c) => c.id);
const clues = (story: Mystery, ...names: string[]) =>
  story.evidence.filter((e) => names.includes(e.id));
const suspects = (story: Mystery, ...names: string[]) => candidates(ids, clues(story, ...names));

Deno.test("同一剧团四人，两套各自独立的身份及私愿", () => {
  assert.deepEqual(ids, ["gu", "shenlan", "xiaoman", "wei"]);
  assert.equal(new Set(troupe.cast.map((c) => c.audition)).size, 4);
  assert.equal(new Set(cases.map((c) => c.id)).size, 2);
  for (const cast of troupe.cast) {
    const id = cast.id;
    assert.equal(Object.keys(cast.relations).length, 3);
    assert.notEqual(vote.roles[id].secret, stage.roles[id].secret);
    assert.notEqual(vote.roles[id].wish, stage.roles[id].wish);
    assert.ok(cast.speech.pressure && cast.speech.avoid && cast.performance.gesture);
  }
  for (const story of cases) {
    assert.deepEqual(JSON.parse(JSON.stringify(story)), story);
    assert.deepEqual(Object.keys(story.roles).sort(), [...ids].sort());
  }
});

Deno.test("开场仅发公示证据和本席资料，保留条件与底稿不交给演员", () => {
  for (const story of cases) {
    const opening = publicOpening(story);
    const serial = JSON.stringify(opening);
    assert.ok(!serial.includes(story.truth.reveal));
    for (const id of ids) {
      const seat = seatOpening(story, id);
      assert.ok(!serial.includes(seat.brief.secret));
      assert.equal("condition" in seat.brief, false);
      const scoped = JSON.stringify(seat);
      for (const other of ids.filter((k) => k !== id)) {
        assert.ok(!scoped.includes(story.roles[other].secret));
      }
      for (const e of story.evidence) {
        assert.equal(serial.includes(e.caption), e.access.kind === "public");
        assert.equal(
          scoped.includes(e.caption),
          e.access.kind === "public" || e.access.kind === "held" && e.access.holder === id,
        );
      }
    }
    assert.throws(() => seatOpening(story, "toString"), /席位/);
  }
  assert.deepEqual(seatOpening(vote, "gu").held.map((e) => e.id), ["seal-photo"]);
  assert.deepEqual(seatOpening(vote, "wei").held.map((e) => e.id), ["foyer-print"]);
  assert.doesNotMatch(JSON.stringify(seatOpening(vote, "xiaoman")), /玻璃珠|封匣照|seal-photo/);
});

Deno.test("最后一票 · 封匣照不能代替前厅照，拒交时仍可查留底", () => {
  assert.deepEqual(suspects(vote, "entry", "seal-photo"), ["shenlan", "wei"]);
  for (const photo of ["foyer-print", "foyer-negative"]) {
    assert.deepEqual(suspects(vote, "entry", photo), ["shenlan"]);
  }
  assert.deepEqual(checkBook(troupe, vote), { investigations: ["foyer-negative"], answer: "shenlan" });
  const blocked = structuredClone(vote);
  blocked.truth.proof = ["entry", "foyer-print"];
  assert.throws(() => checkBook(troupe, blocked), /无人配合/);
  blocked.truth.proof = ["entry"];
  assert.throws(() => checkBook(troupe, blocked), /无法唯一/);
});

Deno.test("最后一票 · 搜查过半、平票、搜错与私愿分别处理", () => {
  const yes = { gu: "shenlan", shenlan: null, xiaoman: "shenlan", wei: "shenlan" };
  const tied = reviewBallot(vote, { ...yes, xiaoman: null }, [], "shenlan");
  assert.equal(tied.outcome, "undecided");
  assert.equal(tied.wishes.shenlan, true);
  const result = reviewBallot(vote, yes, ["foyer-negative"], "shenlan");
  assert.equal(result.outcome, "solved");
  assert.deepEqual(result.wishes, { gu: true, shenlan: false, xiaoman: true, wei: false });
  const mistaken = reviewBallot(vote, { gu: "wei", shenlan: "wei", xiaoman: "wei", wei: null }, [
    "seal-photo",
  ], "wei");
  assert.equal(mistaken.outcome, "mistaken");
  assert.equal(mistaken.wishes.gu, false);
  assert.throws(() => reviewBallot(vote, yes, [], "wei"), /无效票/);
  assert.throws(() => reviewBallot(vote, { gu: null }, [], "wei"), /票据不齐/);
});

Deno.test("空台报幕 · 四档延时分别推导，控制样本和听到的声音都不能代替定时记录", () => {
  assert.deepEqual(suspects(stage, "broadcast", "roster", "rehearsal"), ids);
  assert.deepEqual(checkBook(troupe, stage), {
    investigations: ["roster", "timer-slip"],
    answer: "wei",
  });
  for (
    const [minutes, expected] of [[0, "xiaoman"], [5, "shenlan"], [10, "wei"], [15, "gu"]] as const
  ) {
    const copy = structuredClone(stage);
    const timer = copy.evidence.find((e) => e.id === "timer-slip")!;
    timer.clue = { kind: "timer", minutes };
    assert.deepEqual(candidates(ids, copy.evidence), [expected]);
    if (minutes !== 10) assert.throws(() => checkBook(troupe, copy), /无法唯一/);
  }
  assert.deepEqual(candidates(ids, stage.evidence), ["wei"]);
});

Deno.test("空台报幕 · 按键人可以自投，公开记录与正确指认是独立目标", () => {
  const ballots = { gu: "wei", shenlan: "wei", xiaoman: "shenlan", wei: "wei" };
  const privateResult = reviewBallot(stage, ballots, []);
  assert.equal(privateResult.outcome, "solved");
  assert.deepEqual(privateResult.wishes, { gu: true, shenlan: true, xiaoman: false, wei: true });
  assert.equal(reviewBallot(stage, ballots, ["timer-slip"]).wishes.xiaoman, true);
  assert.throws(() => reviewBallot(stage, { ...ballots, wei: "outsider" }, []), /无效票/);
});

Deno.test("拒绝重复角色、错误证物引用、取证死循环与耗尽调查次数", () => {
  const badCast = structuredClone(troupe);
  badCast.cast[2].id = "gu";
  assert.throws(() => checkBook(badCast, vote), /角色编号/);
  const story = structuredClone(stage);
  story.opening.investigationLimit = 1;
  assert.throws(() => checkBook(troupe, story), /调查次数/);
  story.opening.investigationLimit = 3;
  const roster = story.evidence.find((e) => e.id === "roster")!;
  assert.ok(roster.access.kind === "investigate");
  roster.access.requires = ["unknown"];
  assert.throws(() => checkBook(troupe, story), /未知证据/);
  roster.access.requires = ["timer-slip"];
  assert.throws(() => checkBook(troupe, story), /成环/);
});

Deno.test("拒绝时间倒序、无效时刻、同刻多人值机与非法档位", () => {
  const story = structuredClone(stage);
  story.truth.timeline.reverse();
  assert.throws(() => checkBook(troupe, story), /时间线/);
  story.truth.timeline.reverse();
  const shift = story.evidence.find((e) => e.id === "roster")!.clue;
  assert.ok(shift.kind === "shift");
  shift.slots[1].at = "21:60";
  assert.throws(() => checkBook(troupe, story), /无效时刻/);
  shift.slots[1].at = "21:05";
  assert.throws(() => checkBook(troupe, story), /独占/);
  shift.slots[1].at = "21:01";
  assert.throws(() => checkBook(troupe, story), /找不到值机人/);
  shift.slots[1].at = "21:00";
  story.evidence.find((e) => e.id === "timer-slip")!.clue = { kind: "timer", minutes: 7 };
  assert.throws(() => checkBook(troupe, story), /不在设备档位/);
});
