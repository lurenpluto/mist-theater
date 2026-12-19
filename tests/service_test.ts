import assert from "node:assert/strict";
import { theater } from "../app/ai/service.ts";
import { Archive } from "../app/engine/store.ts";
import { production } from "../app/ai/scene.ts";
import { productions } from "../app/content/fogport/productions.ts";

Deno.test("安装者方可查看排演，跨站或重复启动都不消费，停止后注销本批身份", async () => {
  Deno.mkdirSync(".local", { recursive: true });
  const root = Deno.makeTempDirSync({ dir: ".local" });
  const db = new Archive(":memory:");
  let opens = 0;
  const closed = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  try {
    const handler = theater(db, root, {
      verify: (t) =>
        t === "owner" ? Promise.resolve(Date.now() + 60000) : Promise.reject(Error("denied")),
      connect: () => {
        opens++;
        return Promise.resolve({
          session: {
            route: () =>
              Promise.resolve({
                account: "test",
                exact: "offline@fixture",
                sdk: "fixture",
                inventory: "v",
                routeMs: 0,
              }),
            host: () => {
              throw Error("unused");
            },
            chat: (_q, signal) => {
              started.resolve();
              return new Promise((_resolve, reject) =>
                signal.addEventListener("abort", () => reject(Error("cancelled")), { once: true })
              );
            },
          },
          close: () => {
            closed.resolve();
            return Promise.resolve();
          },
        });
      },
    });
    const request = (path: string, token: string, nonce?: string, site = "same-origin") =>
      handler(
        new Request("http://example.invalid/ai" + path, {
          method: nonce === undefined ? "GET" : "POST",
          headers: {
            authorization: token ? "Bearer " + token : "",
            "x-mist-ticket": nonce ?? "",
            "sec-fetch-site": site,
          },
        }),
      );
    const ticket = async () => {
      const response = await request("", "owner");
      assert.equal(response.status, 200);
      return (await response.text()).match(/"x-mist-ticket":"([a-z0-9-]+)"/)![1];
    };
    const nonce = await ticket();
    const r = db.create(production(productions[0], "mixed"));
    const path = "/read/" + r.game.id + "/director.html";
    for (const p of ["", path, "/" + crypto.randomUUID()]) {
      assert.equal((await request(p, "")).status, 401);
      assert.equal((await request(p, "guest")).status, 403);
    }
    assert.equal((await request(path, "owner")).status, 200);
    assert.equal((await request("/start", "owner", nonce, "cross-site")).status, 403);
    assert.equal((await request("/start", "owner")).status, 404);
    assert.equal((await request("/start", "guest", nonce)).status, 403);
    assert.equal(opens, 0);
    assert.equal((await request("/start", "owner", nonce)).status, 202);
    await started.promise;
    assert.equal((await request("/start", "owner", nonce)).status, 403);
    const next = await ticket();
    assert.equal((await request("/start", "owner", next)).status, 409);
    assert.equal(opens, 1);
    assert.equal((await request("/stop", "owner", next)).status, 202);
    await closed.promise;
    assert.equal(db.list()[0].revision, 0);
    const batch = Array.from(Deno.readDirSync(root))[0];
    const report = await request("/" + batch.name, "owner");
    assert.match(await report.text(), /cancelled/);
  } finally {
    db.close();
    Deno.removeSync(root, { recursive: true });
  }
});
