import type { Evidence } from "../domain/content.ts";
import { candidates } from "../domain/review.ts";
import type { Action, Audience, GameEvent, Proposal, SeatState, Source } from "../domain/session.ts";
import { type Run, schedule, visible } from "./play.ts";

export function facts(run: Run) {
  const ids = run.play.troupe.cast.map((c) => c.id);
  const views = new Map(ids.map((id) => [id, new Map<string, string>()]));
  const disclosed = new Map<string, string>();
  const holders = new Map<string, string>();
  const votes: Record<string, string | null> = {};
  const deals = new Map<
    string,
    {
      from: string;
      to: string;
      item: string;
      status: "pending" | "accepted" | "declined" | "withdrawn" | "broken" | "kept" | "expired";
    }
  >();
  let nominee: string | undefined;
  let investigated = 0;
  for (const { event: e } of run.log) {
    const a = e.kind === "action" ? e.action : null;
    if (a?.kind === "nominate") nominee = a.target;
    if (a?.kind === "vote" && e.kind === "action") votes[e.actor] = a.target;
    if (a?.kind === "investigate") investigated++;
    if (e.kind === "action" && a?.kind === "offer") {
      deals.set(e.eventId, { from: e.actor, to: a.to, item: a.item, status: "pending" });
    }
    if (a?.kind === "accept" || a?.kind === "decline") {
      deals.get(a.offerId)!.status = a.kind === "accept" ? "accepted" : "declined";
    }
    if (a?.kind === "publish") {
      for (const deal of deals.values()) {
        if (deal.item !== a.evidenceId) continue;
        if (deal.status === "accepted") deal.status = "broken";
        if (deal.status === "pending") deal.status = "withdrawn";
      }
    }
    const id = e.kind === "exhibit" ? e.evidenceId : a && "evidenceId" in a ? a.evidenceId : undefined;
    if (!id) continue;
    if (e.audience.kind === "public") disclosed.set(id, e.eventId);
    else holders.set(id, a?.kind === "give" ? a.to : e.audience.seats[0]);
    for (const [seat, seen] of views) {
      if (visible(e, { kind: "seat", seat })) seen.set(id, e.eventId);
    }
  }
  for (const deal of deals.values()) {
    if (run.game.phase !== "investigation" && deal.status === "pending") deal.status = "expired";
    if (["ballot", "reveal", "closed"].includes(run.game.phase) && deal.status === "accepted") {
      deal.status = "kept";
    }
  }
  return { ids, views, disclosed, holders, votes, nominee, investigated, deals };
}

export function seatState(run: Run, seat: string): SeatState {
  const { views, holders } = facts(run);
  const seen = views.get(seat);
  if (!seen) throw Error("席位不存在");
  const knowledge: SeatState["knowledge"] = [];
  for (const { event: e, frame } of run.log) {
    if (!visible(e, { kind: "seat", seat })) continue;
    if (e.kind === "action" && e.action.kind === "speak") {
      knowledge.push({ kind: "claim", eventId: e.eventId, speaker: e.actor, text: e.action.text });
    } else if (e.kind === "brief") {
      for (const text of run.play.story.roles[seat].observations) {
        knowledge.push({ kind: "observation", source: { kind: "event", eventId: e.eventId }, text });
      }
    } else if (frame.exhibit) {
      knowledge.push({
        kind: "observation",
        source: { kind: "event", eventId: e.eventId },
        text: frame.detail ?? frame.caption,
      });
    }
  }
  return {
    gameId: run.game.id,
    seat,
    throughSequence: run.log.length,
    knownEvidence: [...seen.keys()],
    heldEvidence: [...holders].filter(([, id]) => id === seat).map(([key]) => key),
    knowledge,
  };
}

const all: Audience = { kind: "public" };
function own(...seats: string[]): Audience {
  return { kind: "private", seats };
}

export function canCite(source: GameEvent, audience: Audience) {
  if (source.audience.kind === "public") return true;
  return audience.kind === "private" &&
    audience.seats.every((seat) => visible(source, { kind: "seat", seat }));
}

export function sharedExhibit(run: Run, id: string, audience: Audience) {
  const row = run.log.findLast(({ event, frame }) => frame.exhibit === id && canCite(event, audience));
  if (!row) throw Error("不能引用未向受众展示的证物");
  return row.event.eventId;
}

export function nextProposal(run: Run, requestId: string): Proposal {
  const { game, play, log } = run;
  const { story } = play;
  const slot = schedule(play)[game.revision];
  if (!slot || game.phase === "closed") throw Error("本场已结束");
  if (slot.phase !== game.phase) throw Error("排演进度与阶段不符");
  const b = slot.beat, seat = b.seat;
  const { ids, holders, views, nominee, disclosed, votes, investigated } = facts(run);
  const seen = views.get(seat);
  if (!seen) throw Error("席位不存在");
  const propose = (action: Action, audience: Audience = all): Proposal => ({
    gameId: game.id,
    expectedRevision: game.revision,
    requestId,
    seat,
    audience,
    action,
  });
  const get = (id: string): Evidence => {
    const item = story.evidence.find((e) => e.id === id);
    if (!item) throw Error("证物不存在");
    return item;
  };
  const deduce = () => {
    const answers = candidates(ids, [...seen.keys()].map(get));
    return answers.length === 1 ? answers[0] : null;
  };
  const phase = game.phase;
  switch (b.kind) {
    case "speak": {
      if (phase === "ballot") throw Error("表决期间不能发言");
      if (b.target !== undefined && (!ids.includes(b.target) || b.target === seat)) {
        throw Error("发言对象无效");
      }
      if (b.whisper && !b.target) throw Error("私谈缺少听众");
      const audience = b.whisper ? own(seat, b.target!) : all;
      const references: Source[] = [];
      if (b.quote) {
        const quoted = log.findLast(({ event: e }) =>
          e.kind === "action" && e.actor === b.quote && e.action.kind === "speak"
        );
        if (!quoted || !canCite(quoted.event, audience)) throw Error("不可引用未听到的原话");
        references.push({ kind: "event", eventId: quoted.event.eventId });
      }
      for (const evidenceId of b.cite ?? []) {
        sharedExhibit(run, evidenceId, audience);
        references.push({ kind: "evidence", evidenceId });
      }
      return propose({
        kind: "speak",
        text: b.text,
        target: b.target,
        references,
        performance: b.performance,
      }, audience);
    }
    case "pass":
      return propose({ kind: "pass" });
    case "investigate": {
      if (phase !== "investigation" || investigated >= story.opening.investigationLimit) {
        throw Error("没有调查机会");
      }
      const { access } = get(b.evidenceId);
      if (
        access.kind !== "investigate" || holders.has(b.evidenceId) ||
        !access.requires.every((k) => seen.has(k))
      ) throw Error("调查条件不满足");
      return propose({ kind: "investigate", evidenceId: b.evidenceId }, own(seat));
    }
    case "give":
    case "publish": {
      const id = b.evidenceId;
      if (holders.get(id) !== seat || disclosed.has(id)) throw Error("没有处置证物的权限");
      if (b.kind === "publish") return propose({ kind: "publish", evidenceId: id });
      if (!ids.includes(b.to) || seat === b.to) throw Error("私交对象无效");
      return propose({ kind: "give", evidenceId: id, to: b.to }, own(seat, b.to));
    }
    case "nominate": {
      const target = deduce();
      if (phase !== "confrontation" || story.opening.ballot !== "search" || nominee || !target) {
        throw Error("没有唯一可提名对象");
      }
      return propose({ kind: "nominate", target });
    }
    case "vote": {
      if (phase !== "ballot" || Object.hasOwn(votes, seat) || !b.policy) throw Error("无效的投票");
      const choice = b.policy === "deduce" ? deduce() : null;
      const search = story.opening.ballot === "search";
      if (search && !nominee) throw Error("表决缺少提名");
      return propose(
        { kind: "vote", target: !search || choice === nominee ? choice : null },
        own(seat),
      );
    }
  }
}
