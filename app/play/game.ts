import { actorPlan, configure } from "../ai/actors.ts";
import { productions } from "../content/fogport/productions.ts";
import { type Answer, type ContextMode, prepare, production, type Turn } from "../ai/scene.ts";
import { type Measured, type Session } from "../ai/experiment.ts";
import { infer, limits, modelInfo } from "../ai/models.ts";
import { candidates } from "../domain/review.ts";
import { type Production, type Run, schedule, visible } from "../engine/play.ts";
import { type Archive, command } from "../engine/store.ts";
import { facts } from "../engine/state.ts";
import { desk } from "./desk.ts";

export function castGame(
  caseId: string,
  seat: string | null,
  mode: "model" | "practice",
  owner: string,
  first = seat,
  settings: unknown = mode === "model" ? {} : undefined,
): Production {
  const base = productions.find((p) => p.story.id === caseId);
  if (!base) throw Error("unknown_case");
  const ids = base.troupe.cast.map((p) => p.id);
  if (!owner || (seat !== null && !ids.includes(seat)) || (first !== null && !ids.includes(first))) {
    throw Error("unknown_seat");
  }
  const prod = production(base, "on-demand");
  const lead = seat === "xiaoman" ? "gu" : "xiaoman";
  prod.drivers = Object.fromEntries(ids.map((id) => [id, id === lead ? "xllm" : "aicc"]));
  prod.participation = { seat, mode, owner };
  if (settings !== undefined && settings !== null) configure(prod, settings);
  const order = prod.script.investigation.toSorted((a, b) =>
    Number(b.seat === first) - Number(a.seat === first)
  );
  const actor = base.troupe.cast.find((c) => c.id === seat);
  prod.script = {
    ...prod.script,
    id: caseId + "-table",
    version: 1,
    name: (actor ? actor.name + "入座" : "观演") + " · " + (mode === "practice" ? "离线" : "AI"),
    investigation: [...order, ...order],
  };
  return prod;
}

export function perspective(run: Run, owner: string) {
  const { game, play } = run;
  const player = play.participation;
  if (!player || player.owner !== owner) throw Error("no_access");
  const { seat } = player;
  const view = seat ? { kind: "seat" as const, seat } : { kind: "public" as const };
  const { story } = play;
  const { opening } = story;
  const plan = schedule(play), slot = plan[game.revision];
  const act = slot?.beat.seat;
  const turn = seat && act === seat ? prepare(run) : undefined;
  const role = seat ? story.roles[seat] : null;
  const board = desk(run, seat);
  const frames = run.log.filter(({ event }) => visible(event, view)).map(({ frame }) => frame);
  const actors = play.actors;
  const usage = actors && game.phase === "closed"
    ? play.troupe.cast.filter((c) => c.id !== seat).map((c) => {
      const entries = run.log.flatMap(({ actor, event }) =>
        actor && event.kind === "action" && event.actor === c.id ? [actor] : []
      );
      const calls = entries.flatMap((a) => a.calls);
      const tokens = calls.length && calls.every((call) => call.totalTokens !== undefined)
        ? calls.reduce((sum, call) => sum + call.totalTokens!, 0)
        : null;
      return {
        seat: c.id,
        calls: calls.length,
        tokens,
        checks: entries.reduce((sum, a) => sum + a.checks, 0),
      };
    })
    : undefined;
  const round = game.phase === "investigation" ? Math.floor((game.revision - 4) / 4) + 1 : null;
  return {
    id: game.id,
    seat,
    mode: player.mode,
    ...(actors
      ? { actors, usage, activeLevel: act && act !== seat ? actorPlan(run)?.level : undefined }
      : {}),
    revision: game.revision,
    total: plan.length,
    phase: game.phase,
    round,
    actor: act,
    caseId: story.id,
    opening,
    brief: role ? { secret: role.secret, observations: role.observations, wish: role.wish } : null,
    board,
    frames,
    moves: turn?.moves.map(({ code, label, action, audience }) => ({
      code,
      label,
      kind: action.kind,
      private: audience.kind === "private",
      target: action.kind === "speak" ? action.target : undefined,
    })),
    expressions: turn?.expressions,
    citations: turn
      ? [
        ...board.documents.filter((d) => d.public).map((d) => ({ key: d.key, label: d.title })),
        ...board.claims.map((c) => ({
          key: c.key,
          label: c.speaker + " · " + c.text,
          private: !c.public,
          target: c.public
            ? undefined
            : c.speaker === play.troupe.cast.find((c) => c.id === seat)?.name
            ? c.target
            : c.speaker,
        })),
      ]
      : [],
  };
}

export function submit(db: Archive, run: Run, owner: string, answer: Answer) {
  const player = run.play.participation;
  const seat = schedule(run.play)[run.game.revision]?.beat.seat;
  if (
    !player || player.owner !== owner || !seat || player.seat !== seat ||
    run.game.seats[seat].kind !== "human"
  ) throw Error("wrong_actor");
  return db.step(command(run), answer);
}

function rehearsal(run: Run, t: Turn): Answer {
  const { story } = run.play;
  const state = facts(run);
  const known = state.views.get(t.seat)!;
  const possible = candidates(state.ids, story.evidence.filter((e) => known.has(e.id)));
  const unique = possible.length === 1 ? possible[0] : null;
  const move = (kind: string) => t.moves.find((m) => m.action.kind === kind);
  const answer = (m: Turn["moves"][number], line = "") => ({
    move: m.code,
    line,
    cite: "无",
    expression: t.expressions[0],
  });
  const interest = story.roles[t.seat].condition;
  const defend = interest.kind === "avoid" && interest.target === unique;
  const vote =
    t.moves.find((m) => m.action.kind === "vote" && m.action.target === (defend ? null : unique)) ??
      t.moves.find((m) => m.action.kind === "vote" && m.action.target === null);
  if (vote) return answer(vote);
  if (move("nominate")) {
    return answer(
      t.moves.find((m) =>
        m.action.kind === "nominate" && m.action.target === (unique ?? possible[0])
      ) ?? t.moves[0],
    );
  }
  if (run.game.phase === "opening") return answer(t.moves[0], story.roles[t.seat].opening);
  const accept = move("accept");
  if (accept) return answer(accept);
  const publish = t.moves.find(({ action }) => {
    if (action.kind !== "publish") return false;
    const item = action.evidenceId;
    if (interest.kind === "keep_sealed" && interest.evidence.includes(item)) return false;
    if (
      [...state.deals.values()].some((d) =>
        d.item === item && (d.status === "pending" || d.status === "accepted")
      )
    ) return false;
    return story.evidence.some((e) => e.id === item && e.clue.kind !== "detail");
  });
  const careful = interest.kind === "keep_sealed";
  const bargain = t.moves.find((m) =>
    m.action.kind === "offer" && m.action.to === run.play.participation?.seat
  );
  if (careful && bargain) return answer(bargain);
  if (publish) return answer(publish);
  const investigate = move("investigate");
  if (investigate) return answer(investigate);
  const targeted = run.log.findLast(({ event: e }) =>
    e.kind === "action" && e.action.kind === "speak" && e.action.target === t.seat &&
    visible(e, { kind: "seat", seat: t.seat })
  );
  const speaker = targeted?.event.kind === "action" ? targeted.event.actor : undefined;
  const reply = t.moves.find((m) =>
    m.action.kind === "speak" && m.action.target === speaker && m.audience.kind === "public"
  );
  const person = run.play.troupe.cast.find((c) => c.id === unique)?.name;
  const who = run.play.troupe.cast.find((c) => c.id === t.seat)!;
  const line = defend
    ? "凭这一点就要给" + person + "定案？我可没答应。"
    : person && person !== who.name && !careful
    ? "照我手里的记录，得请" + person + "把那一刻的去向交代清楚。"
    : run.game.phase === "confrontation"
    ? ({
      gu: "诸位，先看在场的人，再定最后一票。",
      shenlan: "各位都把戏看完了，还有谁肯看一眼证据？",
      xiaoman: "我只认有凭据的那一段，余下的先存疑。",
      wei: "您再想想，那一刻的动静，到底有谁亲眼见过？",
    } as Record<string, string>)[t.seat]
    : ({
      gu: "先把各自的去向记清楚。劳驾，哪一件有实物可查？",
      shenlan: "口说无凭，诸位总得拿点东西出来吧。",
      xiaoman: "能再说准一点吗？这是亲眼看见，还是听人转述的？",
      wei: "我这双耳朵听到的有限。没有把握的事，您别让我签字。",
    } as Record<string, string>)[t.seat];
  const whisper = targeted?.event.audience.kind === "private" &&
    t.moves.find((m) =>
      m.action.kind === "speak" && m.action.target === speaker && m.audience.kind === "private"
    );
  return answer(whisper || reply || t.moves[0], line);
}

export async function partner(
  db: Archive,
  run: Run,
  session: Session | undefined,
  signal: AbortSignal,
  guard: () => void = () => {},
  context: ContextMode = "full",
) {
  const plan = actorPlan(run);
  const t = prepare(run, context, plan), mode = run.play.participation?.mode;
  if (!mode || t.driver === "human") throw Error("wrong_actor");
  const step = command(run);
  if (mode === "practice") return { run: db.step(step, rehearsal(run, t)) };
  if (!session) throw Error("session_required");
  signal.throwIfAborted();
  const cast = run.play.actors;
  if (cast && cast.spent >= cast.budget) throw Error("budget_exhausted");
  const route = await session.route(plan?.route);
  if (!route.exact || (!plan && !modelInfo(route.exact).providerTag)) throw Error("no_exact_model");
  const trace: Measured = {
    id: step.requestId,
    gameId: run.game.id,
    requestId: step.requestId,
    revision: run.game.revision,
    seat: t.seat,
    phase: run.game.phase,
    driver: t.driver,
    ...(plan ? { level: plan.level, planned: modelInfo(route.exact) } : {}),
    source: "pending",
    decisionMs: 0,
    inputHash: t.hash,
    tools: 0,
    rejectedTools: 0,
    calls: [],
  };
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limits.perDecisionMs)]);
  const began = performance.now();
  const result = await infer(
    t,
    plan?.route ?? route.exact,
    step.requestId,
    session.chat,
    session.host,
    trace,
    stop,
    () => {
      guard();
      if (cast) db.reserve(step, cast.spent + trace.calls.length - 1);
      return Promise.resolve();
    },
  );
  stop.throwIfAborted();
  guard();
  let note: string | undefined;
  if (t.notes) {
    if (!result || !t.notes.includes(result.note)) throw Error("invalid_note");
    if (result.note !== "无") note = result.note;
    delete result.note;
  }
  const next = db.step(
    step,
    result,
    plan && {
      level: plan.level,
      checks: trace.tools,
      planned: modelInfo(route.exact),
      calls: trace.calls,
      note,
    },
  );
  const accepted = next.log[run.log.length].event;
  if (accepted.kind !== "action" || accepted.requestId !== step.requestId) throw Error("wrong_action");
  trace.source = "model";
  trace.action = accepted.action.kind;
  if (accepted.action.kind === "speak") trace.citations = accepted.action.references.length;
  trace.acceptedEventId = accepted.eventId;
  trace.decisionMs = Math.round(performance.now() - began);
  return { run: next, trace };
}
