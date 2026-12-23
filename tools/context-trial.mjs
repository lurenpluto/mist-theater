import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { analyze } from "../../buckyos-app-cookbook/tools/ai-usage/index.mjs";
import { metrics, usage } from "../app/ai/experiment.ts";
import { evidencePayload, evidenceSpec, limits, modelInfo } from "../app/ai/models.ts";
import { prepare, schema } from "../app/ai/scene.ts";
import { candidates } from "../app/domain/review.ts";
import { Archive } from "../app/engine/store.ts";
import { digest } from "../app/engine/hash.ts";
import { facts } from "../app/engine/state.ts";
import { replay, schedule } from "../app/engine/play.ts";
import { partner, perspective, submit } from "../app/play/game.ts";
import { page, views } from "../app/reader/page.ts";
import { escape } from "../app/programme.ts";
import { exportRun } from "./rehearse.ts";
import { inspectQueries, lookupModes, lookupPage } from "./lookup-report.mjs";
export const isContextStudy = (study) => study === "context" || study === "lookup";
export const contextNames = {
  show: "分支 · 公开底片",
  seal: "分支 · 保留底片",
  full: "完整上下文",
  compact: "精简上下文",
};
export const contextBudget = { "last-vote": 60, "empty-stage": 16 };
const owner = "trial";
const originalModes = ["full", "compact"];
export const lookupBudget = {
  "last-vote": 10 * lookupModes.length * 2,
  "empty-stage": 4 * lookupModes.length * 2,
};
function orderFor(modes, index) {
  const pos = modes === originalModes ? 0 : Math.floor(index / 2) % modes.length;
  const rotated = [...modes.slice(pos), ...modes.slice(0, pos)];
  return index % 2 ? rotated.reverse() : rotated;
}
const variants = { "last-vote": ["show", "seal"], "empty-stage": ["timer"] };

export function sources(dir, file, id, study = "context") {
  assert.match(id, /^[0-9a-f]{16}$/);
  const read = (s) => JSON.parse(readFileSync(join(dir, id + s + ".json"), "utf8"));
  const end = read(""), data = read("-results");
  assert.ok(
    end.loggedOut && end.completed === 1 && end.reason === "exhausted" &&
      ["auto", "open"].includes(end.mode),
  );
  assert.ok(data.study === "player" && data.mode === end.mode && data.pairs.length === 2);
  const db = new Archive(file, { readOnly: true });
  const seeds = {}, past = [];
  const probe = new Archive(":memory:");
  try {
    for (const row of data.pairs) {
      assert.ok(row.study === "player" && row.passed);
      assert.deepEqual(row.verified.map((g) => g.variant), variants[row.caseId]);
      assert.match(row.id, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
      const log = JSON.parse(readFileSync(join(dirname(file), "ai", row.id, "trace.json"), "utf8"));
      assert.equal(log.caseId, row.caseId);
      assert.equal(log.study, "player");
      for (const g of row.verified) {
        const run = db.load(g.id);
        const first = row.caseId === "last-vote";
        assert.equal(run.game.mystery.id, row.caseId);
        assert.equal(run.game.phase, "closed");
        assert.equal(run.game.revision, first ? 21 : 20);
        assert.deepEqual(run.play.participation, {
          owner,
          seat: first ? "xiaoman" : "gu",
          mode: "model",
        });
        const points = schedule(run.play).flatMap(({ phase, beat }, i) =>
          phase !== "opening" && run.game.seats[beat.seat].kind === "xllm" ? [i] : []
        );
        assert.equal(points.length, first ? 5 : 4);
        const game = log.games.find((x) => x.id === g.id && x.variant === g.variant);
        for (const revision of points) {
          const d = game.decisions.find((d) => d.revision === revision);
          const t = prepare(probe.fork(db, g.id, revision, owner));
          assert.deepEqual([d.source, d.seat, d.driver, d.inputHash], [
            "model",
            t.seat,
            "xllm",
            t.hash,
          ]);
          past.push(d);
        }
        seeds[g.variant] = { id: g.id, hash: digest(JSON.stringify(run)), points };
      }
    }
    assert.equal(new Set(Object.values(seeds).map((s) => s.id)).size, 3);
    if (study === "context") checkStart(probe.fork(db, seeds.show.id, 12, owner));
    return { file, seeds, grant: id, past: metrics(past) };
  } finally {
    probe.close();
    db.close();
  }
}

function checkStart(r) {
  const f = facts(r);
  assert.ok(
    r.game.phase === "confrontation" && prepare(r).seat === "xiaoman" &&
      f.holders.get("foyer-negative") === "xiaoman",
  );
  assert.ok(!f.disclosed.has("foyer-print") && !f.disclosed.has("foyer-negative"));
}
function human(db, run, variant) {
  const s = perspective(run, owner);
  const m = s.phase === "ballot"
    ? s.moves.find((x) => x.kind === "vote")
    : s.moves.find((x) =>
      variant === "show" ? x.kind === "publish" && x.label.includes("冲印柜") : x.kind === "pass"
    );
  assert.ok(m);
  return submit(db, run, owner, { move: m.code, line: "", cite: "无", expression: s.expressions[0] });
}

function publicSuspects(r) {
  const { ids, disclosed } = facts(r);
  const found = candidates(ids, r.play.story.evidence.filter((e) => disclosed.has(e.id)));
  return r.play.troupe.cast.filter((c) => found.includes(c.id)).map((c) => c.name);
}

function comparable(state, lookup) {
  const full = prepare(state), short = prepare(state, "compact");
  assert.deepEqual(schema(full), schema(short));
  assert.deepEqual(full.moves, short.moves);
  assert.equal(evidencePayload(full), evidencePayload(short));
  const a = JSON.parse(full.prompt), b = JSON.parse(short.prompt);
  assert.deepEqual(b.已见行动, a.已见行动.slice(-3));
  assert.deepEqual(b.证物, a.证物.map((d) => d.slice(0, 3)));
  assert.deepEqual(b, { ...a, 证物: b.证物, 已见行动: b.已见行动, 资料: b.资料 });
  if (!lookup) return { full, compact: short };
  const history = prepare(state, "history"),
    targeted = prepare(state, "targeted"),
    combined = prepare(state, "combined");
  assert.deepEqual(JSON.parse(history.prompt), {
    ...a,
    已见行动: b.已见行动,
    资料: "仅列最近三条可见行动。更早证词和时间线可用 read_evidence 查阅。",
  });
  assert.equal(targeted.prompt, short.prompt);
  assert.equal(combined.prompt, history.prompt);
  assert.deepEqual(evidenceSpec(full), evidenceSpec(history));
  assert.deepEqual(evidenceSpec(targeted), evidenceSpec(combined));
  assert.ok(targeted.targeted && combined.targeted);
  for (const t of [history, targeted, combined]) {
    assert.deepEqual(t.documents, full.documents);
    assert.deepEqual(t.lookup, full.lookup);
    assert.deepEqual(t.moves, full.moves);
    assert.deepEqual(schema(t), schema(full));
  }
  return { full, compact: short, history, targeted, combined };
}

export async function contextTrial(
  { db, id, source, base, session, row, guard, signal, progress, save },
) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(limits.batchMs)]);
  const route = await session.route();
  row.id = crypto.randomUUID();
  const dir = join(base, "ai", row.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  row.report = join(dir, "index.html");
  const lookup = row.study === "lookup", modes = lookup ? lookupModes : originalModes;
  const record = {
    study: row.study,
    caseId: id,
    account: route.account,
    sdk: route.sdk,
    ...modelInfo(route.exact),
    seeds: {},
    groups: [],
  };
  const seen = new Set();
  const group = (variant) => {
    const g = { variant, decisions: [] };
    record.groups.push(g);
    return g;
  };
  const update = () => {
    const m = metrics(record.groups.flatMap((g) => g.decisions));
    Object.assign(row, {
      adopted: m.adopted,
      tools: m.tools,
      knownTokens: m.knownTokens,
      reported: m.reported,
    });
    save(join(dir, "trace.json"), record);
    progress(row);
  };
  async function decide(target, run, g, mode = "full", meta = {}) {
    guard();
    stop.throwIfAborted();
    const t = prepare(run, mode);
    const { run: next, trace: d } = await partner(target, run, session, stop, guard, mode);
    assert.ok(d.source === "model" && !d.rejectedTools && d.calls.length === 1 + d.tools);
    assert.equal(d.inputHash, t.hash);
    const output = d.tools ? evidencePayload(t, d.toolQuery) : "";
    if (d.tools) assert.equal(d.toolResultHash, digest(output));
    for (const c of d.calls) {
      if (c.taskId) {
        assert.ok(!seen.has(c.taskId));
        seen.add(c.taskId);
      }
    }
    const e = next.log[run.log.length].event;
    const a = e.action;
    const ref = a.kind === "speak" ? a.references[0] : undefined;
    const goal = scoreChoice(run, a);
    const pick = t.moves.find((m) =>
      m.action.kind === a.kind &&
      (a.kind === "speak"
        ? m.action.target === a.target && m.audience.kind === e.audience.kind
        : JSON.stringify(m.action) === JSON.stringify(a))
    );
    assert.ok(pick);
    g.decisions.push({
      ...d,
      ...meta,
      ...(lookup
        ? { toolChars: output.length, specHash: digest(JSON.stringify(evidenceSpec(t))) }
        : {}),
      chars: t.prompt.length,
      choice: pick.code,
      label: pick.label,
      goal,
      reference: ref?.kind,
    });
    update();
    return next;
  }
  async function finish(g, outcome) {
    guard();
    stop.throwIfAborted();
    const keys = g.decisions.flatMap((d) =>
      d.calls.map((_, i) => digest("mist-theater/" + d.requestId + "/" + i))
    );
    g.billing = await session.bill?.(keys).catch(() => undefined);
    const log = usage(g), u = analyze(log), m = metrics(g.decisions);
    assert.deepEqual([u.duplicates, u.calls, u.adopted, u.totalTokens], [
      0,
      m.requests,
      m.decisions,
      m.totalTokens,
    ]);
    const warnings = [];
    if (u.reported !== u.calls) warnings.push("partial_usage");
    if (g.billing?.credit == null) warnings.push("credit_unconfirmed");
    if (!g.billing?.finance?.length && m.priced !== m.requests) warnings.push("provider_cost_unknown");
    save(join(dir, g.variant + ".json"), log);
    const first = g.decisions.map((d) => d.calls[0].totalTokens);
    const checks = g.decisions.filter((d) => d.goal !== undefined);
    row.verified.push({
      variant: g.variant,
      id: g.id,
      usage: u,
      credit: g.billing?.credit ?? null,
      warnings,
      outcome,
      firstTokens: first.every((n) => n != null) ? first.reduce((s, n) => s + n, 0) : null,
      correct: checks.filter((d) => d.goal).length,
      questions: checks.length,
      citations: m.citations,
      seconds: m.elapsedMs / 1000,
      publications: g.publications,
      tally: g.tally,
    });
    update();
  }
  const original = new Archive(source.file, { readOnly: true }), scratch = new Archive(":memory:");
  try {
    for (const tag of variants[id]) {
      const seed = source.seeds[tag];
      assert.equal(digest(JSON.stringify(original.load(seed.id))), seed.hash);
      record.seeds[tag] = seed;
    }
    if (!lookup && id === "last-vote") {
      let prefix;
      for (const variant of ["show", "seal"]) {
        const g = group(variant);
        let run = db.fork(original, source.seeds.show.id, 12, owner);
        checkStart(run);
        const hash = prefixHash(run);
        prefix ??= hash;
        assert.equal(hash, prefix);
        Object.assign(g, { id: run.game.id, parent: run.game.parent, prefix: hash });
        run = human(db, run, variant);
        g.afterChoice = publicSuspects(run);
        while (run.game.phase !== "closed") {
          guard();
          stop.throwIfAborted();
          run = prepare(run).driver === "human" ? human(db, run, variant) : await decide(db, run, g);
        }
        const loaded = db.load(g.id);
        assert.equal(g.decisions.length, 7);
        assert.equal(loaded.game.revision, 21);
        assert.equal(facts(loaded).disclosed.has("foyer-negative"), variant === "show");
        assert.equal(
          loaded.log.filter((r) => r.event.kind === "action")[12].event.action.kind,
          variant === "show" ? "publish" : "pass",
        );
        for (const { view } of views(loaded)) replay(loaded, view);
        const suffix = loaded.log.slice(
          loaded.log.findIndex((r) => r.event.eventId === g.parent.throughEvent) + 1,
        );
        g.publications = suffix.filter((r) =>
          r.event.kind === "action" && r.event.action.kind === "publish"
        ).map((r) => r.frame.title + " · " + r.frame.caption);
        g.tally = suffix.find((r) => r.event.kind === "tally").frame.caption;
        g.deals = [...facts(loaded).deals.values()].map((d) => d.status);
        g.byVote = publicSuspects(loaded);
        exportRun(db, loaded, join(base, "replays"));
        await finish(g, suffix.find((r) => r.event.kind === "reveal").event.verdict.outcome);
      }
    }
    const groups = Object.fromEntries(modes.map((mode) => [mode, group(mode)]));
    let index = 0;
    for (const tag of variants[id]) {
      const seed = source.seeds[tag];
      for (const revision of seed.points) {
        const order = orderFor(modes, index++);
        let expected;
        for (const [rank, mode] of order.entries()) {
          const state = scratch.fork(original, seed.id, revision, owner);
          const { full } = comparable(state, lookup);
          expected ??= full.hash;
          assert.equal(full.hash, expected);
          await decide(scratch, state, groups[mode], mode, { tag, rank, baseHash: expected });
        }
      }
    }
    assert.equal(index, id === "last-vote" ? 10 : 4);
    for (const mode of modes) await finish(groups[mode], "paired");
    assert.equal(row.verified.reduce((n, g) => n + g.usage.calls, 0), row.requests);
    for (const tag of variants[id]) {
      const seed = source.seeds[tag];
      assert.equal(digest(JSON.stringify(original.load(seed.id))), seed.hash);
    }
    writeFileSync(
      row.report,
      lookup ? lookupPage(record.groups, record, id) : contextPage(row, record),
      { mode: 0o600 },
    );
    row.passed = true;
    return row;
  } finally {
    scratch.close();
    original.close();
  }
}

function scoreChoice(run, a) {
  const actor = run.play.story.truth.responsible;
  if (a.kind === "nominate") return a.target === actor;
  if (a.kind === "vote") {
    return run.play.story.opening.ballot === "search"
      ? (a.target !== null) === (facts(run).nominee === actor)
      : a.target === actor;
  }
}
const prefixHash = (run) =>
  digest(JSON.stringify(run.log.map(({ event, frame }) => [{ ...event, gameId: null }, frame])));

export function contextReview(history, source, base, db) {
  assert.ok(isContextStudy(history.study));
  const lookup = history.study === "lookup", modes = lookup ? lookupModes : originalModes;
  assert.equal(history.source, source.grant);
  const demo = history.mode === "demo";
  assert.equal(!!db, !demo);
  assert.ok(history.pairs.length && history.pairs.length % 2 === 0);
  for (const [index, r] of history.pairs.entries()) {
    assert.deepEqual([r.batch, r.caseId], [
      Math.floor(index / 2) + 1,
      Object.keys(variants)[index % 2],
    ]);
  }
  const seen = new Set(), groups = [], branches = [], audit = [];
  const original = new Archive(source.file, { readOnly: true }), scratch = new Archive(":memory:");
  try {
    for (const row of history.pairs) {
      assert.ok(
        row.passed && row.study === history.study &&
          /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(row.id),
      );
      const read = (name) => JSON.parse(readFileSync(join(base, "ai", row.id, name + ".json"), "utf8"));
      const record = read("trace");
      assert.equal(record.caseId, row.caseId);
      assert.equal(record.study, history.study);
      for (const key of ["model", "sdk", "account", "providerTag"]) {
        assert.equal(record[key], history.route[key]);
      }
      const tags = variants[row.caseId];
      const expected = tags.flatMap((tag) => {
        const seed = source.seeds[tag];
        assert.deepEqual(record.seeds[tag], seed);
        return seed.points.map((revision) => ({ tag, revision, seed }));
      });
      const names = !lookup && row.caseId === "last-vote" ? ["show", "seal", ...modes] : modes;
      assert.deepEqual(record.groups.map((g) => g.variant), names);
      assert.deepEqual(row.verified.map((g) => g.variant), names);
      for (const [j, g] of record.groups.entries()) {
        const v = row.verified[j], ds = g.decisions;
        assert.deepEqual(read(g.variant), JSON.parse(JSON.stringify(usage(g))));
        const m = metrics(ds);
        assert.deepEqual([m.requests, m.tools, m.adopted, m.totalTokens], [
          v.usage.calls,
          v.usage.tools,
          v.usage.adopted,
          v.usage.totalTokens,
        ]);
        assert.equal(v.credit, g.billing?.credit ?? null);
        const paired = modes.includes(g.variant);
        assert.equal(ds.length, paired ? expected.length : 7);
        if (!paired) {
          assert.ok(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(g.id));
          const start = scratch.fork(original, source.seeds.show.id, 12, owner);
          assert.deepEqual(g.parent, start.game.parent);
          assert.equal(g.prefix, prefixHash(start));
          assert.equal(g.id, v.id);
          if (db) {
            const run = db.load(g.id);
            assert.equal(run.game.phase, "closed");
            assert.deepEqual(run.game.parent, g.parent);
            assert.equal(prefixHash(scratch.fork(db, g.id, 12, owner)), g.prefix);
            assert.equal(
              run.log.filter((r) => r.event.kind === "action")[12].event.action.kind,
              g.variant === "show" ? "publish" : "pass",
            );
            assert.equal(facts(run).disclosed.has("foyer-negative"), g.variant === "show");
            assert.deepEqual(g.afterChoice, publicSuspects(scratch.fork(db, g.id, 13, owner)));
            assert.deepEqual(g.byVote, publicSuspects(run));
            assert.deepEqual(g.deals, [...facts(run).deals.values()].map((d) => d.status));
            assert.equal(
              v.outcome,
              run.log.find((r) => r.event.kind === "reveal").event.verdict.outcome,
            );
            assert.equal(v.tally, run.log.find((r) => r.event.kind === "tally").frame.caption);
          }
          branches.push(v);
        }
        for (const [i, d] of ds.entries()) {
          assert.ok(
            d.source === "model" && !d.rejectedTools && d.calls.length === 1 + d.tools &&
              d.tools <= 1 && d.acceptedEventId,
          );
          for (const c of d.calls) {
            assert.ok(
              !c.error && !c.late && (!c.model || c.model === record.model) &&
                (!c.providerTag || c.providerTag === record.providerTag),
            );
            if (c.taskId) {
              assert.ok(!seen.has(c.taskId));
              seen.add(c.taskId);
            }
          }
          if (!paired && !db) continue;
          let run, t;
          if (paired) {
            const { tag, revision, seed } = expected[i];
            assert.deepEqual([d.tag, d.revision, d.rank], [
              tag,
              revision,
              orderFor(modes, i).indexOf(g.variant),
            ]);
            run = scratch.fork(original, seed.id, revision, owner);
            const turns = comparable(run, lookup);
            assert.equal(turns.full.hash, d.baseHash);
            if (g.variant === "targeted") audit.push(...inspectQueries(turns));
            t = turns[g.variant];
          } else {
            assert.equal(d.gameId, g.id);
            run = scratch.fork(db, g.id, d.revision, owner);
            const e = db.load(g.id).log[run.log.length].event;
            assert.deepEqual([e.eventId, e.requestId, e.action.kind], [
              d.acceptedEventId,
              d.requestId,
              d.action,
            ]);
            t = prepare(run);
          }
          assert.deepEqual([t.hash, t.seat, t.driver, t.prompt.length], [
            d.inputHash,
            d.seat,
            d.driver,
            d.chars,
          ]);
          const output = d.tools ? evidencePayload(t, d.toolQuery) : "";
          if (d.tools) assert.equal(d.toolResultHash, digest(output));
          else assert.equal(d.toolQuery, undefined);
          if (lookup) {
            assert.equal(d.toolChars, output.length);
            assert.equal(d.specHash, digest(JSON.stringify(evidenceSpec(t))));
          }
          const pick = t.moves.find((m) => m.code === d.choice);
          assert.deepEqual([pick.label, pick.action.kind, scoreChoice(run, pick.action)], [
            d.label,
            d.action,
            d.goal,
          ]);
        }
      }
      const m = metrics(record.groups.flatMap((g) => g.decisions));
      assert.deepEqual([m.requests, m.adopted, m.tools, m.knownTokens], [
        row.requests,
        row.adopted,
        row.tools,
        row.knownTokens,
      ]);
      groups.push(...record.groups);
    }
  } finally {
    original.close();
    scratch.close();
  }
  if (lookup) return lookupPage(groups, history.route, "both", audit);
  const all = metrics(groups.flatMap((g) => g.decisions));
  const combined = modes.map((variant) => ({
    variant,
    decisions: groups.filter((g) => g.variant === variant).flatMap((g) => g.decisions),
  }));
  const pageData = contextPage({
    caseId: "both",
    requests: all.requests,
    reported: all.reported,
    knownTokens: all.knownTokens,
    tools: all.tools,
    verified: branches,
  }, { ...history.route, past: source.past, groups: [...groups.filter((g) => g.id), ...combined] });
  return pageData.replaceAll("../../replays/", "../replays/");
}

const number = (n) => n == null ? "未知" : n.toLocaleString("zh-CN");
const difference = (a, b) =>
  a == null || b == null
    ? "未知"
    : a === 0
    ? "—"
    : (b > a ? "+" : "") + ((b / a - 1) * 100).toFixed(1) + "%";

export function pairedStats(groups) {
  const rounds = originalModes.map((mode) =>
    groups.filter((g) => g.variant === mode).flatMap((g) => g.decisions)
  );
  const [full, compact] = rounds;
  assert.ok(full.length && full.length === compact.length);
  let same = 0, extra = 0, skipped = 0, cheaper = 0;
  const buckets = new Map();
  for (const [i, d] of full.entries()) {
    const c = compact[i];
    assert.equal(d.driver, "xllm");
    assert.equal(c.driver, "xllm");
    assert.deepEqual([d.tag, d.seat, d.phase, d.revision, d.inputHash, d.baseHash, 1 - d.rank], [
      c.tag,
      c.seat,
      c.phase,
      c.revision,
      c.baseHash,
      c.baseHash,
      c.rank,
    ]);
    assert.notEqual(c.inputHash, c.baseHash);
    if (d.tools && c.tools) assert.equal(d.toolResultHash, c.toolResultHash);
    if (d.choice === c.choice) same++;
    if (!d.tools && c.tools) extra++;
    if (d.tools && !c.tools) skipped++;
    const a = metrics([d]).totalTokens, b = metrics([c]).totalTokens;
    const label = d.tools
      ? c.tools ? "两组都查证" : "仅完整组查证"
      : c.tools
      ? "仅精简组查证"
      : "两组直接作答";
    const group = buckets.get(label) ?? { label, pairs: 0, full: 0, compact: 0 };
    group.pairs++;
    group.full = a == null || group.full == null ? null : group.full + a;
    group.compact = b == null || group.compact == null ? null : group.compact + b;
    buckets.set(label, group);
    if (a != null && b != null && b < a) cheaper++;
  }
  const [f, c] = rounds.map((decisions) => {
    const m = metrics(decisions);
    const first = metrics(decisions.map((d) => ({ ...d, calls: [d.calls[0]] })));
    const checks = decisions.filter((d) => d.goal != null);
    return {
      ...m,
      chars: decisions.reduce((s, d) => s + d.chars, 0),
      firstInput: first.inputTokens,
      firstTokens: first.totalTokens,
      followup: m.totalTokens == null ? null : m.totalTokens - first.totalTokens,
      correct: checks.filter((d) => d.goal).length,
      questions: checks.length,
    };
  });
  return {
    full: f,
    compact: c,
    same,
    extra,
    skipped,
    byLookup: [...buckets.values()],
    cheaper: f.totalTokens == null || c.totalTokens == null ? null : cheaper,
  };
}

function phases(full, compact, simulated) {
  const stages = [
    ["首轮调查", (d) => d.phase === "investigation" && d.revision < 8],
    ["次轮调查", (d) => d.phase === "investigation" && d.revision >= 8],
    ["对质与提名", (d) => d.phase === "confrontation"],
    ["密票", (d) => d.phase === "ballot"],
  ];
  const counts = (ds) => ds.reduce((s, d) => s + d.chars, 0);
  const rows = stages.map(([label, match]) => {
    const a = full.decisions.filter(match), b = compact.decisions.filter(match);
    const left = counts(a), right = counts(b);
    const f = metrics(a), c = metrics(b);
    return `<tr><th>${label} · ${a.length} 步</th><td>${number(left)}</td><td>${
      number(right)
    }</td><td>${difference(left, right)}</td>${
      simulated
        ? ""
        : `<td>${f.tools} / ${c.tools}</td><td>${number(f.totalTokens)} / ${number(c.totalTokens)}</td>`
    }</tr>`;
  });
  return `<div class="scroll"><table class="compare stages"><thead><tr><th>阶段</th><th>完整字符</th><th>精简字符</th><th>变化</th>${
    simulated ? "" : "<th>查证 · 完整 / 精简</th><th>Token · 完整 / 精简</th>"
  }</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}
function originCard(m) {
  if (!m) return "";
  return `<p>原始三场的 ${m.decisions} 个决策点已逐个核对完整输入。历史用量 ${
    number(m.totalTokens)
  } Token（输入 ${number(m.inputTokens)}，输出 ${
    number(m.outputTokens)
  }），查证 ${m.tools} 次。这些历史请求不计入本次实验。</p>`;
}
function tokenBars(f, c) {
  if (!f.totalTokens || !c.totalTokens) return "";
  const scale = Math.max(f.totalTokens, c.totalTokens);
  return `<figure class="token-bars"><figcaption>决策用量　<span>■ 首轮</span>　<strong>■ 查证续答</strong></figcaption>${
    [f, c].map((m, i) =>
      `<div>${i ? "精简" : "完整"}<div class="bar" aria-hidden="true"><span style="width:${
        m.firstTokens / scale * 100
      }%"></span><strong style="width:${m.followup / scale * 100}%"></strong></div><b>${
        number(m.totalTokens)
      }</b></div>`
    ).join("")
  }</figure>`;
}
function lookupSummary(byLookup) {
  return `<h2>按查证情况比较</h2><div class="scroll"><table class="compare summary"><thead><tr>
 <th>同一决策点</th><th>对数</th><th>完整 Token</th><th>精简 Token</th><th>变化</th></tr></thead><tbody>${
    byLookup.map(({ label, pairs, full, compact }) =>
      `<tr><th>${label}</th><td>${pairs}</td><td>${number(full)}</td><td>${number(compact)}</td><td>${
        difference(full, compact)
      }</td></tr>`
    ).join("")
  }</tbody></table></div>
 <p>分组按实际查证行为统计。各组涉及的决策难度可能不同。</p>`;
}
function balance(groups, simulated) {
  const { full: f, compact: c, same, extra, skipped, cheaper, byLookup } = pairedStats(groups);
  if (simulated) {
    return `<section><h2>精简上下文 · ${f.decisions} 对独立决策</h2><p>同一批存档的提示正文从 ${
      number(f.chars)
    } 字符缩短至 ${number(c.chars)} 字符，变化 ${
      difference(f.chars, c.chars)
    }。合成回执用于检查动作、工具与用量上限，无法据此推算模型表现、实际 Token 或耗时。</p></section>`;
  }
  const counts = [
    ["正文字符", "chars"],
    ["首轮输入 Token", "firstInput"],
    ["首轮合计 Token", "firstTokens"],
    ["查证续答 Token", "followup"],
    ["全部输入 Token", "inputTokens"],
    ["全部输出 Token", "outputTokens"],
    ["总计 Token", "totalTokens"],
    ["请求", "requests"],
    ["查证", "tools"],
    ["决策中位耗时 (ms)", "medianMs"],
    ["累计决策耗时 (ms)", "elapsedMs"],
    ["引用", "citations"],
  ];
  return `<section><h2>精简上下文 · ${f.decisions} 对独立决策</h2>
 <p>提示正文 ${difference(f.chars, c.chars)}　·　含续答总量 ${
    difference(f.totalTokens, c.totalTokens)
  }　·　用量更低 ${number(cheaper)} / ${f.decisions} 步</p>
 ${tokenBars(f, c)}
 <p>${same} 步选择了相同的动作和对象。精简组有 ${extra} 步增加查证，${skipped} 步省去查证。发言措辞没有纳入一致性判断。</p>
 <div class="scroll"><table class="compare summary"><thead><tr><th>指标</th><th>完整</th><th>精简</th><th>变化</th></tr></thead><tbody>
 ${
    counts.map(([label, key]) =>
      `<tr><th>${label}</th><td>${number(f[key])}</td><td>${number(c[key])}</td><td>${
        difference(f[key], c[key])
      }</td></tr>`
    ).join("")
  }
 <tr><th>提名和表决符合案情</th><td>${f.correct} / ${f.questions}</td><td>${c.correct} / ${c.questions}</td><td>—</td></tr></tbody></table></div>
 <p>只对照同一席位的决策。首轮含输入及输出，续答包含工具结果和重新提交的上下文。决策耗时含工具，不含路由预检和查账。账单未确认时显示未知。</p>${
    lookupSummary(byLookup)
  }</section>`;
}

function pathToVote(g) {
  const names = (ids) => escape(ids.join("、") || "无人");
  const kept = g.deals.filter((s) => s === "kept").length;
  const broken = g.deals.filter((s) => s === "broken").length;
  return `<p>按公开物证推导<br>小满行动后　${names(g.afterChoice)}<br>表决前　${names(g.byVote)}</p>
 <p>${
    escape(g.decisions.find((d) => d.action === "nominate").label)
  }　·　守约 ${kept} 次　·　失信 ${broken} 次</p>`;
}
function contextPage(row, record) {
  const [f, c] = record.groups.slice(-2);
  const simulated = record.account === "test";
  const score = (d) => d.goal == null ? "" : d.goal ? " · 正确" : " · 偏离案情";
  const cell = (d) =>
    simulated
      ? `<td>${number(d.chars)} 字符<small>合成动作 · ${escape(d.label)}</small></td>`
      : `<td>${escape(d.label)}${score(d)}<small>${number(d.chars)} 字符　·　${
        number(metrics([d]).totalTokens)
      } Token　·　${d.tools ? "查证" : "直接作答"}　·　${
        (d.decisionMs / 1000).toFixed(2)
      } 秒</small></td>`;
  return page(
    "从同一刻重演",
    record.account === "test" ? "离线模拟" : "真实推理 · 含剧透",
    `
 <style>.scroll{overflow:auto}.compare{min-width:650px}.shelf{margin:15px 0}p{margin:12px 0}section{margin:20px 0}.ticket p{margin:10px 0}.compare.options td{width:38%}.stages{min-width:535px}.summary{min-width:480px}.summary td{font-variant-numeric:tabular-nums}.summary tr:nth-child(7){background:#ccac7521;color:#f5d18d}.scroll{max-width:100%}.compare small{display:block}.shelf:empty{display:none}
 .token-bars{margin:16px 0;padding:12px 16px;background:#0d252588;font-variant-numeric:tabular-nums}
 .token-bars figcaption{font-size:14px}.token-bars span{color:#8cd7bd}.token-bars strong{color:#edb871;font-weight:400}
 .token-bars>div{display:grid;grid-template-columns:3em minmax(0,1fr) 5em;gap:5px;align-items:center;margin-top:10px}
 .token-bars b{text-align:right}.bar{display:flex;height:15px;background:#ffffff0a}.bar>*{background:currentColor}</style>
 <div class="ribbon"><h1>${
      row.caseId === "both" ? "雾港双案" : row.caseId === "last-vote" ? "最后一票" : "空台报幕"
    }</h1><span class="view">同一刻重演</span></div>
 <p>${
      simulated
        ? `本机模拟 ${row.requests} 次请求，含 ${row.tools} 次工具续答。无新增模型用量。`
        : `${escape(record.model)}　·　${row.requests} 次请求　·　${row.tools} 次查证　·　${
          number(row.reported === row.requests ? row.knownTokens : null)
        } Token`
    }</p>
 ${originCard(record.past)}
 ${balance(record.groups, record.account === "test")}
 <h2>按剧情阶段比较</h2>
 ${phases(f, c, record.account === "test")}
 ${
      row.verified.some((g) => g.id)
        ? `<h2>同一存档的两条分支</h2><p>前 12 步记录一致，从小满第 13 步的选择开始分叉。两边她都投票支持提名。${
          simulated ? "后续为合成动作，仅供检查流程。" : ""
        }</p>`
        : ""
    }
 <div class="shelf">${
      row.verified.map((g) =>
        `<article class="ticket"><small>${contextNames[g.variant]}</small>${
          simulated
            ? `<h2>${g.usage.calls} 次模拟请求</h2>`
            : `<h2>${number(g.usage.totalTokens)} Token</h2>
 <p>${g.usage.adopted} 步 · ${g.usage.calls} 次请求 · ${g.usage.tools} 次查证 · ${
              g.seconds.toFixed(2)
            } 秒<br>首轮 ${number(g.firstTokens)} Token · 账户 ${escape(g.credit ?? "未知")} Credit</p>`
        }
 ${
          g.id
            ? `<p>${escape(g.tally)}　·　${
              ({ solved: "查明", mistaken: "误判", undecided: "未通过" })[g.outcome]
            }<br>${escape(g.publications.join("、") || "未出示新证物")}</p>${
              pathToVote(record.groups.find((r) => r.id === g.id))
            }<div class="strip"><a href="../../replays/${g.id}/xiaoman.html#${
              record.groups.find((r) => r.id === g.id).parent.throughEvent
            }">小满 · 分支起点</a><a href="../../replays/${g.id}/public.html">观众漫画</a></div>`
            : `<p>提名和表决符合案情 ${g.correct} / ${g.questions}　·　引用 ${g.citations} 次</p>`
        }</article>`
      ).join("")
    }</div>
 <section><h2>同席位，同一步</h2><p>每个时刻独立作答。两次回答都不改变下一个测试点。精简组保留个人记忆、约定、证物目录和最近三条可见行动。两组都能按需查阅一次。表中 Token 包括工具返回后的续答。</p>
 <div class="scroll"><table class="compare options"><thead><tr><th>原场次 / 步</th><th>完整</th><th>精简</th></tr></thead><tbody>
 ${
      f.decisions.map((d, i) =>
        `<tr><th>${({ show: "公开局", seal: "保留局", timer: "倒推局" })[d.tag]} · ${
          d.revision + 1
        }<small>${d.seat === "gu" ? "顾团长" : "小满"} / ${
          d.rank ? "精简先测" : "完整先测"
        }</small></th>${cell(d)}${cell(c.decisions[i])}</tr>`
      ).join("")
    }
 </tbody></table></div></section><p>分支只统计分叉后的新推理。提名看是否指对人，搜查密票看是否支持正确提名或反对错误提名。演员另有个人目标。报告含剧透和私人选择，请勿公开。</p>`,
  );
}
