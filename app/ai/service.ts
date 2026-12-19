import { stage } from "../play/server.ts";
import { gateway, loadSdk } from "./gateway.ts";
import { type Experiment, experiment, type Session } from "./experiment.ts";
import { reason } from "./models.ts";
import { comparison, persist } from "./report.ts";
import { Archive } from "../engine/store.ts";
import { comic, page } from "../reader/page.ts";
import { escape } from "../programme.ts";

const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
type Access = {
  verify: (token: string) => Promise<number>;
  connect: () => Promise<{ session: Session; close: () => Promise<unknown> }>;
};
const headers = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const html = (body: string) => new Response(body, { headers });

export function theater(db: Archive, base: string, auth: Access, owner = "installer") {
  const play = stage(db, owner, auth.connect);
  let running: AbortController | undefined;
  let problem = "";
  let ticket = crypto.randomUUID();
  const reports = () =>
    Array.from(Deno.readDirSync(base)).filter((d) => d.isDirectory && id.test(d.name)).map((d) =>
      d.name
    );
  const read = (key: string): Experiment => {
    const data = JSON.parse(Deno.readTextFileSync(base + "/" + key + "/trace.json"));
    if (data.schema !== 1 || data.id !== key) throw Error("bad_report");
    return data;
  };
  async function start(stop: AbortSignal) {
    const actor = await auth.connect();
    try {
      await experiment(db, actor.session, stop, (r) => persist(base, r));
    } finally {
      await actor.close();
    }
  }
  function index() {
    const items = reports().map(read).sort((a, b) => b.date.localeCompare(a.date)).map((data) => {
      const last = data.games.at(-1);
      const label = data.error
        ? "已停止"
        : last?.finished && data.games.length === 2
        ? "已散场"
        : "进度已保存";
      return `<article class="ticket"><small>${
        escape(data.date.slice(0, 16).replace("T", " "))
      } UTC · ${label}</small>
      <h2>${escape(data.title)}</h2><p>${
        data.games.map((g) =>
          (g.variant === "mixed" ? "小满 xLLM" : "全席 AICC") + " · " + g.decisions.filter((d) =>
            d.acceptedEventId
          ).length + " 步"
        ).join(" ／ ")
      }</p>
      <div class="strip"><a href="/ai/${data.id}">两场对照</a>${
        last ? `<a href="/ai/read/${last.id}/public.html#latest">跟看进度</a>` : ""
      }</div></article>`;
    }).join("");
    const action = running ? "stop" : "start";
    const intro = `<div class="ribbon"><h1>AI 排演室</h1><span class="view">仅限安装者</span></div>
    <div class="tools"><a href="/ai/play">选角入座 · 与三位 AI 同台</a></div>
    <p>《最后一票》先由四席 AICC 演完，再让小满改用 xLLM 查证。将角色可见的案情与台词提交给 Zone 配置的模型。</p>
    <p>每批最多 38 次推理，每次最多 512 个输出 Token，不重试。会消耗账户 Credit，没有金额上限。停止后已发出的请求仍可能计费。</p>
    <div class="tools"><button id="run" class="primary">${
      running ? "停止本批" : "确认使用应用身份连演两场"
    }</button><a href="/ai">刷新进度</a></div>
    <p id="status" aria-live="polite">${escape(problem)}</p>
    <h2 class="subheading">场次记录</h2><div class="shelf">${items || "还没有排演。"}</div>`;
    const script = `<script>const run=document.querySelector("#run");
    run.onclick=async()=>{run.disabled=true;
    try{const response=await fetch("/ai/${action}",{method:"POST",mode:"same-origin",headers:{"x-mist-ticket":"${ticket}"}});
    if(response.ok){location.reload();return;}}catch{}
    document.querySelector("#status").textContent="没有确认操作，请刷新查看进度。";};</script>`;
    return html(page("AI 排演室", "应用服务", intro, script));
  }
  return async (request: Request) => {
    const url = new URL(request.url);
    const parts = url.pathname.split("/");
    if (parts[1] !== "ai") return new Response(null, { status: 404 });
    const token = request.headers.get("authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1] ??
      request.headers.get("cookie")?.match(/(?:^|;\s*)buckyos_session_token=([^;]+)/)?.[1];
    if (!token) return new Response("请使用安装者的应用会话打开排演室", { status: 401 });
    try {
      if (!(await auth.verify(token) > Date.now())) return new Response(null, { status: 403 });
    } catch {
      return new Response(null, { status: 403 });
    }
    try {
      if (url.pathname === "/ai/play") return await play(request);
      if (request.method === "POST") {
        if (
          request.headers.get("x-mist-ticket") !== ticket ||
          (request.headers.has("sec-fetch-site") &&
            request.headers.get("sec-fetch-site") !== "same-origin")
        ) return new Response(null, { status: 403 });
        if (url.pathname === "/ai/start" && !running) {
          ticket = crypto.randomUUID();
          problem = "";
          running = new AbortController();
          void start(running.signal).catch((e) => {
            problem = "排演停止 · " + reason(e);
          }).finally(() => {
            running = undefined;
          });
        } else if (url.pathname === "/ai/stop" && running) {
          ticket = crypto.randomUUID();
          running.abort();
        } else return new Response(null, { status: 409 });
        return new Response(null, { status: 202 });
      }
      if (request.method !== "GET") return new Response(null, { status: 405 });
      if (url.pathname === "/ai") return index();
      if (parts.length === 3 && id.test(parts[2])) {
        return html(comparison(read(parts[2]), "/ai/read/", true));
      }
      if (
        parts.length === 5 && parts[2] === "read" && id.test(parts[3]) &&
        /^[a-z]+\.html$/.test(parts[4])
      ) {
        const run = db.load(parts[3]);
        if (run.play.participation) return new Response(null, { status: 403 });
        return html(
          comic(db, run, parts[4].slice(0, -5), {
            nav:
              '<div class="tools"><a href="/ai">‹ 场次记录</a><a href="#latest" onclick="location.reload()">刷新进度</a></div>',
          }),
        );
      }
    } catch {
      return new Response("无法读取这份存档", { status: 409 });
    }
    return new Response(null, { status: 404 });
  };
}

export async function installed() {
  const required = (key: string) => {
    const value = Deno.env.get("BUCKYOS_" + key);
    if (!value) throw Error("missing_" + key);
    return value;
  };
  const owner = required("OWNER_USER_ID"), instance = required("APP_INSTANCE_ID");
  const app = required("APP_ID"), token = required("APP_TOKEN");
  if (instance !== app + "@" + owner || app !== "mist-theater.lurenpluto.bns.did") {
    throw Error("wrong_instance");
  }
  const base = required("DATA_DIR") + "/mist-theater";
  Deno.mkdirSync(base + "/ai", { recursive: true, mode: 0o700 });
  const lib = await loadSdk(new URL("../sdk/", import.meta.url));
  const api = gateway(lib, required("HOST_GATEWAY"));
  return theater(new Archive(base + "/theater.sqlite"), base + "/ai", {
    verify: (user) => api.owner(user, owner, instance),
    connect: () => api.service(owner, instance, token),
  }, owner);
}
