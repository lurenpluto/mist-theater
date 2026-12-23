import type { Cast, Level } from "../ai/actors.ts";
import type { Call } from "../ai/models.ts";
import type { CharacterId, EvidenceId, Mystery, Troupe } from "../domain/content.ts";
import type {
  ContentRef,
  Game,
  GameEvent,
  Performance,
  Phase,
  PresentationCue,
  Replay,
} from "../domain/session.ts";

type Line = {
  kind: "speak";
  text: string;
  target?: CharacterId;
  whisper?: boolean;
  cite?: EvidenceId[];
  quote?: CharacterId;
  performance?: Performance;
};

export type Beat =
  & { seat: CharacterId }
  & (
    | Line
    | { kind: "pass" | "nominate" }
    | { kind: "give"; evidenceId: EvidenceId; to: CharacterId }
    | { kind: "investigate"; evidenceId: EvidenceId }
    | { kind: "publish"; evidenceId: EvidenceId }
    | { kind: "vote"; policy: "deduce" | "abstain" }
  );

export interface Script {
  id: string;
  version: number;
  name: string;
  investigation: Beat[];
  confrontation: Beat[];
  votes: Record<CharacterId, "deduce" | "abstain">;
}

export interface Production {
  actors?: Cast;
  participation?: { seat: string | null; owner: string; mode: "practice" | "model" };
  drivers?: Record<string, "aicc" | "xllm">;
  troupe: Troupe;
  story: Mystery;
  script: Script;
  pictures: Record<string, string>;
}

export interface Play extends Production {
  assets: Record<string, ContentRef>;
}

export interface RecordEntry {
  actor?: {
    level: Level;
    note?: string;
    checks: number;
    planned: { model?: string; providerTag?: string };
    calls: Call[];
  };
  event: GameEvent;
  frame: PresentationCue;
}

export interface Run {
  game: Game;
  play: Play;
  log: RecordEntry[];
}

export type View = Replay["view"];

export function schedule({ troupe, story, script, participation }: Production) {
  const slots: { phase: Phase; beat: Beat }[] = [];
  const first = participation?.seat;
  const cast = first
    ? troupe.cast.toSorted((a, b) => Number(b.id === first) - Number(a.id === first))
    : troupe.cast;
  for (const { id } of cast) {
    slots.push({ phase: "opening", beat: { seat: id, kind: "speak", text: story.roles[id].opening } });
  }
  for (const phase of ["investigation", "confrontation"] as const) {
    for (const beat of script[phase]) slots.push({ phase, beat });
  }
  for (const { id } of troupe.cast) {
    slots.push({ phase: "ballot", beat: { seat: id, kind: "vote", policy: script.votes[id] } });
  }
  return slots;
}

export function visible(event: GameEvent, view: View) {
  return event.audience.kind === "public" || view.kind === "director" ||
    (view.kind === "seat" && event.audience.seats.includes(view.seat));
}

export function replay(run: Run, view: View, throughSequence = run.log.length): Replay {
  if (view.kind === "seat" && !Object.hasOwn(run.game.seats, view.seat)) throw Error("席位不存在");
  if (
    !Number.isSafeInteger(throughSequence) || throughSequence < 0 || throughSequence > run.log.length
  ) {
    throw Error("回放位置超出记录");
  }
  const frames = run.log.slice(0, throughSequence).filter(({ event }) => visible(event, view)).map((
    { frame },
  ) => frame);
  const shown = new Set(frames.map((f) => f.eventId));
  if (frames.some((f) => f.sources.some((s) => !shown.has(s.eventId)))) {
    throw Error("分镜引用越过观看权限");
  }
  return structuredClone({ schema: 1, gameId: run.game.id, throughSequence, view, frames });
}
