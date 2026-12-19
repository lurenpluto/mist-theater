import { type Answer, authorize } from "../ai/scene.ts";
import { digest } from "./hash.ts";
import { checkBook, reviewBallot } from "../domain/review.ts";
import type { Audience, ContentRef, GameEvent, Proposal } from "../domain/session.ts";
import { compose } from "./frames.ts";
import { type Play, type Run, schedule } from "./play.ts";
import { facts, nextProposal } from "./state.ts";

function ref(item: { id: string; version: number }): ContentRef {
  return { id: item.id, version: item.version, digest: digest(JSON.stringify(item)) };
}

type Body<T> = T extends GameEvent ? Omit<T, "gameId" | "eventId" | "at" | "audience" | "sequence">
  : never;

function record(run: Run, body: Body<GameEvent>, audience: Audience = { kind: "public" }) {
  const event: GameEvent = {
    ...body,
    gameId: run.game.id,
    eventId: crypto.randomUUID(),
    sequence: run.log.length + 1,
    at: new Date().toISOString(),
    audience,
  };
  run.log.push({ event, frame: compose(run, event) });
}

function privateTo(seat: string): Audience {
  return { kind: "private", seats: [seat] };
}

export function start(play: Play): Run {
  const { troupe, story, script } = play;
  checkBook(troupe, story);
  const seats = Object.fromEntries(
    troupe.cast.map((c) => {
      const driver = play.drivers?.[c.id];
      return [
        c.id,
        play.participation?.seat === c.id
          ? { kind: "human" as const, principalId: play.participation.owner }
          : driver
          ? { kind: driver, strategy: script.id }
          : { kind: "script" as const, scriptId: script.id + "/" + c.id },
      ];
    }),
  );
  const run: Run = {
    play,
    game: {
      id: crypto.randomUUID(),
      schema: 1,
      phase: "opening",
      revision: 0,
      troupe: ref(troupe),
      characters: troupe.cast.map(ref),
      mystery: ref(story),
      rules: ref(script),
      seats,
    },
    log: [],
  };
  record(run, { kind: "phase", phase: "opening" });
  for (const { id } of troupe.cast) record(run, { kind: "brief", seat: id }, privateTo(id));
  for (const { id, access } of story.evidence) {
    if (access.kind !== "investigate") {
      record(
        run,
        { kind: "exhibit", evidenceId: id },
        access.kind === "held" ? privateTo(access.holder) : undefined,
      );
    }
  }
  return run;
}

function finish(run: Run) {
  const { votes, disclosed, nominee, ids } = facts(run);
  const { story } = run.play;
  const { wishes, ...verdict } = reviewBallot(story, votes, [...disclosed.keys()], nominee);
  const ballots = Object.values(votes);
  const counts = Object.fromEntries(ids.map((id) => [id, ballots.filter((v) => v === id).length]));
  run.game.phase = "reveal";
  record(run, { kind: "phase", phase: "reveal" });
  record(run, { kind: "tally", counts, abstentions: ballots.filter((v) => v === null).length });
  record(run, { kind: "reveal", text: story.truth.reveal, verdict });
  for (const [seat, met] of Object.entries(wishes)) {
    record(run, { kind: "wish", seat, met }, privateTo(seat));
  }
  run.game.phase = "closed";
  record(run, { kind: "phase", phase: "closed" });
}

export function perform(
  run: Run,
  expectedRevision: number,
  requestId: string,
  answer?: Answer,
): Proposal {
  if (expectedRevision !== run.game.revision) throw Error("排演版本已过期");
  if (!requestId.trim()) throw Error("缺少请求号");
  if (Boolean(run.play.drivers) !== Boolean(answer)) throw Error("控制方式不符");
  const proposal = answer ? authorize(run, requestId, answer) : nextProposal(run, requestId);
  record(
    run,
    { kind: "action", actor: proposal.seat, requestId, action: proposal.action },
    proposal.audience,
  );
  const next = schedule(run.play)[++run.game.revision];
  if (!next) finish(run);
  else if (next.phase !== run.game.phase) {
    run.game.phase = next.phase;
    record(run, { kind: "phase", phase: next.phase });
  }
  return proposal;
}
