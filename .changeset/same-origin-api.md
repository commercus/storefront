---
"@commercus/storefront": minor
---

Breaking: the storefront API is on the shop's own domain. `createStorefront({ origin?, storage?, fetch? })`
calls `${origin ?? ""}/api/v1/storefront/...` and sends no `X-Shop-Key`; `apiBase` and `shopKey` are gone.
The cart is kept under `commercus-cart` (visitors start with an empty cart once). `invoiceUrl()` gives a
plain link to the invoice. `StorefrontError` carries the problem document's `code` next to `detail`. The
web components need no meta tags. New: `@commercus/storefront/astro`, an integration whose dev server
passes `/api` on to the shop (`COMMERCUS_SHOP_URL`, else `SITE_URL`).
