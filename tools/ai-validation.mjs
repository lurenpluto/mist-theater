import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { levelBudget, levelTrial, plans } from "./level-trial.mjs";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../../buckyos-app-cookbook/tools/ai-usage/index.mjs";
import { experiment, metrics, studyCalls } from "../app/ai/experiment.ts";
import { firstSeat, optionalCheck, prepare, studyVariants } from "../app/ai/scene.ts";
import { digest } from "../app/engine/hash.ts";
import { evidencePayload, limits, modelInfo, reason } from "../app/ai/models.ts";
import { comparison, persist, providerCost } from "../app/ai/report.ts";
import { productions } from "../app/content/fogport/productions.ts";
import { replay } from "../app/engine/play.ts";
import { advance } from "../app/engine/rehearse.ts";
import { Archive } from "../app/engine/store.ts";
import { views } from "../app/reader/page.ts";
import { contextBudget, contextTrial, isContextStudy, lookupBudget } from "./context-trial.mjs";
import { trial } from "./player-trial.mjs";
import { exportRun } from "./rehearse.ts";

export const cases = Object.freeze({ "last-vote": 17, "empty-stage": 16 });
export const budget = (id, study) =>
  study === "levels"
    ? levelBudget(id)
    : study === "lookup"
    ? lookupBudget[id]
    : study === "context"
    ? contextBudget[id]
    : study === "player"
    ? ({ "last-vote": 44, "empty-stage": 20 })[id]
    : study === "xiaoman" && id === "last-vote"
    ? studyCalls
    : study
    ? NaN
    : cases[id] * 2 + 4;

export function baseline() {
  const db = new Archive(":memory:");
  try {
    const rows = productions.map((p) => {
      const r = advance(db, db.create(p), "finish");
      return [
        p.script.id,
        r.game.revision,
        r.log.find((x) => x.event.kind === "reveal").event.verdict.outcome,
      ];
    });
    assert.deepEqual(rows, [
      ["last-vote-print", 24, "solved"],
      ["last-vote-sealed", 24, "undecided"],
      ["last-vote-negative", 19, "solved"],
      ["empty-stage-delay", 22, "solved"],
    ]);
    return rows;
  } finally {
    db.close();
  }
}

export function saveJson(path, value) {
  writeFileSync(path + ".part", JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(path + ".part", path);
}

export function inspectSeats(run, game, focus = "xiaoman") {
  const answers = new Set();
  const picks = [];
  let confirmed = 0;
  for (const d of game.decisions) {
    const at = run.log.findIndex((r) => r.event.eventId === d.acceptedEventId);
    const item = run.log[at];
    assert.ok(item && item.event.kind === "action" && item.event.actor === d.seat, "action_mismatch");
    const turn = prepare({
      play: run.play,
      game: { ...run.game, phase: d.phase, revision: d.revision },
      log: run.log.slice(0, at),
    });
    assert.equal(turn.hash, d.inputHash, "prompt_changed");
    if (d.seat !== focus) continue;
    const key = digest(evidencePayload(turn));
    if (d.toolResultHash) {
      assert.equal(key, d.toolResultHash, "tool_result_changed");
      confirmed++;
    }
    const repeat = d.tools > 0 && answers.has(key);
    if (d.tools) answers.add(key);
    picks.push({
      phase: d.phase,
      sequence: item.event.sequence,
      eventId: item.event.eventId,
      caption: item.frame.caption,
      docs: turn.documents.map((doc) => doc.title),
      repeat,
      choices: turn.moves.filter((m) => m.action.kind === "investigate").length,
      action: item.event.action.kind,
      calls: d.calls.length,
      ms: d.decisionMs,
      tokens: metrics([d]).totalTokens,
      citations: d.citations ?? 0,
      input: d.inputHash,
    });
  }
  const reads = picks.filter((p) => p.calls > 1);
  const followups = game.decisions.filter((d) => d.seat === focus).flatMap((d) => d.calls.slice(1));
  return {
    picks,
    counts: {
      checks: reads.length,
      confirmed,
      distinct: answers.size,
      repeated: picks.filter((p) => p.repeat).length,
      investigationChoices: picks.find((p) => p.phase === "investigation")?.choices,
      followUpTokens: followups.every((c) => c.totalTokens != null)
        ? followups.reduce((sum, c) => sum + c.totalTokens, 0)
        : null,
    },
  };
}

export function verifyGame(db, game, id, dir, seen, opening) {
  const run = db.load(game.id);
  assert.equal(run.game.phase, "closed");
  if (opening) {
    assert.ok(studyVariants.includes(game.variant));
    assert.deepEqual(
      run.play.script.investigation.map((b) => b.seat),
      firstSeat(game.variant)
        ? ["xiaoman", "gu", "wei", "shenlan"]
        : ["wei", "gu", "xiaoman", "shenlan"],
    );
  }
  assert.equal(run.game.mystery.id, id);
  const actions = run.log.filter((r) => r.event.kind === "action").map((r) => r.event);
  assert.equal(actions.length, cases[id]);
  assert.equal(game.decisions.length, actions.length);
  const voters = new Set();
  for (const [i, e] of actions.entries()) {
    const d = game.decisions[i];
    const driver = game.variant !== "aicc" && e.actor === "xiaoman" ? "xllm" : "aicc";
    const key = opening && i < 4
      ? e.actor + (driver === "xllm" && optionalCheck(game.variant) ? "-optional" : "")
      : null;
    const original = key ? opening.get(key) : undefined;
    if (key) {
      assert.equal(d.phase, "opening");
      if (original) {
        assert.deepEqual([d.reusedFrom, d.inputHash, e.action, e.audience], [
          original.id,
          original.input,
          original.action,
          original.audience,
        ]);
        assert.equal(d.tools, 0);
      } else opening.set(key, { id: d.id, input: d.inputHash, action: e.action, audience: e.audience });
    }
    if (!original) assert.equal(d.reusedFrom, undefined);
    assert.deepEqual(
      [d.gameId, d.requestId, d.acceptedEventId, d.seat, d.revision, d.driver, d.source],
      [game.id, e.requestId, e.eventId, e.actor, i, driver, original ? "local" : "model"],
    );
    assert.equal(run.game.seats[e.actor].kind, driver);
    assert.ok(!d.late && !d.error && !d.rejectedTools && d.tools <= (driver === "xllm" ? 1 : 0));
    assert.equal(d.calls.length, original ? 0 : 1 + d.tools);
    for (const call of d.calls) {
      assert.ok(!call.late && !call.error);
      if (call.taskId) {
        assert.ok(!seen.has(call.taskId));
        seen.add(call.taskId);
      }
    }
    if (e.action.kind === "vote") {
      assert.deepEqual(e.audience, { kind: "private", seats: [e.actor] });
      voters.add(e.actor);
    }
  }
  assert.equal(voters.size, 4);
  for (const { view } of views(run)) {
    const expected = run.log.filter(({ event: e }) =>
      e.audience.kind === "public" || view.kind === "director" ||
      (view.kind === "seat" && e.audience.seats.includes(view.seat))
    ).map((r) => r.event.eventId);
    assert.deepEqual(replay(run, view).frames.map((f) => f.eventId), expected);
  }
  const result = analyze(JSON.parse(readFileSync(join(dir, game.variant + ".json"), "utf8")));
  const m = metrics(game.decisions);
  assert.deepEqual([
    result.duplicates,
    result.adopted,
    result.calls,
    result.tools,
    result.totalTokens,
    result.reported,
  ], [0, m.adopted, m.requests, m.tools, m.totalTokens, m.reported]);
  assert.equal(result.local, actions.length - m.adopted);
  const { counts, picks } = inspectSeats(run, game);
  const warnings = [];
  if (counts.checks > 1 && counts.distinct === 1) warnings.push("unchanged_tool_result");
  const cost = providerCost(game.billing, m);
  if (cost === null) warnings.push("provider_cost_unknown");
  if (game.variant !== "aicc" && !optionalCheck(game.variant) && !result.tools) {
    warnings.push("no_tool_observed");
  }
  if (opening) assert.equal(counts.checks, counts.confirmed);
  if (result.reported < result.calls) warnings.push("partial_usage");
  if (result.models.some((r) => !r.model)) warnings.push("missing_model");
  if (game.billing?.credit == null) warnings.push("credit_unconfirmed");
  const verified = {
    id: game.id,
    variant: game.variant,
    outcome: game.outcome,
    correctVotes: game.correctVotes,
    privateGoals: game.resolvedWishes,
    evidenceAudit: counts,
    ...(opening
      ? {
        afterOpening: metrics(game.decisions.filter((d) => d.phase !== "opening")),
        xiaomanAfterOpening: metrics(
          game.decisions.filter((d) => d.phase !== "opening" && d.seat === "xiaoman"),
        ),
        xiaomanActions: picks.map((p) => p.action),
        xiaomanVote: game.xiaomanVote,
        publicEvidence: game.evidence,
      }
      : {}),
    xiaomanCorrect: game.xiaomanCorrect,
    xiaoman: metrics(game.decisions.filter((d) => d.seat === "xiaoman")),
    usage: result,
    credit: game.billing?.credit ?? null,
    providerCost: cost,
    warnings,
  };
  return { verified, picks };
}

export async function pair(
  { id, study, session, signal, guard, route, base, archive, progress, source },
) {
  const cap = budget(id, study);
  const opening = study ? new Map() : undefined;
  if (!Number.isSafeInteger(cap)) throw Error("unknown_case");
  const keys = new Set();
  const seen = new Set();
  const dir = join(base, "ai");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new Archive(study === "lookup" ? ":memory:" : archive);
  let data;
  const row = { caseId: id, study, cap, requests: 0, verified: [], passed: false };
  let rowModel, preference;
  const scoped = {
    host: session.host,
    async route(option) {
      guard();
      if (study === "levels") {
        if (!plans.some((p) => isDeepStrictEqual(option, p.route))) throw Error("scope_violation");
        preference = structuredClone(option);
      }
      const selected = await route(option);
      guard();
      rowModel = selected.exact;
      return selected;
    },
    chat(query, stop) {
      guard();
      stop.throwIfAborted();
      const {
        messages: _messages,
        tools,
        response_format: _format,
        execution_mode,
        idempotency_key,
        max_output_tokens,
        ...selection
      } = query;
      if (
        keys.size >= cap || keys.has(idempotency_key) ||
        max_output_tokens !== limits.output ||
        execution_mode !== "immediate" ||
        (study === "levels"
          ? !preference || !isDeepStrictEqual(selection, preference) ||
            (tools?.length && !preference.requirements.tool_call)
          : query.web_search !== false || query.exact_model !== rowModel)
      ) throw Error("scope_violation");
      keys.add(idempotency_key);
      row.requests = keys.size;
      progress(row);
      return session.chat(query, stop);
    },
    bill: session.bill && ((ids) => {
      guard();
      assert.ok(ids.length && ids.every((k) => keys.has(k)));
      return session.bill(ids);
    }),
  };
  try {
    if (study === "levels") {
      return await levelTrial({
        db,
        id,
        base,
        session: scoped,
        row,
        guard,
        signal,
        progress,
        save: saveJson,
      });
    }
    if (isContextStudy(study)) {
      return await contextTrial({
        db,
        id,
        source,
        base,
        session: scoped,
        row,
        guard,
        signal,
        progress,
        save: saveJson,
      });
    }
    if (study === "player") {
      return await trial({
        db,
        id,
        base,
        session: scoped,
        row,
        guard,
        signal,
        progress,
        save: saveJson,
      });
    }
    await experiment(
      db,
      scoped,
      signal,
      (r) => {
        data = r;
        row.id = r.id;
        row.report = join(dir, r.id, "index.html");
        persist(dir, r);
        const m = metrics(r.games.flatMap((g) => g.decisions));
        row.adopted = m.adopted;
        row.tools = m.tools;
        row.knownTokens = m.knownTokens;
        row.reported = m.reported;
        progress(row);
      },
      (run, game) => {
        guard();
        row.verified.push(verifyGame(db, game, id, join(dir, data.id), seen, opening).verified);
        exportRun(db, run, join(base, "replays"));
      },
      id,
      study,
    );
    const [a, b] = data.games;
    assert.deepEqual(data.games.map((g) => g.variant), study ? studyVariants : ["aicc", "mixed"]);
    if (study) {
      assert.equal(opening.size, 5);
      assert.equal(row.adopted, 57);
    }
    assert.deepEqual(
      a.decisions.slice(0, 4).map((t) => t.inputHash),
      b.decisions.slice(0, 4).map((t) => t.inputHash),
    );
    assert.equal(row.verified.reduce((s, g) => s + g.usage.calls, 0), keys.size);
    row.actualModels = Array.from(
      new Set(
        data.games.flatMap((g) => g.decisions.flatMap((d) => d.calls.map((c) => c.model ?? null))),
      ),
    );
    row.expectedModel = modelInfo(rowModel).model;
    if (!study) {
      row.matchedInputs = a.decisions.filter((d, i) =>
        d.seat === "xiaoman" && b.decisions[i].inputHash === d.inputHash
      ).length;
    }
    row.passed = true;
    return row;
  } catch (e) {
    row.error = signal.aborted ? "cancelled" : reason(e);
    if (data) data.error = row.error;
    throw e;
  } finally {
    db.close();
    if (data) {
      persist(dir, data);
      writeFileSync(row.report, comparison(data, "../../replays/"), { mode: 0o600 });
    }
    progress(row);
  }
}
