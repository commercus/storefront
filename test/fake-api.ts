/**
 * A shop's storefront API in memory, enough for the client's tests: carts, items, checkout, prices.
 * Like the real one it knows the shop by its domain (`shop.test`) and answers refusals with a problem
 * document.
 */
export interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export function fakeApi() {
  const calls: Call[] = [];
  const carts = new Map<string, { token: string; status: string; lines: { id: string; variantId: string; quantity: number }[] }>();
  let next = 1;
  const view = (cart: NonNullable<ReturnType<typeof carts.get>>) => ({
    token: cart.token,
    status: cart.status,
    lines: cart.lines.map((l) => ({ ...l, unitPrice: 10, lineTotal: 10 * l.quantity, problem: null })),
    subtotal: cart.lines.reduce((s, l) => s + 10 * l.quantity, 0),
    itemCount: cart.lines.reduce((s, l) => s + l.quantity, 0),
    ready: cart.lines.length > 0,
    expiresAt: "2030-01-01T00:00:00Z",
  });
  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const problem = (status: number, code: string, detail: string) =>
    new Response(JSON.stringify({ type: "about:blank", status, code, detail }), {
      status,
      headers: { "Content-Type": "application/problem+json" },
    });

  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), "https://shop.test");
    const method = init?.method ?? "GET";
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname + url.search, headers, body });
    if (url.host !== "shop.test") return problem(404, "SHOP_NOT_FOUND", "No shop on this domain");
    if (!url.pathname.startsWith("/api/v1/storefront/")) return problem(404, "NOT_FOUND", "Not here");
    const path = url.pathname.slice("/api/v1/storefront".length);

    const parts = path.split("/").filter(Boolean); // carts, token, items, lineId
    if (method === "POST" && path === "/carts") {
      const token = `cart_${next++}`;
      carts.set(token, { token, status: "ACTIVE", lines: [] });
      return json(201, view(carts.get(token)!));
    }
    if (parts[0] === "carts" && parts[1]) {
      const cart = carts.get(parts[1]);
      if (!cart) return problem(404, "NOT_FOUND", "No such cart");
      if (method === "GET" && parts.length === 2) return json(200, view(cart));
      if (method === "POST" && parts[2] === "items") {
        if (cart.status !== "ACTIVE") return problem(409, "CART_CHECKED_OUT", "The cart has been checked out");
        const { variantId, quantity } = body as { variantId: string; quantity: number };
        if (variantId === "sold-out") return problem(409, "OUT_OF_STOCK", "Only 0 in stock");
        if (variantId === "busy") return problem(429, "RATE_LIMITED", "Too many requests");
        const line = cart.lines.find((l) => l.variantId === variantId);
        if (line) line.quantity += quantity;
        else cart.lines.push({ id: `line_${next++}`, variantId, quantity });
        return json(200, view(cart));
      }
      if (method === "PATCH" && parts[2] === "items") {
        const { quantity } = body as { quantity: number };
        cart.lines = cart.lines.flatMap((l) => (l.id === parts[3] ? (quantity === 0 ? [] : [{ ...l, quantity }]) : [l]));
        return json(200, view(cart));
      }
      if (method === "POST" && parts[2] === "checkout") {
        return json(200, { checkoutUrl: `https://api.test/checkout/chk_${cart.token}`, expiresAt: "2030-01-01T00:00:00Z" });
      }
    }
    if (method === "GET" && path === "/variants") {
      return json(200, url.searchParams.getAll("id").map((id) => ({ id, productId: "p", priceGross: 12.5, available: true, stock: null })));
    }
    if (method === "GET" && parts[0] === "orders" && parts[2] === "invoice") {
      if (url.searchParams.get("token") !== "secret") return problem(404, "NOT_FOUND", "No such order");
      return new Response(new Blob(["%PDF"], { type: "application/pdf" }), { status: 200 });
    }
    return problem(404, "NOT_FOUND", "Not here");
  };

  return { fetch, calls, carts };
}
