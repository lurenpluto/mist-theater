import type { Level, Preference } from "./actors.ts";
import { digest } from "../engine/hash.ts";
import { productions } from "../content/fogport/productions.ts";
import type { Decision } from "../domain/session.ts";
import { facts } from "../engine/state.ts";
import { type Run, schedule } from "../engine/play.ts";
import { type Archive, command } from "../engine/store.ts";
import {
  type Answer,
  type Driver,
  optionalCheck,
  prepare,
  production,
  studyVariants,
  type Variant,
} from "./scene.ts";
import {
  type Call,
  type Chat,
  type Host,
  infer,
  limits,
  modelInfo,
  reason,
  type Trace,
} from "./models.ts";

export interface Measured extends Omit<Decision, "source">, Trace {
  source: "pending" | "rejected" | "model" | "local";
  reusedFrom?: string;
  calls: Call[];
  late?: boolean;
  level?: Level;
  planned?: ReturnType<typeof modelInfo>;
  driver: Driver;
  phase: string;
  inputHash: string;
  error?: string;
  action?: string;
  citations?: number;
}
export interface Route {
  exact: string;
  sdk: string;
  account: "app" | "user" | "test";
  inventory: string;
  routeMs: number;
}
export interface Session {
  route: (preference?: Preference) => Promise<Route>;
  chat: Chat;
  host: Host;
  bill?: (keys: string[]) => Promise<Billing>;
}
export interface Billing {
  events: number;
  credit?: string;
  creditStatuses?: Record<string, number>;
  financeComplete?: boolean;
  finance?: { amount: number; currency: string }[];
}
export interface Match {
  variant: Variant;
  id: string;
  decisions: Measured[];
  finished: boolean;
  seconds?: number;
  outcome?: string;
  correctVotes?: number;
  resolvedWishes?: number;
  evidence?: number;
  xiaomanVote?: string;
  xiaomanCorrect?: boolean;
  tally?: string;
  billing?: Billing;
}
export interface Experiment {
  schema: 1;
  study?: "xiaoman";
  id: string;
  title: string;
  date: string;
  sdk: string;
  account: Route["account"];
  model?: string;
  providerTag?: string;
  inventory: string;
  routeMs: number;
  games: Match[];
  error?: string;
}
export const usage = (match: Match) => ({
  format: "ai-usage/v1",
  decisions: match.decisions.map(({ id, source, calls, tools, decisionMs, late }) => ({
    id,
    source,
    tools,
    decisionMs,
    late,
    calls: calls.map(({ model, callMs, inputTokens, outputTokens, totalTokens, reasoningTokens }) => ({
      model,
      callMs,
      inputTokens,
      outputTokens,
      totalTokens,
      reasoningTokens,
    })),
  })),
});

export function metrics(decisions: Measured[]) {
  const calls = decisions.flatMap((d) => d.calls);
  const known = calls.flatMap((c) => c.totalTokens ?? []);
  const delays = decisions.filter((d) => d.source !== "pending" && d.source !== "local").map((d) =>
    d.decisionMs
  ).sort((a, b) => a - b);
  const mid = Math.floor(delays.length / 2);
  const median = delays.length
    ? (delays.length % 2 ? delays[mid] : (delays[mid - 1] + delays[mid]) / 2)
    : null;
  const sum = (key: "inputTokens" | "outputTokens" | "reasoningTokens") =>
    calls.length > 0 && calls.every((c) => c[key] !== undefined)
      ? calls.reduce((v, c) => v + c[key]!, 0)
      : null;
  const tokens = known.reduce((a, b) => a + b, 0);
  const costs = new Map<string, number>();
  for (const c of calls) {
    if (c.cost) costs.set(c.cost.currency, (costs.get(c.cost.currency) ?? 0) + c.cost.amount);
  }
  return {
    decisions: decisions.length,
    adopted: decisions.filter((d) => d.acceptedEventId && d.source === "model").length,
    requests: calls.length,
    tools: decisions.reduce((n, d) => n + d.tools, 0),
    rejectedTools: decisions.reduce((n, d) => n + d.rejectedTools, 0),
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    reasoningTokens: sum("reasoningTokens"),
    reported: known.length,
    knownTokens: known.length ? tokens : null,
    totalTokens: known.length > 0 && known.length === calls.length ? tokens : null,
    medianMs: median,
    elapsedMs: delays.reduce((n, d) => n + d, 0),
    citations: decisions.reduce((n, d) => n + (d.citations ?? 0), 0),
    models: [...new Set(calls.map((c) => c.model ?? "未知"))],
    priced: calls.filter((c) => c.cost).length,
    knownCost: Object.fromEntries(costs),
  };
}
function outcome(match: Match, run: Run) {
  const end = run.log.find((r) => r.event.kind === "reveal")?.event;
  if (end?.kind !== "reveal") throw Error("missing_verdict");
  match.outcome = end.verdict.outcome;
  const { votes, disclosed } = facts(run);
  const name = run.play.troupe.cast.find((c) => c.id === votes.xiaoman)?.name;
  match.xiaomanVote = name ?? (run.play.story.opening.ballot === "search" ? "反对" : "弃权");
  match.xiaomanCorrect = votes.xiaoman === run.play.story.truth.responsible;
  match.tally = run.log.find((r) => r.event.kind === "tally")?.frame.caption;
  match.correctVotes =
    Object.values(votes).filter((v) => v === run.play.story.truth.responsible).length;
  match.resolvedWishes = run.log.filter((r) => r.event.kind === "wish" && r.event.met).length;
  match.evidence = disclosed.size;
  match.finished = true;
}
const elapsed = (start: number) => Math.round(performance.now() - start);

export const studyCalls = 21 + 18 + 16 + 16;

export async function experiment(
  db: Archive,
  session: Session,
  signal: AbortSignal,
  save: (data: Experiment) => void,
  onEnd: (run: Run, match: Match) => void = () => {},
  caseId = "last-vote",
  study?: "xiaoman",
) {
  if (study && (study !== "xiaoman" || caseId !== "last-vote")) throw Error("invalid_study");
  const base = productions.find((p) => p.story.id === caseId);
  if (!base) throw Error("unknown_case");
  const batch = AbortSignal.any([signal, AbortSignal.timeout(limits.batchMs)]);
  signal.throwIfAborted();
  const route = await session.route();
  if (!modelInfo(route.exact).providerTag || !modelInfo(route.exact).model) {
    throw Error("no_exact_model");
  }
  const report: Experiment = {
    study,
    title: base.story.opening.title,
    id: crypto.randomUUID(),
    schema: 1,
    sdk: route.sdk,
    date: new Date().toISOString(),
    account: route.account,
    ...modelInfo(route.exact),
    inventory: route.inventory,
    routeMs: route.routeMs,
    games: [],
  };
  let dispatched = 0;
  const reserve = async () => {
    batch.throwIfAborted();
    if (dispatched >= (study ? studyCalls : limits.calls)) throw Error("budget_limit");
    if (route.account !== "test" && performance.now() - last < 500) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(500 - performance.now() + last)));
    }
    batch.throwIfAborted();
    last = performance.now();
    dispatched++;
    save(report);
  };
  let last = -Infinity;
  const opening = new Map<string, { input: string; answer: Answer; source: string }>();
  try {
    for (const variant of study ? studyVariants : ["aicc", "mixed"] as const) {
      batch.throwIfAborted();
      if (report.games.length) {
        const again = await session.route();
        if (again.exact !== route.exact || again.inventory !== route.inventory) {
          throw Error("route_changed");
        }
      }
      batch.throwIfAborted();
      const prod = production(base, variant);
      if (schedule(prod).length !== (base.story.opening.ballot === "search" ? 17 : 16)) {
        throw Error("unexpected_schedule");
      }
      let run = db.create(prod);
      const start = performance.now();
      const match: Match = { variant, id: run.game.id, decisions: [], finished: false };
      report.games.push(match);
      save(report);
      while (run.game.phase !== "closed") {
        batch.throwIfAborted();
        const turn = prepare(run);
        if (turn.driver === "human") throw Error("wrong_driver");
        const optional = optionalCheck(variant) && turn.driver === "xllm";
        if (optional) turn.optionalCheck = true;
        const reuseKey = study && run.game.phase === "opening"
          ? turn.seat + (optional ? "-optional" : "")
          : null;
        const shared = reuseKey ? opening.get(reuseKey) : undefined;
        const step = command(run);
        const trace: Measured = {
          id: step.requestId,
          gameId: step.gameId,
          requestId: step.requestId,
          seat: turn.seat,
          revision: step.expectedRevision,
          phase: run.game.phase,
          driver: turn.driver,
          source: "pending",
          decisionMs: 0,
          tools: 0,
          rejectedTools: 0,
          inputHash: turn.hash,
          calls: [],
        };
        match.decisions.push(trace);
        const began = performance.now();
        const stop = AbortSignal.any([batch, AbortSignal.timeout(limits.perDecisionMs)]);
        try {
          if (shared && shared.input !== turn.hash) throw Error("opening_changed");
          const answer = shared ? shared.answer : await infer(
            turn,
            route.exact,
            step.requestId,
            session.chat,
            session.host,
            trace,
            stop,
            reserve,
          );
          stop.throwIfAborted();
          run = db.step(step, answer);
          const accepted = run.log.find((r) =>
            r.event.kind === "action" && r.event.requestId === step.requestId
          )?.event;
          if (accepted?.kind !== "action") throw Error("missing_event");
          trace.acceptedEventId = accepted.eventId;
          trace.action = accepted.action.kind;
          if (shared) {
            trace.source = "local";
            trace.reusedFrom = shared.source;
          } else {
            trace.source = "model";
            if (reuseKey) opening.set(reuseKey, { input: turn.hash, answer, source: step.requestId });
          }
          if (accepted.action.kind === "speak") trace.citations = accepted.action.references.length;
        } catch (e) {
          trace.source = "rejected";
          trace.error = signal.aborted
            ? "cancelled"
            : stop.aborted
            ? "timeout"
            : trace.calls.find((c) => c.error)?.error ?? reason(e);
          if (trace.calls.some((c) => c.late)) trace.late = true;
          throw Error(trace.error);
        } finally {
          trace.decisionMs = elapsed(began);
          match.seconds = elapsed(start) / 1000;
          save(report);
        }
      }
      outcome(match, run);
      if (session.bill) {
        const keys = match.decisions.flatMap((d) =>
          d.calls.map((_, i) => digest("mist-theater/" + d.requestId + "/" + i))
        );
        match.billing = await session.bill(keys).catch(() => undefined);
      }
      save(report);
      onEnd(run, match);
    }
  } catch (e) {
    report.error = signal.aborted ? "cancelled" : batch.aborted ? "timeout" : reason(e);
    save(report);
    throw e;
  }
  return report;
}
