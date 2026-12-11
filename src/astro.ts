/**
 * The Astro integration: in `astro dev`, the dev server passes `/api` on to the shop, so the site on
 * http://localhost:4321 talks to its storefront API the way it will on its own domain, same origin.
 *
 *   import commercus from "@commercus/storefront/astro";
 *   export default defineConfig({ integrations: [commercus()] });
 *
 * The shop is the one at `COMMERCUS_SHOP_URL`, else `SITE_URL` (from the environment or `.env`): the
 * API knows the shop by the domain it is asked on, so the proxy asks for the shop's host name (what
 * Vite's `changeOrigin` does). A local backend tells its shops apart by `<slug>.localhost`, so
 * `COMMERCUS_SHOP_URL=http://mijnwinkel.localhost:8080` connects to localhost:8080 and asks for
 * `mijnwinkel.localhost`; the `host` option does the same for any target.
 *
 * Like the shop's edge in production, the proxy passes no cookies or credentials either way, and no
 * Origin: to the API, the dev server's requests are the shop's own. Builds are left alone.
 *
 * The proxy is a middleware of its own rather than Vite's `server.proxy`: Astro puts its
 * trailing-slash check in front of Vite's middlewares, which would answer `/api/...` with a 404 page
 * under `trailingSlash: "always"`.
 */
import { readFileSync } from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as util from "node:util";

export interface CommercusOptions {
  /** The shop whose API `/api` goes to in development. Default: `COMMERCUS_SHOP_URL`, else `SITE_URL`. */
  shop?: string;
  /**
   * The host name to ask the API for instead of the shop's, e.g. `mijnwinkel.localhost` for a local
   * backend at `http://localhost:8080`. Default: the shop's own; for a `*.localhost` shop that is its
   * name, and the connection goes to localhost.
   */
  host?: string;
}

type Middleware = (request: http.IncomingMessage, response: http.ServerResponse, next: () => void) => void;

/** The part of a Vite plugin used here. */
interface DevPlugin {
  name: string;
  enforce: "post";
  configureServer(server: { middlewares: { stack: { route: string; handle: Middleware }[] } }): () => void;
}

/** What the integration needs of Astro's `astro:config:setup`; Astro passes more. */
interface SetupOptions {
  config: { root: URL };
  command: "dev" | "build" | "preview" | "sync";
  updateConfig(config: { vite: { plugins: DevPlugin[] } }): unknown;
  logger: { info(message: string): void; warn(message: string): void };
}

export interface CommercusIntegration {
  name: string;
  hooks: { "astro:config:setup"(options: SetupOptions): void };
}

/** Where the dev server sends `/api`, and the Host it asks for there. */
export interface Upstream {
  target: URL;
  host: string;
}

/** The `.env` files Vite reads in `mode`, later ones winning, under the real environment. */
function environment(root: URL, mode: string): Record<string, string | undefined> {
  const parse = (util as { parseEnv?: (content: string) => Record<string, string> }).parseEnv;
  const files: Record<string, string> = {};
  for (const name of [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`]) {
    try {
      if (parse) Object.assign(files, parse(readFileSync(new URL(name, root), "utf8")));
    } catch {
      // No such file.
    }
  }
  return { ...files, ...process.env };
}

/** Resolves the shop's address and the `host` option to the proxy's target and Host. */
export function upstream(shop: string, host?: string): Upstream {
  const url = new URL(shop);
  const target = new URL(url.origin);
  if (!host && url.hostname.endsWith(".localhost")) target.hostname = "localhost";
  return { target, host: host ?? url.host };
}

/** Headers the proxy never passes on, as the edge does not: the API takes no credentials. */
const DROPPED = ["origin", "cookie", "authorization"] as const;

/** Passes `/api/...` on to `target`, asking for `host`. */
export function proxy({ target, host }: Upstream): Middleware {
  const client = target.protocol === "https:" ? https : http;
  return (request, response, next) => {
    if (!request.url?.startsWith("/api/")) return next();
    const headers = { ...request.headers, host };
    for (const name of DROPPED) delete headers[name];
    const forward = client.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        servername: target.hostname,
        method: request.method,
        path: request.url,
        headers,
      },
      (answer) => {
        const out = { ...answer.headers };
        delete out["set-cookie"];
        response.writeHead(answer.statusCode ?? 502, out);
        answer.pipe(response);
      },
    );
    forward.on("error", (error) => {
      if (!response.headersSent) response.writeHead(502, { "Content-Type": "application/problem+json" });
      response.end(JSON.stringify({
        status: 502,
        code: "UPSTREAM_UNAVAILABLE",
        detail: `The dev server could not reach ${target.origin}: ${error.message}`,
      }));
    });
    request.pipe(forward);
  };
}

/** Passes `/api` on to the shop in `astro dev`; see the module's comment. */
export default function commercus(options: CommercusOptions = {}): CommercusIntegration {
  return {
    name: "@commercus/storefront",
    hooks: {
      "astro:config:setup"({ config, command, updateConfig, logger }) {
        if (command !== "dev") return;
        const env = environment(config.root, "development");
        const shop = options.shop || env.COMMERCUS_SHOP_URL || env.SITE_URL;
        if (!shop) {
          logger.warn("Set COMMERCUS_SHOP_URL or SITE_URL (in .env) to reach the shop's API: /api answers 404 until then");
          return;
        }
        const to = upstream(shop, options.host);
        const handle = proxy(to);
        updateConfig({
          vite: {
            plugins: [{
              name: "commercus-api-proxy",
              enforce: "post",
              // After Astro's own: first in line, ahead of its trailing-slash check.
              configureServer: (server) => () => void server.middlewares.stack.unshift({ route: "", handle }),
            }],
          },
        });
        logger.info(`/api goes to ${to.target.origin}${to.host !== to.target.host ? ` as ${to.host}` : ""}`);
      },
    },
  };
}
