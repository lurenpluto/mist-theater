import { type Production, type Run, schedule } from "../engine/play.ts";

export const levels = ["low", "medium", "high"] as const;
export type Level = typeof levels[number];
export type Preferences = {
  level: Level;
  overrides: Record<string, Level>;
  dynamic: boolean;
  budget: number;
};
export type Cast = Preferences & { version: 1; spent: number };
export type Preference = {
  logical_model: "llm.chat";
  disable: { web_search: true };
  requirements: { json_schema: true; tool_call?: true };
  policy?: { profile: "fast" | "quality" };
};

export function preference(level: Level, tools: boolean): Preference {
  return {
    logical_model: "llm.chat",
    disable: { web_search: true },
    requirements: { json_schema: true, ...(tools ? { tool_call: true } : {}) },
    ...(level === "medium" ? {} : { policy: { profile: level === "low" ? "fast" : "quality" } }),
  };
}

export const plans = levels.flatMap((level) =>
  (level === "low" ? [false] : [false, true]).map((tools) => ({
    level,
    tools,
    route: preference(level, tools),
  }))
);

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const valid = (value: unknown): value is Level => levels.some((level) => level === value);

export function configure(play: Production, input: unknown) {
  const player = play.participation;
  if (
    !player || player.mode !== "model" || !object(input) ||
    Object.keys(input).some((k) => !["level", "overrides", "dynamic", "budget"].includes(k))
  ) {
    throw Error("invalid_actors");
  }
  const { level = "medium", overrides = {}, dynamic = false, budget = 36 } = input;
  const seats = play.troupe.cast.map((c) => c.id).filter((id) => id !== player.seat);
  if (
    !valid(level) || !object(overrides) || typeof dynamic !== "boolean" ||
    typeof budget !== "number" || !Number.isSafeInteger(budget) || budget < 1 || budget > 64
  ) {
    throw Error("invalid_actors");
  }
  const cast: Cast = { version: 1, level, overrides: {}, dynamic, budget, spent: 0 };
  for (const [seat, choice] of Object.entries(overrides)) {
    if (!seats.includes(seat) || !valid(choice)) throw Error("invalid_actors");
    cast.overrides[seat] = choice;
  }
  play.actors = cast;
}

export function actorPlan(run: Run) {
  const { play, game } = run;
  const cast = play.actors;
  if (!cast) return;
  const remaining = schedule(play).slice(game.revision).filter(({ beat }) =>
    game.seats[beat.seat].kind !== "human"
  );
  const seat = remaining[0]?.beat.seat;
  if (!seat) throw Error("wrong_actor");
  const base = cast.overrides[seat] ?? cast.level;
  const key = game.phase === "ballot" || game.phase === "confrontation";
  const level = !cast.dynamic || base === "low"
    ? base
    : game.phase === "opening"
    ? "low"
    : key
    ? "high"
    : base;
  const extra = cast.budget - cast.spent - remaining.length;
  const allowance = level === "high"
    ? 2
    : level === "medium" && play.drivers?.[seat] === "xllm"
    ? 1
    : 0;
  const checks = Math.max(0, Math.min(allowance, extra));
  const takeNote = game.phase !== "ballot" && (level === "high" ||
    (level === "medium" && (key || (game.phase === "investigation" && game.revision >= 8))));
  return { level, checks, takeNote, route: preference(level, checks > 0) };
}

export type ActorPlan = NonNullable<ReturnType<typeof actorPlan>>;
