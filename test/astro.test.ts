import { mkdtempSync, writeFileSync } from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import commercus, { proxy, upstream } from "../src/astro.js";

type Setup = Parameters<ReturnType<typeof commercus>["hooks"]["astro:config:setup"]>[0];
type Plugin = Parameters<Setup["updateConfig"]>[0]["vite"]["plugins"][number];

/** Runs the hook in a project at `root`; the dev-server plugin it added, if any, and what it logged. */
function run(command: Setup["command"], root: URL, options?: Parameters<typeof commercus>[0]) {
  let plugin: Plugin | undefined;
  const messages: string[] = [];
  commercus(options).hooks["astro:config:setup"]({
    config: { root },
    command,
    updateConfig: (config) => (plugin = config.vite.plugins[0]),
    logger: { info: (m) => messages.push(m), warn: (m) => messages.push(m) },
  });
  return { plugin, messages };
}

const project = (env?: string) => {
  const dir = mkdtempSync(join(tmpdir(), "commercus-astro-"));
  if (env) writeFileSync(join(dir, ".env"), env);
  return pathToFileURL(dir + "/");
};

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

/** A backend that answers with what it was asked, and tries to set a cookie. */
let backend: http.Server;
let port: number;
beforeAll(async () => {
  backend = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      response.writeHead(201, { "Content-Type": "application/json", "Set-Cookie": "session=1" });
      response.end(JSON.stringify({ method: request.method, url: request.url, headers: request.headers, body }));
    });
  });
  await new Promise<void>((resolve) => backend.listen(0, "localhost", resolve));
  port = (backend.address() as AddressInfo).port;
});
afterAll(() => backend.close());

/** A dev server with only the proxy in it; returns its base address and a closer. */
async function devServer(handle: ReturnType<typeof proxy>) {
  const server = http.createServer((request, response) => handle(request, response, () => response.writeHead(418).end()));
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  return { base: `http://localhost:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

describe("the Astro integration", () => {
  it("sends /api to the shop, like the edge: as the shop, without Origin, cookies or credentials", async () => {
    const dev = await devServer(proxy(upstream(`http://mijnwinkel.localhost:${port}`)));
    try {
      const response = await fetch(`${dev.base}/api/v1/storefront/carts?x=1`, {
        method: "POST",
        headers: { Origin: "http://localhost:4321", Cookie: "a=b", Authorization: "Bearer x", "Idempotency-Key": "k" },
        body: "{}",
      });
      expect(response.status).toBe(201);
      expect(response.headers.get("set-cookie")).toBeNull();
      const seen = (await response.json()) as { method: string; url: string; headers: Record<string, string>; body: string };
      expect(seen).toMatchObject({ method: "POST", url: "/api/v1/storefront/carts?x=1", body: "{}" });
      expect(seen.headers.host).toBe(`mijnwinkel.localhost:${port}`);
      expect(seen.headers["idempotency-key"]).toBe("k");
      expect(seen.headers).not.toHaveProperty("origin");
      expect(seen.headers).not.toHaveProperty("cookie");
      expect(seen.headers).not.toHaveProperty("authorization");
      expect((await fetch(`${dev.base}/winkelwagen/`)).status).toBe(418);
    } finally {
      dev.close();
    }
  });

  it("answers a problem document when the shop cannot be reached", async () => {
    const dev = await devServer(proxy(upstream("http://localhost:1")));
    try {
      const response = await fetch(`${dev.base}/api/v1/storefront/shop`);
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    } finally {
      dev.close();
    }
  });

  it("asks for the shop's own host name, or the one given", () => {
    expect(upstream("https://jouwwinkel.nl/")).toMatchObject({ target: new URL("https://jouwwinkel.nl"), host: "jouwwinkel.nl" });
    expect(upstream("http://mijnwinkel.localhost:8080")).toMatchObject({ target: new URL("http://localhost:8080"), host: "mijnwinkel.localhost:8080" });
    expect(upstream("http://localhost:8080", "mijnwinkel.localhost")).toMatchObject({ target: new URL("http://localhost:8080"), host: "mijnwinkel.localhost" });
  });

  it("takes the shop from COMMERCUS_SHOP_URL, else SITE_URL, the environment over .env", () => {
    delete process.env.COMMERCUS_SHOP_URL;
    delete process.env.SITE_URL;
    expect(run("dev", project("SITE_URL=https://jouwwinkel.nl\n")).messages).toEqual(["/api goes to https://jouwwinkel.nl"]);
    expect(run("dev", project("COMMERCUS_SHOP_URL=http://mijnwinkel.localhost:8080\nSITE_URL=https://jouwwinkel.nl\n")).messages)
      .toEqual(["/api goes to http://localhost:8080 as mijnwinkel.localhost:8080"]);
    process.env.COMMERCUS_SHOP_URL = "https://staging.example";
    expect(run("dev", project("COMMERCUS_SHOP_URL=https://other.example\n")).messages).toEqual(["/api goes to https://staging.example"]);
  });

  it("puts its proxy first in the dev server, ahead of Astro's own middlewares", () => {
    const { plugin } = run("dev", project(), { shop: "https://jouwwinkel.nl" });
    const stack = [{ route: "", handle: () => {} }];
    plugin!.configureServer({ middlewares: { stack } })();
    expect(stack).toHaveLength(2);
    expect(stack[0]!.handle).not.toBe(stack[1]!.handle);
    expect(plugin!.enforce).toBe("post");
  });

  it("leaves builds alone, and warns without a shop", () => {
    delete process.env.COMMERCUS_SHOP_URL;
    delete process.env.SITE_URL;
    expect(run("build", project("SITE_URL=https://jouwwinkel.nl\n")).plugin).toBeUndefined();
    const { plugin, messages } = run("dev", project());
    expect(plugin).toBeUndefined();
    expect(messages[0]).toMatch(/COMMERCUS_SHOP_URL/);
  });
});
