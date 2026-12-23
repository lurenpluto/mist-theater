import { readFile } from "node:fs/promises";
import { hosted } from "./host.ts";
import type { Session } from "./experiment.ts";
import { limits, type Query, type Reply } from "./models.ts";
import { digest } from "../engine/hash.ts";

export type Pair = { session_token: string; refresh_token?: string };
type Target = { kind: "app"; app_instance_id: string } | { kind: "system"; service_id: string };
interface Rpc {
  call(method: string, params: unknown): Promise<unknown>;
}
interface Hub {
  loginByPassword(p: unknown): Promise<Pair>;
  loginByJwt(p: { jwt: string; target: Target }): Promise<Pair>;
  refreshToken(p: { refresh_token: string }): Promise<Pair>;
  verifyToken(p: { session_token: string; expected_target: Target }): Promise<boolean>;
}
interface Client {
  routeResolve(p: unknown): Promise<{ selected_exact_model: string; inventory_revision: string }>;
  chatCompletionsCreate(p: Query): Promise<Reply>;
  helperLlmChat(p: Query): Promise<Reply>;
  queryUsage(
    p: unknown,
  ): Promise<
    {
      total?: {
        credit_complete: boolean;
        credit_total: string;
        finance_complete: boolean;
        finance_totals: { amount: number; currency: string }[];
      };
      events?: { idempotency_key: string; credit_status?: string }[];
    }
  >;
}
interface Sdk {
  buckyos: {
    kRPCClient: new (
      url: string,
      token: string | null,
      seq: number | null,
      options: { fetcher: typeof fetch },
    ) => Rpc;
    hashPassword: (name: string, value: string, nonce: number) => string;
  };
  AiccClient: new (rpc: Rpc) => Client;
  VerifyHubClient: new (rpc: Rpc) => Hub;
  parseSessionTokenClaims: (
    token: string,
  ) => {
    exp: number;
    sub: string;
    principal_kind: string;
    appid: string;
    app_instance_id?: string;
    iss: string;
    token_use: string;
    restricted?: boolean;
    external?: boolean;
    sudo?: boolean;
    resource_share?: unknown;
    target_kind: string;
    app_owner_user_id?: string;
  } | null;
}
export const systemSdk = new URL("file:///opt/buckyos/libexec/buckyos-tool/dist/");
export async function loadSdk(path = systemSdk) {
  const [sdk, host, version] = await Promise.all([
    import(new URL("node.mjs", path).href) as Promise<Sdk>,
    import(new URL("xllm.mjs", path).href) as Promise<Parameters<typeof hosted>[0]>,
    readFile(new URL(path === systemSdk ? "../package.json" : "version.json", path), "utf8"),
  ]);
  return { sdk, host: hosted(host), version: String(JSON.parse(version).version) };
}

export function gateway(lib: Awaited<ReturnType<typeof loadSdk>>, gatewayHost = "127.0.0.1") {
  const { sdk } = lib;
  if (!/^[a-z0-9.-]+$/i.test(gatewayHost)) throw Error("invalid_gateway");
  const origin = "http://" + gatewayHost + ":3180";
  const rpc = (
    service: string,
    token: string | null,
    signal = AbortSignal.timeout(20000),
    seq: number | null = null,
  ) =>
    new sdk.buckyos.kRPCClient(origin + "/kapi/" + service, token, seq, {
      fetcher: (url, init) => {
        if (new URL(url instanceof Request ? url.url : String(url)).origin !== origin) {
          throw Error("invalid_origin");
        }
        return fetch(url, { ...init, signal, redirect: "error" });
      },
    });
  const hub = (nonce?: number) => new sdk.VerifyHubClient(rpc("verify-hub", null, undefined, nonce));
  const panel: Target = { kind: "system", service_id: "control-panel" };
  async function verify(token: string, owner: string, target: Target, kind: "user" | "app") {
    const c = sdk.parseSessionTokenClaims(token);
    if (
      !c || c.iss !== "verify-hub" || c.token_use !== "session" || c.sub !== owner || c.restricted ||
      c.external || c.sudo || c.resource_share ||
      c.target_kind !== target.kind ||
      c.principal_kind !== kind || !Number.isSafeInteger(c.exp) || c.exp * 1000 <= Date.now() ||
      (target.kind === "app"
        ? c.app_instance_id !== target.app_instance_id || c.app_owner_user_id !== owner ||
          c.appid !== target.app_instance_id.split("@")[0]
        : c.appid !== target.service_id) ||
      !await hub().verifyToken({ session_token: token, expected_target: target })
    ) throw Error("session_rejected");
    return c.exp * 1000;
  }
  async function connect(
    pair: Pair,
    owner: string,
    target: Target,
    account: "user" | "app",
    managed: boolean,
  ) {
    let closed = false;
    let valid = true;
    const close = async () => {
      if (closed) return null;
      closed = true;
      const latest = pair.refresh_token;
      pair = { session_token: "" };
      if (!managed || !latest) return null;
      if (
        await rpc("verify-hub", null).call("logout", { refresh_token: latest }) !== true
      ) throw Error("logout_unconfirmed");
      return true;
    };
    let expires: number;
    try {
      expires = await verify(pair.session_token, owner, target, account);
    } catch (e) {
      await close();
      throw e;
    }
    const refresh = async (signal?: AbortSignal) => {
      signal?.throwIfAborted();
      if (closed || !valid || !managed || !pair.refresh_token) throw Error("session_expired");
      valid = false;
      const next = await hub().refreshToken({ refresh_token: pair.refresh_token });
      if (!next.refresh_token) throw Error("rotation_failed");
      pair = next;
      expires = await verify(pair.session_token, owner, target, account);
      if (expires < Date.now() + 60000) throw Error("session_expired");
      valid = true;
      signal?.throwIfAborted();
    };
    const client = async (signal?: AbortSignal) => {
      if (closed || !valid) throw Error("session_closed");
      if (Date.now() + 30000 >= expires) await refresh(signal);
      return new sdk.AiccClient(rpc("aicc", pair.session_token, signal));
    };
    const session: Session = {
      host: lib.host,
      async route(preference) {
        const start = performance.now();
        const r = await (await client()).routeResolve({
          api_type: "llm",
          ...(preference ?? {
            logical_model: "llm.chat",
            requirements: { tool_call: true, json_schema: true },
            disable: { web_search: true },
          }),
          estimated_output_tokens: limits.output,
        });
        return {
          exact: r.selected_exact_model,
          inventory: digest(r.inventory_revision).slice(0, 16),
          sdk: lib.version,
          account,
          routeMs: Math.round(performance.now() - start),
        };
      },
      async chat(q, signal) {
        const api = await client(signal);
        signal.throwIfAborted();
        return q.logical_model ? await api.helperLlmChat(q) : await api.chatCompletionsCreate(q);
      },
      async bill(keys) {
        const result = await (await client()).queryUsage({
          time_range: { kind: "last1d" },
          filters: { idempotency_keys: keys },
          output_mode: "summary_and_events",
          limit: 100,
        });
        const events = result.events ?? [];
        const actual = new Set(events.map((e) => e.idempotency_key));
        if (
          actual.size !== keys.length || events.length !== keys.length ||
          !keys.every((k) => actual.has(k))
        ) return { events: events.filter((e) => keys.includes(e.idempotency_key)).length };
        const creditStatuses: Record<string, number> = {};
        for (const e of events) {
          const status = e.credit_status &&
              ["charged", "free", "unpriced", "unknown_usage"].includes(e.credit_status)
            ? e.credit_status
            : "missing";
          creditStatuses[status] = (creditStatuses[status] ?? 0) + 1;
        }
        return {
          events: events.length,
          creditStatuses,
          financeComplete: result.total?.finance_complete,
          credit: result.total?.credit_complete ? result.total.credit_total : undefined,
          finance: result.total?.finance_complete ? result.total.finance_totals : undefined,
        };
      },
    };
    return { session, refresh, close };
  }
  return {
    async login(owner: string, password: string) {
      const nonce = Date.now();
      const pair = await hub(nonce).loginByPassword({
        username: owner,
        password: sdk.buckyos.hashPassword(owner, password, nonce),
        target: panel,
        login_nonce: nonce,
      });
      if (!pair.refresh_token) throw Error("missing_refresh_token");
      return connect(pair, owner, panel, "user", true);
    },
    userSession(owner: string, token: string) {
      return connect({ session_token: token }, owner, panel, "user", false);
    },
    async service(owner: string, instance: string, token: string) {
      const target: Target = { kind: "app", app_instance_id: instance };
      const existing = sdk.parseSessionTokenClaims(token)?.iss === "verify-hub";
      const pair = existing ? { session_token: token } : await hub().loginByJwt({ jwt: token, target });
      return connect(pair, owner, target, "app", !existing);
    },
    async owner(token: string, user: string, instance: string) {
      return await verify(token, user, { kind: "app", app_instance_id: instance }, "user");
    },
  };
}
