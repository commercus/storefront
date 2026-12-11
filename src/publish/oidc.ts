type Env = Record<string, string | undefined>;

/** Whether this is a GitHub Actions job allowed to ask for an OIDC token (`id-token: write`). */
export function hasOidc(env: Env): boolean {
  return !!env.ACTIONS_ID_TOKEN_REQUEST_URL && !!env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
}

/**
 * A fresh GitHub Actions OIDC token for `audience`. Commercus takes each token once, so every call
 * to it asks for a new one. The token is a secret: never log it.
 */
export async function oidcToken(env: Env, audience: string, fetchFn: typeof fetch, retryDelay = 1000): Promise<string> {
  if (!hasOidc(env)) throw new Error("no OIDC token: ACTIONS_ID_TOKEN_REQUEST_URL is not set");
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL!);
  url.searchParams.set("audience", audience);
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetchFn(url, {
        headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`, Accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { value?: unknown };
        if (typeof body.value === "string" && body.value) return body.value;
        throw new Error("GitHub's OIDC answer has no token");
      }
      last = `GitHub answered ${res.status}`;
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("GitHub's OIDC")) throw e;
      last = "network error";
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, retryDelay * attempt));
  }
  throw new Error(`could not get an OIDC token from GitHub (${last})`);
}
