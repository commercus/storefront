# @commercus/storefront

The storefront API of [Commercus](https://commercus.nl), the webshop platform for small makers, as
one small library: the catalogue, today's prices and stock, the visitor's cart, and the hosted
checkout. It works in any frontend, with hooks for Preact and React and web components for plain
HTML, and a bin that publishes the built site to Commercus. No runtime dependencies.

Payment, address and shipping happen on the platform's hosted checkout: your site never handles
personal or payment details, and there is nothing for it to get wrong.

The API lives on the shop's own domain, at `/api/v1/storefront`: Commercus serves the site and its
API together, and knows the shop by the domain it is asked on. There is no key to configure and no
cross-origin request to allow.

```bash
npm install @commercus/storefront
```

## The client

```ts
import { createStorefront, formatPrice, imagesFor, specsFor, viewFor } from "@commercus/storefront";

const shop = createStorefront();                 // in the browser: the page's own domain

const products = await shop.products();          // what is for sale
const product = await shop.product("draak");      // options, variants, images
const [price] = await shop.prices([variantId]);   // today's price and stock, for a page built earlier

await shop.add(variantId, 1);                     // the cart is made on first use
shop.onChange((cart) => console.log(cart?.itemCount));
await shop.checkout();                            // off to the hosted checkout

formatPrice(product.variants[0].priceGross);      // "€ 12,50"
imagesFor(product, chosen);                       // the gallery: the chosen variant's image and the shared ones
viewFor(product, chosen);                         // its 3D view (MODEL or ORBIT), else the product's
viewFor(product, chosen)?.still;                  // one picture of that view: show it until the view is loaded
specsFor(product, chosen);                        // [{ name: "Inhoud", value: "1,5 liter" }, { name: "Kleur", value: "Rood" }]
```

### Filters

`products()` gives the whole list, and the browser filters it: on the price, on the shop's properties
(Schaal, Inhoud) and on the options (Kleur).

```ts
import { facetsFor, filterProducts, selectionFrom, selectionTo } from "@commercus/storefront";

const selection = selectionFrom(new URLSearchParams(location.search), products); // ?kleur=goud&prijs=10..25
facetsFor(products, selection);                   // the filters to show: checkboxes with counts, and ranges
filterProducts(products, selection);              // what is left
selectionTo({ kleur: ["goud"], prijs: { max: 20 } }, products); // the address for another selection
```

A `Selection` has, per filter's `key`, the values of which one will do, or a range. A filter that would not
help (one value, or no value that two products share) is not there. A colour, a size and a price must come
together in one variant.

At build time or on a server there is no page to be relative to: name the shop's domain, and keep
the cart out of it.

```ts
const shop = createStorefront({ origin: process.env.SITE_URL, storage: null });
```

The cart's token lives in `localStorage` under `commercus-cart` (one shop per domain). A cart that
expired or became an order is forgotten, and the next `add` starts a new one. Every write carries an
`Idempotency-Key`, so a retry after a network error does not add twice.

A refusal is a `StorefrontError`: the API answers with an RFC 9457 problem document, and the error
carries its `status`, its stable `code` (`OUT_OF_STOCK`, `NOT_FOUND`, `RATE_LIMITED`, …) and its
`detail` (English, for developers). `error.outOfStock` is the one to show visitors;
`error.rateLimited` means try again shortly.

On the thank-you page the checkout sends the buyer back with `?order=…&token=…`:

```ts
const order = await shop.order(id, token);
await shop.downloadInvoice(id, token);            // the invoice PDF
shop.invoiceUrl(id, token);                       // or a plain link to it
```

## Preact and React

```tsx
import { useCart, usePrices } from "@commercus/storefront/hooks/preact"; // or /hooks/react

function CartBadge() {
  const { count } = useCart(shop);
  return <a href="/winkelwagen/">🛒 {count}</a>;
}
```

`useCart(shop)` (the cart, kept in step across components, with `add`, `update`, `remove`,
`checkout`), `usePrices(shop, ids)`, `useProduct(shop, slug)`, `useOrder(shop, id, token)`.

## Plain HTML (Hugo, anything)

On the shop's own domain there is nothing to configure:

```html
<script type="module" src="https://esm.sh/@commercus/storefront/elements"></script>

<commercus-price variant="…">€ 12,50</commercus-price>
<commercus-add-to-cart variant="…">In winkelwagen</commercus-add-to-cart>
<commercus-cart-count></commercus-cart-count>
<commercus-checkout-button>Afrekenen</commercus-checkout-button>
```

The elements dispatch `commercus:added` and `commercus:error` (with `detail.outOfStock`).

## Astro

The integration lets `astro dev` reach the API the way the live site does: the dev server passes
`/api` on to the shop, so <http://localhost:4321> talks to it same-origin. Builds are left alone.

```js
// astro.config.mjs
import commercus from "@commercus/storefront/astro";

export default defineConfig({ integrations: [commercus()] });
```

The shop is the one at `COMMERCUS_SHOP_URL`, else `SITE_URL` (the environment or `.env`). Against a
Commercus backend on your own machine, name the shop by its slug under `localhost`:
`COMMERCUS_SHOP_URL=http://mijnwinkel.localhost:8080` connects to localhost:8080 and asks for
`mijnwinkel.localhost`. `commercus({ shop, host })` sets the same in code: `host` is the name to ask
for when it differs from the address to connect to. Like the shop's edge, the proxy passes no
cookies, credentials or `Origin`.

## Upgrading from 0.1

- `createStorefront({ apiBase, shopKey })` becomes `createStorefront()` in the browser, or
  `createStorefront({ origin })` elsewhere. The site must be served from the shop's domain, where
  Commercus answers `/api/v1/storefront`.
- The cart moves from `commercus-cart:<key>` to `commercus-cart`: visitors start with an empty cart
  once.
- The web components need no `commercus:api` or `commercus:key` meta tags any more.
- `StorefrontError` has a `code`; its message includes it.

## Publishing the site

Commercus serves the built site too. The package has a bin that publishes it from GitHub Actions:

```bash
npx commercus-storefront publish dist             # in the deploy job
npx commercus-storefront publish dist --dry-run   # anywhere: check the build, publish nothing
npx commercus-storefront report-failure           # in an `if: failure()` step
```

`publish` hashes every file in the directory and sends Commercus the list (the manifest). Commercus
answers with upload URLs for the files it does not have yet; those go straight to the shop's bucket,
six at a time. Commercus then checks them, makes a release of the build and puts it live, and the
bin waits for that and writes the outcome to the job's summary. A build that is already live is not
published again. Files that did not change are never uploaded twice.

It runs only in a GitHub Actions job with `permissions: id-token: write`: the job's OIDC token is how
Commercus knows the repository, and so the shop. There is no key or secret to configure. Commercus
accepts the token only from the shop's own repository, its default branch and its
`.github/workflows/deploy.yml`. Without a token, only `--dry-run` works.

| Variable | Meaning |
| --- | --- |
| `SITE_URL` | The shop's address, which the site was built for |
| `COMMERCUS_PUBLISH_URL` | The publish API; default `https://api.commercus.nl/api/v1/publish` |
| `COMMERCUS_PUBLISH_AUDIENCE` | The OIDC token's audience; default the publish URL's origin |

When Commercus started the workflow itself, its `build_id` input ties the release to that request;
`report-failure` tells Commercus that such a build failed before it got to a release.

Commercus' rules for a build, checked by the bin before anything is sent: an `index.html` at the
root; at most 10,000 files, 25 MB a file and 250 MB in all; paths in Unicode NFC, at most 512 bytes
and 16 levels deep, without `\`, `%`, `?`, `#`, control characters or `.`/`..` segments; and only
these extensions, which Commercus gives their Content-Type: html, css, js, mjs, json, map,
webmanifest, xml, txt, svg, png, jpg, jpeg, webp, avif, gif, ico, woff, woff2, pdf. Fingerprinted
files under `_astro/` are cached for a year, everything else is revalidated.

## A shop of your own

The [storefront template](https://github.com/commercus/storefront-template) is a complete shop on
this library (Astro, static, published to Commercus by its deploy workflow): fork it and make it
yours.

## Developing

`npm test`, `npm run typecheck`, `npm run build`. The API's types in `src/generated/` are generated
from `api/storefront.yaml` and `api/publish.yaml`: `npm run sync-api` fetches the current specs and
regenerates them (`COMMERCUS_SPEC_URL` names another base URL, or a directory with both specs); CI
fails when they are out of step. Releases: add a changeset (`npm run changeset`); a version tag publishes to npm with provenance.

MIT licensed.
