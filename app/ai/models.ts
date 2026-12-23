import type { Preference } from "./actors.ts";
import { digest } from "../engine/hash.ts";
import { guide, schema, type Turn } from "./scene.ts";

export const limits = { calls: 38, perDecisionMs: 90000, batchMs: 1200000, output: 512 };
export interface Money {
  amount: number;
  currency: string;
}
export interface Reply {
  status: string;
  task_id?: string;
  route_trace?: {
    final_model?: string;
    usecase_layer?: string;
    route_group_ignored?: boolean;
    fallback?: { kind?: string };
  };
  message?: {
    role: string;
    content: {
      type: string;
      text?: string;
      name?: string;
      args?: Record<string, unknown>;
      call_id?: string;
    }[];
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    reasoning_tokens?: number;
    cost?: Money;
  };
  cost?: Money;
  error?: { code?: string };
}
export type Query = { messages: unknown[]; tools?: unknown[] };
export type Chat = (
  input:
    & Query
    & {
      idempotency_key: string;
      max_output_tokens: number;
      response_format: unknown;
      execution_mode: "immediate";
    }
    & (
      | { exact_model: string; web_search: false; logical_model?: never }
      | (Preference & { exact_model?: never; web_search?: never })
    ),
  signal: AbortSignal,
) => Promise<Reply>;

export type Invoke = (input: Query) => Promise<Reply>;
export type Host = (
  turn: Turn,
  model: string,
  invoke: Invoke,
  stats: Trace,
  signal: AbortSignal,
) => Promise<string>;
export type Trace = {
  tools: number;
  rejectedTools: number;
  toolResultHash?: string;
  toolQuery?: string;
  queries?: string[];
};
export interface Call {
  model?: string;
  providerTag?: string;
  layer?: string;
  fallback?: string;
  callMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  cost?: Money;
  taskId?: string;
  error?: string;
  late?: boolean;
}

export function modelInfo(exact?: string) {
  if (typeof exact !== "string" || exact.length > 512) return {};
  const [model, provider, extra] = exact.split("@");
  if (!model || extra !== undefined || !(/^[a-zA-Z0-9_.:+/-]{1,160}$/).test(model)) return {};
  return { model, providerTag: provider ? digest(provider).slice(0, 10) : undefined };
}
const count = (v?: number) => v !== undefined && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
const elapsed = (start: number) => Math.round(performance.now() - start);
export function reason(error: unknown) {
  const e = error as { code?: string; data?: { code?: string }; message?: string };
  const code = e?.data?.code ?? e?.code ?? e?.message;
  return typeof code === "string" && /^[a-zA-Z_]{2,48}$/.test(code) ? code : "inference_failed";
}
function windowOf(at: string) {
  const part = at.slice(0, 4);
  return part + "0-" + part + "9";
}
export function evidenceSpec(turn: Turn) {
  if (turn.targeted) {
    const view = turn.lookup!;
    const keys = new Set([
      ...turn.documents.map((d) => d.key),
      ...view.证词.map((c) => c[0]),
      ...view.证词.map((c) => c[2]),
      ...view.约定.flatMap((d) => d.slice(0, 2)),
      ...view.时间线.map((t) => windowOf(t[0])),
    ]);
    return {
      description:
        "仅查本席可见内容，限选一项。E号查物证原件及流转，T号查证词，人名查该人发言和约定，时段查对应时间线。区分说法和记录。",
      args_schema: {
        type: "object",
        properties: { query: { type: "string", enum: [...keys] } },
        required: ["query"],
        additionalProperties: false,
      },
    };
  }
  return {
    description: turn.lookup
      ? "核对本席见过的物证流转、历史证词原话、保密约定与按记录倒推的时间线。区分人物说法和记录。无参数，限一次。"
      : "逐条核对本席可见的全部证物原件，返回原文、是否公开与本席看到的流转记录。无参数，限一次，不提供答案。",
    args_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  };
}
export function evidencePayload(turn: Turn, query?: string) {
  const documents = turn.documents.map(({ key, title, record, public: published, history }) => ({
    key,
    title,
    record,
    published,
    history,
  }));
  if (turn.targeted) {
    const view = turn.lookup!;
    if (
      typeof query !== "string" ||
      !evidenceSpec(turn).args_schema.properties.query?.enum.includes(query)
    ) throw Error("invalid_tool");
    if (query.startsWith("E")) {
      return JSON.stringify({ 证物: documents.filter((d) => d.key === query) });
    }
    if (query.startsWith("T")) return JSON.stringify({ 证词: view.证词.filter((c) => c[0] === query) });
    if (query.includes(":")) {
      return JSON.stringify({ 时间线: view.时间线.filter((t) => windowOf(t[0]) === query) });
    }
    return JSON.stringify({
      证词: view.证词.filter((c) => c[2] === query),
      约定: view.约定.filter((d) => d[0] === query || d[1] === query),
    });
  }
  if (query !== undefined) throw Error("invalid_tool");
  return JSON.stringify(turn.lookup ? { 证物: documents, ...turn.lookup } : documents);
}
export function evidenceReader(turn: Turn, trace: Trace, signal: AbortSignal) {
  return {
    spec: evidenceSpec(turn),
    call(args: Record<string, unknown>) {
      signal.throwIfAborted();
      if (
        !args || typeof args !== "object" || Array.isArray(args) ||
        Object.keys(args).length !== (turn.targeted ? 1 : 0) ||
        trace.tools >= (turn.checks ?? 1) || trace.rejectedTools
      ) {
        trace.rejectedTools++;
        throw Error("invalid_tool");
      }
      let output: string;
      try {
        const query = turn.targeted && Object.hasOwn(args, "query") ? args.query : undefined;
        output = evidencePayload(turn, typeof query === "string" ? query : undefined);
        if (typeof query === "string") {
          if (trace.queries?.includes(query)) throw Error("invalid_tool");
          (trace.queries ??= []).push(query);
          trace.toolQuery = query;
        }
      } catch (error) {
        trace.rejectedTools++;
        throw error;
      }
      trace.tools++;
      trace.toolResultHash = digest((trace.toolResultHash ?? "") + output);
      return output;
    },
  };
}
export async function infer(
  turn: Turn,
  model: string | Preference,
  key: string,
  chat: Chat,
  host: Host,
  trace: Trace & { calls: Call[] },
  signal: AbortSignal,
  reserve: () => Promise<void>,
) {
  if (turn.driver === "human") throw Error("human_turn");
  const checks = turn.driver === "xllm" ? turn.checks ?? 1 : 0;
  const response_format = {
    type: "json_schema",
    json_schema: { name: "theater_move", strict: true, schema: schema(turn) },
  };
  const invoke: Invoke = async (q) => {
    signal.throwIfAborted();
    const i = trace.calls.length;
    if (i > checks || trace.tools !== i || trace.rejectedTools) {
      throw Error("loop_limit");
    }
    if (JSON.stringify(q.messages).length > 18000) throw Error("context_limit");
    const idempotency_key = digest("mist-theater/" + key + "/" + i);
    const call: Call = {};
    trace.calls.push(call);
    try {
      await reserve();
      signal.throwIfAborted();
    } catch (e) {
      trace.calls.pop();
      throw e;
    }
    const start = performance.now();
    try {
      const reply = await chat({
        messages: q.messages,
        ...(i < checks && q.tools?.length ? { tools: q.tools } : {}),
        ...(typeof model === "string" ? { exact_model: model, web_search: false as const } : model),
        execution_mode: "immediate",
        max_output_tokens: limits.output,
        idempotency_key,
        response_format,
      }, signal);
      const u = reply.usage;
      call.inputTokens = count(u?.input_tokens);
      call.outputTokens = count(u?.output_tokens);
      call.totalTokens = count(u?.total_tokens);
      call.reasoningTokens = count(u?.reasoning_tokens);
      const price = reply.cost ?? u?.cost;
      if (price && Number.isFinite(price.amount) && /^[A-Z]{3,10}$/.test(price.currency)) {
        call.cost = { amount: price.amount, currency: price.currency };
      }
      if (reply.task_id) call.taskId = digest(reply.task_id).slice(0, 16);
      const actual = reply.route_trace?.final_model;
      Object.assign(call, modelInfo(actual));
      const layer = reply.route_trace?.usecase_layer;
      if (
        layer && ["default", "zone", "user_group", "user", "app_group", "route_group"].includes(layer)
      ) call.layer = layer;
      const fallback = reply.route_trace?.fallback?.kind;
      if (fallback === "coverage" || fallback === "unavailable") call.fallback = fallback;
      if (signal.aborted) {
        call.late = true;
        throw Error("late_result");
      }
      if (reply.status !== "succeeded") throw Error(reason(reply.error));
      if (typeof model === "string" && actual && actual !== model) throw Error("model_changed");
      const uses = reply.message?.content.filter((c) => c.type === "tool_use") ?? [];
      if (
        uses.length &&
        (i >= checks || uses.length !== 1 || uses[0].name !== "read_evidence")
      ) {
        trace.rejectedTools++;
        throw Error("invalid_tool");
      }
      return reply;
    } catch (e) {
      call.error = signal.aborted
        ? signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled"
        : reason(e);
      throw Error(call.error);
    } finally {
      call.callMs = elapsed(start);
    }
  };
  let raw: string | undefined;
  if (turn.driver === "xllm") {
    raw = await host(
      turn,
      typeof model === "string" ? model : model.logical_model,
      invoke,
      trace,
      signal,
    );
  } else {
    const reply = await invoke({
      messages: [{ role: "user", content: [{ type: "text", text: guide + "\n" + turn.prompt }] }],
    });
    raw = reply.message?.content.filter((c) => c.type === "text").map((c) => c.text).join("");
  }
  signal.throwIfAborted();
  if (!raw || trace.rejectedTools || !trace.calls.length || trace.calls.some((c) => c.error)) {
    throw Error("invalid_response");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw Error("invalid_json");
  }
}
