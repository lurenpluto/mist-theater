import { programme } from "./programme.ts";

export function publicHandler(html: string) {
  return (request: Request) => {
    if (new URL(request.url).pathname !== "/") return new Response(null, { status: 404 });
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    return new Response(request.method === "HEAD" ? null : html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      },
    });
  };
}

if (import.meta.main) {
  const port = Deno.env.get("BUCKYOS_SERVICE_PORT");
  const service = port && Deno.env.get("BUCKYOS_APP_ID")
    ? await (await import("./ai/service.ts")).installed()
    : undefined;
  const catalogue = publicHandler(await programme(undefined, !!service));
  if (port) {
    Deno.serve(
      { port: Number(port), hostname: "0.0.0.0" },
      (request) =>
        service && new URL(request.url).pathname.split("/")[1] === "ai"
          ? service(request)
          : catalogue(request),
    );
  } else {
    const { Archive } = await import("./engine/store.ts");
    const { studio } = await import("./studio.ts");
    Deno.mkdirSync(".local", { recursive: true });
    const archive = new Archive(".local/theater.sqlite");
    try {
      await Deno.serve({ port: 18787, hostname: "127.0.0.1" }, studio(archive, catalogue)).finished;
    } finally {
      archive.close();
    }
  }
}
