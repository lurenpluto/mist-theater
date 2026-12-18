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
  Deno.serve(
    { port: port ? Number(port) : 18787, hostname: port ? "0.0.0.0" : "127.0.0.1" },
    publicHandler(await programme()),
  );
}
