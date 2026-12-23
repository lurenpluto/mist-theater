import assert from "node:assert/strict";
import { preference } from "../app/ai/actors.ts";
import { gateway, loadSdk } from "../app/ai/gateway.ts";
import { simulate } from "./simulate.ts";
import { experiment, metrics } from "../app/ai/experiment.ts";
import { Archive } from "../app/engine/store.ts";

Deno.test("《空台报幕》跳过提名，xLLM 直接作答不虚报工具", async () => {
  const { host, version } = await loadSdk();
  const db = new Archive(":memory:");
  let i = 0;
  try {
    const data = await experiment(
      db,
      {
        host,
        route: () =>
          Promise.resolve({
            exact: "demo@fixture",
            sdk: version,
            account: "test",
            inventory: "v2",
            routeMs: 0,
          }),
        chat: () => {
          const text = JSON.stringify({
            move: "M1",
            expression: "常态",
            line: i++ % 16 < 12 ? "请核对值机记录。" : "",
            cite: "无",
          });
          return Promise.resolve({
            status: "succeeded",
            task_id: "mock" + i,
            message: { role: "assistant", content: [{ type: "text", text }] },
            finish_reason: "stop",
          });
        },
      },
      new AbortController().signal,
      () => {},
      undefined,
      "empty-stage",
    );
    assert.equal(data.title, "空台报幕");
    assert.equal(i, 32);
    for (const g of data.games) {
      const m = metrics(g.decisions);
      assert.equal(m.adopted, 16);
      assert.equal(m.tools, 0);
      assert.equal(m.requests, 16);
      assert.equal(g.decisions.some((d) => d.action === "nominate"), false);
    }
  } finally {
    db.close();
  }
});

Deno.test("本机 xLLM 的四个工具轮次都经过 SDK，合成回执无网络", () => simulate());

Deno.test("真实 SDK 离线封装临时用户与应用服务的登录、精确路由、用量核对和注销", async () => {
  const lib = await loadSdk();
  const instance = "mist-theater.lurenpluto.bns.did@test";
  let identity = "user";
  let restricted = false;
  const sdk = {
    ...lib.sdk,
    parseSessionTokenClaims: (value: string) =>
      value === "session"
        ? {
          exp: Math.floor(Date.now() / 1000) + 1000,
          iss: "verify-hub",
          sub: "test",
          principal_kind: identity,
          token_use: "session",
          restricted,
          ...(identity === "user" ? { target_kind: "system", appid: "control-panel" } : {
            target_kind: "app",
            appid: instance.split("@")[0],
            app_instance_id: instance,
            app_owner_user_id: "test",
          }),
        }
        : null,
  };
  const api = gateway({ ...lib, sdk });
  const methods: string[] = [];
  const real = globalThis.fetch;
  const calls = new Set<string>();
  let refresh = "refresh";
  globalThis.fetch = (input, opts) => {
    assert.match(String(input), /^http:\/\/127\.0\.0\.1:3180\/kapi\/(verify-hub|aicc)$/);
    assert.equal(opts?.redirect, "error");
    const { method, params, sys } = JSON.parse(String(opts?.body));
    methods.push(method);
    let result: unknown;
    switch (method) {
      case "login_by_password":
        assert.equal(sys[0], params.login_nonce);
        assert.notEqual(params.password, "synthetic-password");
        assert.equal(params.target.service_id, "control-panel");
        result = { session_token: "session", refresh_token: "refresh", user_info: { user_id: "test" } };
        break;
      case "login_by_jwt":
        assert.equal(params.target.app_instance_id, instance);
        result = { session_token: "session", refresh_token: "refresh" };
        break;
      case "refresh_token":
        assert.equal(params.refresh_token, refresh);
        refresh += "2";
        result = { session_token: "session", refresh_token: refresh };
        break;
      case "verify_token":
        assert.equal(params.session_token, "session");
        result = true;
        break;
      case "route.resolve":
        assert.equal(params.logical_model, "llm.chat");
        assert.ok(
          params.requirements.tool_call && params.requirements.json_schema && params.disable.web_search,
        );
        result = { selected_exact_model: "offline@fixture", inventory_revision: "v1" };
        break;
      case "helper.llm_chat":
        assert.equal(params.logical_model, "llm.chat");
        assert.equal(params.policy.profile, "quality");
        assert.equal(params.requirements.tool_call, true);
        assert.equal(params.disable.web_search, true);
        assert.ok(!("exact_model" in params || "web_search" in params));
        result = { status: "succeeded", route_trace: { final_model: "changed@fixture" } };
        break;
      case "chat.completions.create":
        assert.equal(params.exact_model, "offline@fixture");
        calls.add(params.idempotency_key);
        result = {
          status: "succeeded",
          task_id: "demo",
          message: { role: "assistant", content: [{ type: "text", text: "{}" }] },
        };
        break;
      case "usage.query":
        assert.ok(params.filters.idempotency_keys.length);
        result = {
          events: [...calls].map((idempotency_key) => ({ idempotency_key, credit_status: "charged" })),
          total: { credit_complete: true, credit_total: "0.1", finance_complete: false },
        };
        break;
      case "logout":
        assert.equal(params.refresh_token, refresh);
        refresh = "refresh";
        result = true;
        break;
      default:
        throw Error("unexpected_rpc");
    }
    return Promise.resolve(Response.json({ sys: [sys[0]], result }));
  };
  try {
    const c = await api.login("test", "synthetic-password");
    assert.equal((await c.session.route()).exact, "offline@fixture");
    await c.session.chat({
      exact_model: "offline@fixture",
      idempotency_key: "turn",
      execution_mode: "immediate",
      web_search: false,
      max_output_tokens: 512,
      messages: [{ role: "user", content: [{ type: "text", text: "test" }] }],
      response_format: { type: "text" },
    }, new AbortController().signal);
    const bill = await c.session.bill!(["turn"]);
    assert.equal(bill.credit, "0.1");
    assert.deepEqual(bill.creditStatuses, { charged: 1 });
    assert.equal(bill.financeComplete, false);
    assert.equal((await c.session.bill!(["turn", "absent"])).credit, undefined);
    await c.refresh();
    await c.refresh();
    assert.equal(await c.close(), true);
    assert.equal(await c.close(), null);
    await assert.rejects(c.session.route(), /session_closed/);
    const revoked = await api.login("test", "synthetic-password");
    restricted = true;
    await assert.rejects(revoked.refresh(), /session_rejected/);
    await assert.rejects(revoked.session.route(), /session_closed/);
    assert.equal(await revoked.close(), true);
    restricted = false;
    await (await api.userSession("test", "session")).close();
    await assert.rejects(api.userSession("other", "session"), /session_rejected/);
    await assert.rejects(api.owner("session", "test", instance), /session_rejected/);
    restricted = true;
    await assert.rejects(api.userSession("test", "session"), /session_rejected/);
    restricted = false;
    identity = "app";
    const app = await api.service("test", instance, "service-stub");
    assert.equal((await app.session.route()).account, "app");
    const preferred = preference("high", true);
    await app.session.route(preferred);
    const reply = await app.session.chat({
      ...preferred,
      idempotency_key: "logical",
      execution_mode: "immediate",
      max_output_tokens: 512,
      messages: [{ role: "user", content: [{ type: "text", text: "test" }] }],
      response_format: { type: "text" },
    }, new AbortController().signal);
    assert.equal(reply.route_trace?.final_model, "changed@fixture");
    await app.close();
    assert.equal(methods.filter((x) => x === "logout").length, 3);
    assert.equal(methods.filter((x) => x === "refresh_token").length, 3);
  } finally {
    globalThis.fetch = real;
  }
});
