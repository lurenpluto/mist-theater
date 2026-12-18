export type CharacterId = string;
export type EvidenceId = string;

export interface CharacterCard {
  schema: 1;
  id: CharacterId;
  version: number;
  name: string;
  job: string;
  age: number;
  portrait: { left: number; right: number; signature: string };
  traits: string[];
  priority: string;
  speech: { rhythm: string; manner: string; pressure: string; avoid: string };
  performance: { gesture: string; voice: string; expressions: string[] };
  relations: Record<CharacterId, string>;
  audition: string;
}

export interface Troupe {
  schema: 1;
  id: string;
  version: number;
  name: string;
  premise: string;
  auditionPrompt: string;
  portraitSheet: { path: string; width: number; height: number };
  cast: CharacterCard[];
}

export type Goal =
  | { kind: "keep_sealed"; evidence: EvidenceId[] }
  | { kind: "avoid"; target: CharacterId }
  | { kind: "solve" }
  | { kind: "vote_correctly" }
  | { kind: "publish"; evidence: EvidenceId[] };

export interface RoleBrief {
  secret: string;
  observations: string[];
  wish: string;
  condition: Goal;
  opening: string;
  dilemma: string;
}

export type Access =
  | { kind: "public" }
  | { kind: "held"; holder: CharacterId }
  | { kind: "investigate"; location: string; requires: EvidenceId[] };

export type Clue =
  | { kind: "admission"; people: CharacterId[] }
  | { kind: "alibi"; people: CharacterId[] }
  | { kind: "recording"; playedAt: string; settings: number[] }
  | { kind: "shift"; slots: { at: string; operator: CharacterId }[] }
  | { kind: "timer"; minutes: number }
  | { kind: "detail" };

export interface Evidence {
  id: EvidenceId;
  title: string;
  access: Access;
  caption: string;
  clue: Clue;
}

export function clueLine(clue: Clue, nameOf: (id: CharacterId) => string) {
  switch (clue.kind) {
    case "admission":
    case "alibi":
      return clue.people.map(nameOf).join("、");
    case "recording":
      return "播出 " + clue.playedAt + "　可延时 " + clue.settings.join(" / ") + " 分钟";
    case "shift":
      return clue.slots.map((s) => s.at + " " + nameOf(s.operator)).join("　");
    case "timer":
      return "延时 " + clue.minutes + " 分钟";
    case "detail":
      return "";
  }
}

export interface Mystery {
  schema: 1;
  id: string;
  version: number;
  troupe: { id: string; version: number };
  opening: {
    title: string;
    location: string;
    premise: string;
    question: string;
    ballot: "search" | "identify";
    majority: number;
    investigationLimit: number;
  };
  roles: Record<CharacterId, RoleBrief>;
  evidence: Evidence[];
  truth: {
    responsible: CharacterId;
    method: string;
    motive: string;
    timeline: { at: string; fact: string }[];
    proof: EvidenceId[];
    reveal: string;
  };
  direction: {
    incitingQuestion: string;
    turningPoint: string;
    alternatePath: string;
    endings: Record<"solved" | "mistaken" | "undecided", string>;
  };
}
