import type { Mystery } from "../../domain/content.ts";
import lastVote from "./cases/last-vote.ts";
import emptyStage from "./cases/empty-stage.ts";
export { troupe } from "./troupe.ts";

export const cases: Mystery[] = [lastVote, emptyStage];
