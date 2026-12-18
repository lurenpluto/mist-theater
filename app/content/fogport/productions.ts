import type { Production } from "../../engine/play.ts";
import { troupe } from "./troupe.ts";
import vote from "./cases/last-vote.ts";
import stage from "./cases/empty-stage.ts";
import { findNegative, keepPrint, showPrint } from "./scripts/last-vote.ts";
import { delayed } from "./scripts/empty-stage.ts";

const portraits = {
  "shenlan/浅笑": "smile",
  "shenlan/压帽": "hat",
  "shenlan/一怔": "pause",
  "xiaoman/追问": "question",
};
export const productions: Production[] = [
  ...[showPrint, keepPrint, findNegative].map((script) => ({
    troupe,
    story: vote,
    script,
    pictures: { ...portraits, "seal-photo": "jewel", reveal: "jewel" },
  })),
  {
    troupe,
    story: stage,
    script: delayed,
    pictures: { ...portraits, opening: "recorder", broadcast: "recorder", reveal: "recorder" },
  },
];
