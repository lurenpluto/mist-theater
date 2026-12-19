import type { CharacterId, EvidenceId } from "./content.ts";

export type Controller =
  | { kind: "script"; scriptId: string }
  | { kind: "aicc" | "xllm"; strategy: string }
  | { kind: "human" | "agent"; principalId: string };

export type Phase = "opening" | "investigation" | "confrontation" | "ballot" | "reveal" | "closed";
export type Audience = { kind: "public" } | { kind: "private"; seats: CharacterId[] };
export type Source =
  | { kind: "event"; eventId: string }
  | { kind: "evidence"; evidenceId: EvidenceId };

export interface ContentRef {
  id: string;
  version: number;
  digest: string;
}

export interface Game {
  schema: 1;
  id: string;
  revision: number;
  phase: Phase;
  troupe: ContentRef;
  characters: ContentRef[];
  mystery: ContentRef;
  rules: ContentRef;
  seats: Record<CharacterId, Controller>;
  parent?: { gameId: string; throughEvent: string };
}

export type Performance = { expression: string; gesture?: string; tone?: string };
export type Action =
  | {
    kind: "speak";
    text: string;
    target?: CharacterId;
    references: Source[];
    performance?: Performance;
  }
  | { kind: "pass" }
  | { kind: "investigate"; evidenceId: EvidenceId }
  | { kind: "give"; evidenceId: EvidenceId; to: CharacterId }
  | { kind: "offer"; item: EvidenceId; to: CharacterId }
  | { kind: "accept"; offerId: string; evidenceId: EvidenceId }
  | { kind: "decline"; offerId: string }
  | { kind: "publish"; evidenceId: EvidenceId }
  | { kind: "nominate"; target: CharacterId }
  | { kind: "vote"; target: CharacterId | null };

export interface Proposal {
  gameId: string;
  expectedRevision: number;
  requestId: string;
  seat: CharacterId;
  audience: Audience;
  action: Action;
}

export type GameEvent =
  & {
    gameId: string;
    eventId: string;
    sequence: number;
    at: string;
    audience: Audience;
  }
  & (
    | { kind: "action"; requestId: string; actor: CharacterId; action: Action }
    | { kind: "phase"; phase: Phase }
    | { kind: "brief"; seat: CharacterId }
    | { kind: "exhibit"; evidenceId: EvidenceId }
    | { kind: "control"; seat: CharacterId; controller: Controller }
    | { kind: "tally"; counts: Record<CharacterId, number>; abstentions: number }
    | { kind: "reveal"; text: string; verdict: Verdict }
    | { kind: "wish"; seat: CharacterId; met: boolean }
  );

export type Knowledge =
  | { kind: "observation"; source: Source; text: string }
  | { kind: "claim"; eventId: string; speaker: CharacterId; text: string }
  | { kind: "belief"; basis: Source[]; text: string };

export interface SeatState {
  gameId: string;
  seat: CharacterId;
  throughSequence: number;
  knownEvidence: EvidenceId[];
  heldEvidence: EvidenceId[];
  knowledge: Knowledge[];
}

export interface Verdict {
  target: CharacterId | null;
  outcome: "solved" | "mistaken" | "undecided";
  ending: string;
}

export interface Settlement extends Verdict {
  wishes: Record<CharacterId, boolean>;
}

export interface Desk {
  gameId: string;
  owner: CharacterId;
  pins: Source[];
  links: { from: Source; to: Source; note: string }[];
}

export interface Decision {
  id: string;
  gameId: string;
  seat: CharacterId;
  requestId: string;
  revision: number;
  source: "local" | "model" | "fallback";
  acceptedEventId?: string;
  decisionMs: number;
  tools: number;
  calls: {
    taskId?: string;
    model?: string;
    callMs?: number;
    totalTokens?: number;
    late?: boolean;
  }[];
}

export interface PresentationCue {
  eventId: string;
  layout: "dialogue" | "evidence" | "reaction" | "closeup";
  speaker?: CharacterId;
  panels: { character?: CharacterId; expression?: string; image?: ContentRef }[];
  title: string;
  phase: Phase;
  privateTo?: CharacterId[];
  sources: { eventId: string; label: string }[];
  detail?: string;
  exhibit?: string;
  caption: string;
  audio?: ContentRef;
  durationMs: number;
}

export interface Replay {
  schema: 1;
  gameId: string;
  throughSequence: number;
  view: { kind: "public" } | { kind: "seat"; seat: CharacterId } | { kind: "director" };
  frames: PresentationCue[];
}
