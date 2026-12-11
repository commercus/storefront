/**
 * An answer of the storefront API that is not a success. The API answers with an RFC 9457 problem
 * document; `status` is the HTTP status, `code` its stable code to switch on (`NOT_FOUND`,
 * `RATE_LIMITED`, …) and `detail` its explanation (in English, for developers: show your own text to
 * visitors). `code` and `detail` are `undefined` when the answer carried none, e.g. a proxy's error.
 *
 * Statuses worth handling: 409 (not enough stock, or the cart was checked out), 404 (an unknown or
 * expired cart, product or order, or a domain that is no shop), 422 (a variant that is not for sale,
 * or an Idempotency-Key reused for another request), 429 (too many requests: try again later).
 */
export class StorefrontError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly detail: string | undefined;

  constructor(status: number, detail?: string, code?: string) {
    super(`${status}${code ? ` ${code}` : ""}: ${detail ?? "the storefront API refused"}`);
    this.name = "StorefrontError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }

  /**
   * Not enough stock for what was asked: code `OUT_OF_STOCK`, or a 409 without a more specific code
   * (a cart that was checked out is `CART_CHECKED_OUT`).
   */
  get outOfStock(): boolean {
    if (this.code === "OUT_OF_STOCK") return true;
    return this.status === 409 && (this.code === undefined || this.code === "CONFLICT");
  }

  /** The cart became an order meanwhile (code `CART_CHECKED_OUT`). */
  get cartCheckedOut(): boolean {
    return this.code === "CART_CHECKED_OUT";
  }

  /** Too many requests from this visitor or for this shop; try again a little later. */
  get rateLimited(): boolean {
    return this.status === 429;
  }
}
