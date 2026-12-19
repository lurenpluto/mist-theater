import { clueLine } from "../domain/content.ts";
import { minutes } from "../domain/review.ts";
import { type Run, visible } from "../engine/play.ts";
import { facts } from "../engine/state.ts";

function clock(value: number) {
  return [Math.floor(value / 60), value % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function part(text: string) {
  const value = text.replaceAll("两", "二").replace(
    /[零一二三四五六七八九]/g,
    (x) => String("零一二三四五六七八九".indexOf(x)),
  );
  const tens = /^([1-5])?十(\d)?$/.exec(value);
  if (tens) return Number(tens[1] ?? 1) * 10 + Number(tens[2] ?? 0);
  return /^\d{1,2}$/.test(value) ? Number(value) : NaN;
}

function spokenTime(text: string, playedAt?: string) {
  return text.replaceAll("：", ":").replace(
    /(凌晨|早上|上午|中午|下午|傍晚|晚上|夜里)?([\d零一二两三四五六七八九十]+)点(整|半|过?[\d零一二两三四五六七八九十]+分?)/g,
    (raw, period, h, m) => {
      let hour = part(h);
      const minute = m === "整" ? 0 : m === "半" ? 30 : part(m.replace(/^过|分$/g, ""));
      if (!(hour < 24 && minute < 60)) return raw;
      if (hour >= 1 && hour <= 12) {
        if (period) {
          hour = hour % 12 + (["凌晨", "早上", "上午"].includes(period) ? 0 : 12);
        } else {
          if (!playedAt) return raw;
          const periods = (minutes(playedAt) - (hour * 60 + minute)) / 720;
          if (Math.abs(periods % 1) === 0.5) return raw;
          hour = (hour + 12 * Math.round(periods) + 24) % 24;
        }
      }
      return clock(hour * 60 + minute);
    },
  );
}

export function desk(run: Run, seat: string | null, withClaims = true) {
  const { story, troupe } = run.play;
  const state = facts(run);
  const name = (id: string) => troupe.cast.find((c) => c.id === id)!.name;
  const known = seat ? state.views.get(seat)! : state.disclosed;
  const view = seat ? { kind: "seat" as const, seat } : { kind: "public" as const };
  const log = run.log.filter(({ event }) => visible(event, view));
  const documents = [...known.keys()].map((id, i) => {
    const e = story.evidence.find((card) => card.id === id)!;
    return {
      key: "E" + (i + 1),
      id,
      title: e.title,
      record: [clueLine(e.clue, name), e.caption].filter(Boolean).join(" "),
      public: state.disclosed.has(id),
      held: !!seat && state.holders.get(id) === seat && !state.disclosed.has(id),
      eventId: known.get(id)!,
      history: log.filter((r) => r.frame.exhibit === id).map(({ event, frame }) =>
        (event.audience.kind === "public" ? "公开" : "私下") + " · " + frame.title
      ),
    };
  });
  const claims = log.flatMap(({ event: e }) =>
    withClaims && e.kind === "action" && e.action.kind === "speak"
      ? [{
        eventId: e.eventId,
        speaker: name(e.actor),
        text: e.action.text,
        public: e.audience.kind === "public",
        target: e.action.target ? name(e.action.target) : "",
      }]
      : []
  ).map((claim, i) => ({ ...claim, key: "T" + (i + 1) }));
  const terms = {
    pending: "等候回应",
    accepted: "已承诺保密",
    withdrawn: "出示后撤回",
    declined: "已拒绝",
    broken: "违约公开",
    kept: "守约",
    expired: "未接受，已过期",
  };
  const deals = [...state.deals].flatMap(([id, d]) =>
    seat && (seat === d.from || seat === d.to)
      ? [{
        id,
        from: name(d.from),
        to: name(d.to),
        title: story.evidence.find((e) => e.id === d.item)!.title,
        status: terms[d.status],
        trust: d.status === "broken" ? "失信" : d.status === "kept" ? "守信" : "",
      }]
      : []
  );
  const timeline: { at: string; label: string; text: string; eventId?: string }[] = [];
  const track = (text: string, label: string, eventId?: string, normalized = text) => {
    for (const at of new Set(normalized.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g))) {
      timeline.push({ at, label, text, eventId });
    }
  };
  if (seat) { for (const t of story.roles[seat].observations) track(t, "亲历"); }
  const items = story.evidence.filter((e) => known.has(e.id));
  const recording = items.map((e) => e.clue).find((c) => c.kind === "recording");
  const spoken = claims.map((c) => ({ ...c, normalized: spokenTime(c.text, recording?.playedAt) }));
  for (const c of spoken) {
    const inferred = c.normalized !== c.text.replaceAll("：", ":");
    track(
      c.text,
      c.key + " · " + c.speaker + "的说法" + (inferred ? " · 口语推算" : ""),
      c.eventId,
      c.normalized,
    );
  }
  for (const doc of documents) {
    const clue = items.find((e) => e.id === doc.id)!.clue;
    if (clue.kind === "shift") {
      for (const s of clue.slots) {
        const assertion = new RegExp(
          "(?:^|[，。！\\s])(?:我(?:在|是)?\\s*" + s.at + "\\s*(?:在)?|" + s.at +
            "\\s*(?:是)?我(?:在)?)(?:独自|单独)?值机(?:[，。！\\s]|$)",
        );
        for (const c of spoken) {
          if (c.speaker === name(s.operator) || !assertion.test(c.normalized)) continue;
          timeline.push({
            at: s.at,
            label: "待核对 · " + c.key + " / " + doc.key,
            text: c.speaker + "自称值机，值班簿登记的是" + name(s.operator) + "。",
            eventId: c.eventId,
          });
        }
        timeline.push({
          at: s.at,
          label: doc.key + " · 值班簿",
          text: name(s.operator) + "独自值机",
          eventId: doc.eventId,
        });
      }
    } else track(doc.record, doc.key + " · " + doc.title, doc.eventId);
  }
  const timer = items.map((e) => e.clue).find((c) => c.kind === "timer");
  if (recording) {
    for (const delay of recording.settings.filter((n) => !timer || timer.minutes === n)) {
      const time = (minutes(recording.playedAt) - delay + 1440) % 1440;
      const at = clock(time);
      timeline.push({
        at,
        label: timer ? "按记录倒推" : "可能的启动时间",
        text: recording.playedAt + " 播出，倒推 " + delay + " 分钟",
      });
    }
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at));
  return { documents, claims, deals, timeline };
}

export function crossCheck(info: ReturnType<typeof desk>) {
  return {
    证词: info.claims.map((c) => [c.key, c.public ? "公开" : "私下", c.speaker, c.target, c.text]),
    时间线: info.timeline.map((t) => [t.at, t.label, t.text]),
    约定: info.deals.map((d) => [d.from, d.to, d.title, d.status, d.trust]),
  };
}
