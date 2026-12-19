import type { CharacterId, Evidence, EvidenceId, Mystery, Troupe } from "./content.ts";
import type { Settlement } from "./session.ts";

export function minutes(time: string) {
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) throw Error("无效时刻 " + time);
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

export function candidates(people: CharacterId[], visible: Evidence[]): CharacterId[] {
  let choices = new Set(people);
  const clues = visible.map((e) => e.clue);
  for (const clue of clues) {
    if (clue.kind === "admission") choices = choices.intersection(new Set(clue.people));
    if (clue.kind === "alibi") choices = choices.difference(new Set(clue.people));
  }
  const recording = clues.find((c) => c.kind === "recording");
  const shift = clues.find((c) => c.kind === "shift");
  const timer = clues.find((c) => c.kind === "timer");
  if (recording && shift) {
    const times = recording.settings
      .filter((delay) => !timer || delay === timer.minutes)
      .map((delay) => (minutes(recording.playedAt) - delay + 1440) % 1440);
    const operators = shift.slots.filter((slot) => times.includes(minutes(slot.at))).map((s) =>
      s.operator
    );
    choices = choices.intersection(new Set(operators));
  }
  return [...choices];
}

export function publicOpening(mystery: Mystery) {
  const { id, version, opening, evidence } = mystery;
  return { id, version, ...opening, evidence: evidence.filter((e) => e.access.kind === "public") };
}

export function seatOpening(mystery: Mystery, seat: CharacterId) {
  if (!Object.hasOwn(mystery.roles, seat)) throw Error("席位不存在");
  const { secret, observations, wish, opening, dilemma } = mystery.roles[seat];
  const held = mystery.evidence.filter((e) => e.access.kind === "held" && e.access.holder === seat);
  return {
    ...publicOpening(mystery),
    seat,
    brief: { secret, observations, wish, opening, dilemma },
    held,
  };
}

function distinct(ids: string[], subject: string) {
  if (new Set(ids).size !== ids.length || ids.some((id) => !id.trim())) {
    throw Error(subject + " 重复或为空");
  }
}

export function checkBook(troupe: Troupe, mystery: Mystery) {
  const ids = troupe.cast.map((c) => c.id);
  const assert = (ok: boolean, issue: string) => {
    if (!ok) throw Error(mystery.id + " / " + issue);
  };
  const seats = Object.keys(mystery.roles);
  const known = (people: CharacterId[]) => people.every((id) => ids.includes(id));
  const { truth, opening, evidence } = mystery;
  distinct(ids, "角色编号");
  assert(troupe.id === mystery.troupe.id && troupe.version === mystery.troupe.version, "剧团版本不符");
  assert(
    ids.length === seats.length && known(seats) && ids.includes(truth.responsible),
    "角色或责任人不在剧团中",
  );
  assert(
    Number.isInteger(opening.majority) && opening.majority > seats.length / 2 &&
      opening.majority <= seats.length,
    "票数门槛无效",
  );
  assert(
    Number.isInteger(opening.investigationLimit) && opening.investigationLimit >= 0,
    "调查次数无效",
  );
  for (const c of troupe.cast) {
    assert(
      known(Object.keys(c.relations)) && !Object.hasOwn(c.relations, c.id),
      "人物关系指向未知角色或自己",
    );
    const { left, right } = c.portrait;
    assert(0 <= left && left < right && right <= troupe.portraitSheet.width, "立绘范围错误");
  }
  const times = truth.timeline.map((row) => minutes(row.at));
  assert(times.length > 0 && times.every((t, i) => !i || times[i - 1] <= t), "时间线倒序或为空");
  distinct(evidence.map((e) => e.id), "证据编号");
  const collection = new Map(evidence.map((e) => [e.id, e]));
  const get = (id: string) => {
    const e = collection.get(id);
    if (!e) throw Error(mystery.id + " / 未知证据 " + id);
    return e;
  };
  for (const { condition } of Object.values(mystery.roles)) {
    if ("evidence" in condition) {
      assert(condition.evidence.length > 0, "私愿缺少证据");
      condition.evidence.forEach(get);
    }
    if (condition.kind === "avoid") assert(ids.includes(condition.target), "私愿目标不存在");
  }
  const visited = new Set<string>();
  function collectInvestigations(id: EvidenceId, route: Set<string>, stack: Set<string>) {
    const { access } = get(id);
    if (access.kind === "held") throw Error(mystery.id + " / 无人配合时取不到 " + id);
    if (access.kind === "public" || route.has(id)) return;
    if (stack.has(id)) throw Error(mystery.id + " / 取证条件成环 " + id);
    stack.add(id);
    for (const source of access.requires) collectInvestigations(source, route, stack);
    stack.delete(id);
    route.add(id);
  }
  for (const { id, access, clue } of evidence) {
    if (access.kind === "held") assert(ids.includes(access.holder), "证据持有人不存在");
    if (access.kind === "investigate") collectInvestigations(id, visited, new Set());
    if ("people" in clue) assert(clue.people.length > 0 && known(clue.people), "物证指向未知角色");
    if (clue.kind === "recording") {
      const at = minutes(clue.playedAt);
      distinct(clue.settings.map(String), "延时档位");
      assert(
        clue.settings.length > 0 &&
          clue.settings.every((n) => Number.isInteger(n) && n >= 0 && n <= at),
        "延时档位无效",
      );
    }
    if (clue.kind === "shift") {
      distinct(clue.slots.map((s) => s.at), "独占值机时刻");
      for (const slot of clue.slots) minutes(slot.at);
      assert(known(clue.slots.map((s) => s.operator)), "排班人员不存在");
    }
  }
  const clues = evidence.map((e) => e.clue);
  const recording = clues.find((c) => c.kind === "recording");
  const timer = clues.find((c) => c.kind === "timer");
  const shifts = clues.find((c) => c.kind === "shift");
  if (recording || timer || shifts) {
    for (const kind of ["recording", "timer", "shift"]) {
      assert(clues.filter((c) => c.kind === kind).length === 1, "需各一份播出、定时和值班记录");
    }
    if (recording && timer && shifts) {
      assert(recording.settings.includes(timer.minutes), "自记纸条不在设备档位内");
      assert(
        recording.settings.every((n) =>
          shifts.slots.some((s) => minutes(s.at) + n === minutes(recording.playedAt))
        ),
        "有延时档位找不到值机人",
      );
    }
  }
  const route = new Set<string>();
  distinct(truth.proof, "证明路径");
  for (const id of truth.proof) collectInvestigations(id, route, new Set());
  assert(route.size <= opening.investigationLimit, "无人配合时调查次数不足");
  const accessible = evidence.filter((e) => e.access.kind === "public" || route.has(e.id));
  assert(candidates(ids, publicOpening(mystery).evidence).length > 1, "开局已经锁定答案或线索矛盾");
  const answers = candidates(ids, accessible);
  assert(answers.length === 1 && answers[0] === truth.responsible, "标准调查路径无法唯一证明真相");
  assert(candidates(ids, evidence).includes(truth.responsible), "其他证物与真相冲突");
  return { investigations: [...route], answer: answers[0] };
}

export function reviewBallot(
  mystery: Mystery,
  votes: Record<CharacterId, CharacterId | null>,
  published: EvidenceId[],
  nominee?: CharacterId,
): Settlement {
  const { roles, opening, truth } = mystery;
  const ids = Object.keys(roles);
  if (opening.ballot === "search" ? !nominee || !ids.includes(nominee) : nominee !== undefined) {
    throw Error("提案无效");
  }
  if (Object.keys(votes).length !== ids.length || ids.some((id) => !Object.hasOwn(votes, id))) {
    throw Error("票据不齐");
  }
  if (published.some((id) => !mystery.evidence.some((e) => e.id === id))) throw Error("未知公开证据");
  const counts = new Map<string, number>();
  for (const choice of Object.values(votes)) {
    if (choice === null) continue;
    if (!ids.includes(choice) || (nominee && choice !== nominee)) throw Error("无效票选对象");
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
  }
  const target = ids.find((id) => (counts.get(id) ?? 0) >= opening.majority) ?? null;
  const outcome = target === null ? "undecided" : target === truth.responsible ? "solved" : "mistaken";
  const disclosed = new Set([...published, ...publicOpening(mystery).evidence.map((e) => e.id)]);
  const wishes = Object.fromEntries(ids.map((id) => {
    const goal = roles[id].condition;
    switch (goal.kind) {
      case "solve":
        return [id, outcome === "solved"];
      case "avoid":
        return [id, target !== goal.target];
      case "vote_correctly":
        return [id, votes[id] === truth.responsible];
      case "keep_sealed":
        return [id, goal.evidence.every((e) => !disclosed.has(e))];
      case "publish":
        return [id, goal.evidence.every((e) => disclosed.has(e))];
    }
  }));
  return { target, outcome, wishes, ending: mystery.direction.endings[outcome] };
}
