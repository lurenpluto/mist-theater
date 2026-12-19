import { clueLine } from "../domain/content.ts";
import type { GameEvent, Phase, PresentationCue } from "../domain/session.ts";
import type { Run } from "./play.ts";
import { sharedExhibit } from "./state.ts";

export const phases: Record<Phase, string> = {
  opening: "开幕",
  investigation: "调查",
  confrontation: "对质",
  ballot: "密投",
  reveal: "揭晓",
  closed: "散场",
};

export function compose(run: Run, e: GameEvent): PresentationCue {
  const { troupe, story, assets, pictures } = run.play;
  const name = (id: string) => troupe.cast.find((c) => c.id === id)!.name;
  const card = (id: string) => story.evidence.find((item) => item.id === id)!;
  const frame: PresentationCue = {
    eventId: e.eventId,
    phase: run.game.phase,
    layout: "closeup",
    title: "",
    caption: "",
    panels: [],
    durationMs: 4200,
    sources: [],
  };
  if (e.audience.kind === "private") frame.privateTo = e.audience.seats;
  const portrait = (character: string, expression = "常态") => {
    const image = assets[pictures[character + "/" + expression] ?? pictures[character]] ?? assets.cast;
    frame.panels.push({ character, expression, image });
  };
  const exhibit = (id: string, heading: string) => {
    const item = card(id);
    frame.title = heading;
    frame.layout = "evidence";
    frame.exhibit = id;
    frame.caption = item.title;
    frame.detail = [clueLine(item.clue, name), item.caption].filter(Boolean).join("\n");
    const image = assets[pictures[id]];
    if (image) frame.panels.unshift({ image });
    else if (item.clue.kind === "alibi") {
      frame.panels = [];
      for (const person of item.clue.people) portrait(person);
    }
  };
  switch (e.kind) {
    case "phase": {
      const { opening } = story;
      frame.title = phases[e.phase];
      frame.caption = {
        opening: opening.title,
        investigation: opening.question,
        confrontation: "现在，请当面说清楚。",
        ballot: opening.ballot === "search" ? "是否同意搜查提名者的行李？" : opening.question,
        reveal: "开票",
        closed: "幕落 · 本场终",
      }[e.phase];
      if (e.phase === "opening") {
        frame.title = opening.location;
        frame.detail = opening.premise;
      }
      if (e.phase === "investigation") {
        frame.detail = "全场共有 " + opening.investigationLimit + " 次调查机会。";
      }
      if (e.phase === "ballot") frame.detail = "每人一票，至少 " + opening.majority + " 票一致才通过。";
      if (e.phase === "closed") frame.detail = "本场演出已存档。";
      const image = assets[pictures[e.phase]];
      if (image) frame.panels.push({ image });
      else for (const c of troupe.cast) portrait(c.id);
      break;
    }
    case "brief": {
      const role = story.roles[e.seat];
      frame.title = name(e.seat) + "的身份";
      frame.caption = role.secret;
      frame.detail = [...role.observations, "私愿 · " + role.wish].join("\n");
      portrait(e.seat);
      break;
    }
    case "exhibit":
      exhibit(e.evidenceId, frame.privateTo ? "随身物证" : "公开物证");
      break;
    case "action": {
      const { actor, action: a } = e;
      frame.speaker = actor;
      frame.title = name(actor);
      portrait(actor, a.kind === "speak" ? a.performance?.expression : undefined);
      switch (a.kind) {
        case "speak": {
          frame.layout = "dialogue";
          frame.caption = a.text;
          if (a.target) portrait(a.target);
          frame.detail = a.performance?.gesture;
          for (const source of a.references) {
            if (source.kind === "event") {
              const quoted = run.log.find((r) => r.event.eventId === source.eventId)!;
              frame.sources.push({ eventId: source.eventId, label: quoted.frame.title + "的原话" });
            } else {
              const common = sharedExhibit(run, source.evidenceId, e.audience);
              frame.sources.push({ eventId: common, label: card(source.evidenceId).title });
            }
          }
          break;
        }
        case "pass":
          frame.layout = "reaction";
          frame.caption = name(actor) + "没有回答。";
          break;
        case "offer":
          frame.caption = "我愿把「" + card(a.item).title + "」交给你。你能答应替我保密吗？";
          frame.detail = "对方接受后才会收到原件。调查结束前有效。";
          portrait(a.to);
          break;
        case "accept":
        case "decline": {
          frame.sources.push({ eventId: a.offerId, label: "私下的提议" });
          if (a.kind === "accept") exhibit(a.evidenceId, name(actor) + "承诺保密，接过物证");
          else frame.caption = "我不能答应这件事。物证请你收好。";
          break;
        }
        case "give":
          exhibit(a.evidenceId, name(actor) + "私交给" + name(a.to));
          portrait(a.to);
          break;
        case "investigate":
          exhibit(a.evidenceId, name(actor) + "取得物证");
          break;
        case "publish":
          exhibit(a.evidenceId, name(actor) + "公开物证");
          break;
        case "nominate":
          frame.caption = "提请搜查" + name(a.target) + "的行李。";
          portrait(a.target);
          break;
        case "vote":
          frame.title = name(actor) + "的密票";
          frame.caption = story.opening.ballot === "search"
            ? a.target ? "赞成搜查" + name(a.target) : "不同意搜查"
            : a.target
            ? "指认" + name(a.target)
            : "弃权";
          break;
      }
      break;
    }
    case "tally": {
      frame.title = "开票结果";
      frame.caption =
        Object.entries(e.counts).filter(([, n]) => n > 0).map(([id, n]) => name(id) + " " + n + " 票")
          .join("　") || "无人获票";
      frame.detail = (story.opening.ballot === "search" ? "未赞成" : "弃权") + " " + e.abstentions +
        " 票";
      break;
    }
    case "reveal": {
      frame.title =
        { solved: "查明真相", mistaken: "误判", undecided: "表决未通过" }[e.verdict.outcome];
      frame.caption = e.verdict.ending;
      frame.detail = e.text;
      const image = assets[pictures.reveal];
      if (image) frame.panels.push({ image });
      break;
    }
    case "wish":
      frame.title = name(e.seat) + "的私愿";
      frame.caption = e.met ? "如愿" : "未如愿";
      frame.detail = story.roles[e.seat].wish;
      portrait(e.seat);
      break;
    case "control":
      throw Error("脚本排演不切换操作者");
  }
  return frame;
}
