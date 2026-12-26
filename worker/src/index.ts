import { authenticateRequest } from "./auth";
import { NodHub } from "./hub";
import type { Env } from "./types";

export { NodHub };

const VERSION = "0.1.0";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/.well-known/health") {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "nod",
          version: VERSION,
          time: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      );
    }

    if (url.pathname.startsWith("/v1/")) {
      const authResult = await authenticateRequest(request, env);
      if (!authResult.ok) {
        return authResult.response;
      }

      const headers = new Headers(request.headers);
      headers.set("x-nod-auth-kind", authResult.auth.kind);
      headers.set("x-nod-auth-subject", authResult.auth.subject);

      const forwarded = new Request(request, { headers });
      const stub = env.NOD_HUB.get(env.NOD_HUB.idFromName("default"));
      return stub.fetch(forwarded);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response(
      JSON.stringify({ error: "not_found", message: "Route not found" }),
      {
        status: 404,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  },
} satisfies ExportedHandler<Env>;
