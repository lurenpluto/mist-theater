import { Archive } from "../app/engine/store.ts";
import { stage } from "../app/play/server.ts";
import { gateway, loadSdk } from "../app/ai/gateway.ts";
import { reason } from "../app/ai/models.ts";
import { secret } from "./compare.ts";

async function main() {
  const [flag, owner, ...rest] = Deno.args;
  if (flag !== "--live" || !/^[a-zA-Z0-9_-]{1,64}$/.test(owner ?? "") || rest.length) {
    console.error("用法　deno task play --live 用户名");
    Deno.exitCode = 1;
    return;
  }
  console.log(
    "真人试玩 · 最多 30 分钟、64 次模型请求。会把当前席位可见的案情和台词送到 Zone 配置的模型，可能消耗 Credit。",
  );
  const sdk = await loadSdk();
  const account = await gateway(sdk).login(owner, await secret());
  const stop = new AbortController();
  const stopNow = () => stop.abort();
  const timeout = setTimeout(stopNow, 1800000);
  Deno.addSignalListener("SIGINT", stopNow);
  Deno.addSignalListener("SIGTERM", stopNow);
  try {
    const session = account.session;
    const route = await session.route();
    const chat = session.chat;
    let left = 64;
    session.route = () => Promise.resolve(route);
    session.chat = (q, signal) => {
      if (!left) throw Error("session_limit");
      stop.signal.throwIfAborted();
      left--;
      return chat(q, AbortSignal.any([signal, stop.signal]));
    };
    Deno.mkdirSync(".local", { recursive: true, mode: 0o700 });
    const db = new Archive(".local/theater.sqlite");
    try {
      const handler = stage(
        db,
        "user/" + owner,
        () => Promise.resolve({ session, close: () => Promise.resolve() }),
        true,
      );
      const hostname = "127.0.0.1", port = 18788;
      let entry = "/entry/" + crypto.randomUUID();
      const cookie = "mist_live=" + crypto.randomUUID();
      await Deno.serve({
        hostname,
        port,
        signal: stop.signal,
        onListen: () => {
          console.log("在本机浏览器打开一次性入口，勿转发。按 Ctrl+C 结束。");
          console.log("http://" + hostname + ":" + port + entry);
        },
      }, (request) => {
        const url = new URL(request.url);
        if (url.host === hostname + ":" + port) {
          if (entry && request.method === "GET" && url.pathname === entry) {
            entry = "";
            return new Response(null, {
              status: 303,
              headers: {
                location: "/play",
                "set-cookie": cookie + "; HttpOnly; SameSite=Strict; Path=/play; Max-Age=1800",
                "referrer-policy": "no-referrer",
                "cache-control": "no-store",
              },
            });
          }
          if (request.headers.get("cookie")?.split(/;\s*/).includes(cookie)) return handler(request);
        }
        return new Response(null, { status: 403 });
      }).finished;
    } finally {
      db.close();
      console.log("本次共发出", 64 - left, "次推理请求");
    }
  } finally {
    clearTimeout(timeout);
    Deno.removeSignalListener("SIGINT", stopNow);
    Deno.removeSignalListener("SIGTERM", stopNow);
    await account.close();
    console.log("本次临时登录已注销");
  }
}
try {
  await main();
} catch (e) {
  console.error("试玩已停止", reason(e));
  Deno.exitCode = 1;
}
