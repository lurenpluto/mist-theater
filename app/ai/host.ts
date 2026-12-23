import { evidenceReader, type Host, type Invoke } from "./models.ts";
import { guide, schema } from "./scene.ts";

interface HostedRuntime {
  createSiteRuntime(config: Record<string, unknown>): unknown;
  MemoryRunStore: new () => unknown;
  AiccLlmClient: new (client: { chatCompletionsCreate: Invoke; helperLlmChat: Invoke }) => unknown;
  XllmTask: {
    prepareHosted(config: unknown, scene: string, guide: string, deps: unknown): Promise<unknown>;
  };
  XllmRun: {
    start(task: unknown, deps: unknown, options: { input: string }): Promise<{
      execute(): Promise<{ status: string; record: { result?: { raw?: string } } }>;
      interrupter(): { interrupt(reason: string): unknown };
    }>;
  };
}

export function hosted(sdk: HostedRuntime): Host {
  return async (turn, model, invoke, trace, signal) => {
    const scene = "mist.theater.seat";
    const tools = { read_evidence: evidenceReader(turn, trace, signal) };
    const runtime = sdk.createSiteRuntime({
      scene,
      origin: "https://mist-theater.invalid",
      hostname: "mist-theater.invalid",
      tools,
    });
    const llm = new sdk.AiccLlmClient({ chatCompletionsCreate: invoke, helperLlmChat: invoke });
    const deps = { llm, runtime, store: new sdk.MemoryRunStore(), hostPromptSections: "NONE" };
    const task = await sdk.XllmTask.prepareHosted(
      {
        provider: { type: "buckyos" },
        model,
        loop_model: "function_call",
        max_tool_iterations: turn.checks ?? 1,
        max_tokens: 512,
        json: true,
        json_schema: schema(turn),
        timeout: 90,
        llm_timeout: 90,
        context_window: 32000,
        max_consecutive_errors: 1,
        tools: { enabled: true, tools: [{ name: "read_evidence" }] },
      },
      scene,
      guide +
        (turn.checks === 2
          ? " 资料足够时直接作答。若需查证，最多两次调用 read_evidence，每次只选一项，不能重复查询。"
          : turn.lookup
          ? " 需要核对历史证词、证物流转、约定或推算时间时，可调用 read_evidence 一次。已有足够信息可直接作答。"
          : turn.optionalCheck
          ? " 你可自行决定是否调用 read_evidence，最多一次。已有信息足够时直接作答，需要核对原件或本席见过的流转记录时再查证。"
          : " 第一步先调用 read_evidence 核对原件一次，第二步依据结果完成决策。"),
      deps,
    );
    signal.throwIfAborted();
    const run = await sdk.XllmRun.start(task, deps, { input: turn.prompt });
    signal.throwIfAborted();
    const stop = () => run.interrupter().interrupt("决策已停止");
    signal.addEventListener("abort", stop, { once: true });
    try {
      const result = await run.execute();
      if (result.status !== "completed" || !result.record.result?.raw) throw Error("xllm_incomplete");
      return result.record.result.raw;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };
}
