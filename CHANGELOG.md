# Changelog

## 0.10.0

### Minor Changes

- efd119e: A 3D view may have a still: `ProductView.still`, one picture of it to show until the view is loaded. It is not among the product's `images`. A product in a list without images has the still as its `image`. An older Commercus leaves it out.

## 0.9.0

### Minor Changes

- 3f169f1: Filters for a list of products, and specifications for a product. `facetsFor(products, selection)` gives the filters that help for a list: the price and numbers as a range, properties and options as values with counts. `filterProducts(products, selection)` applies them (a variant's colour, size and price must come together in one variant), and `selectionFrom` and `selectionTo` keep the selection in the page's address. `specsFor(product, variant)` lists a product's properties and the chosen variant's options, and `formatNumber` writes a number with its unit. The types have `properties` on a product, and `properties`, `options` and `variants` on a product in a list; with an older Commercus there is a price filter only.

## 0.8.0

### Minor Changes

- 64b53bb: `imagesFor(product, variant)` leaves out the other variants' images: the gallery is the chosen variant's own image, then the images of no variant in particular. Without a variant, or when nothing would be left, it is all of the product's images, as before.

## 0.7.0

### Minor Changes

- b22a45f: A product in a list has a highest price too: `ProductSummary.priceTo`, above `priceFrom` only when its variants' prices differ, so a card can say "vanaf" only then. An older Commercus leaves it out. Hidden products are in no list; `product(slug)` gives them as any other.

## 0.6.0

### Minor Changes

- 361d6c6: A product's 3D views: `Product.views` (per variant, or for the product as a whole) and `viewFor(product, variant)`, the chosen variant's view or else the product's. A `MODEL` is a GLB to show in its `colour`; an `ORBIT` is WebP rows of `columns` square pictures, from low to high. They replace the 360° spins: `Product.spins`, `ProductSpin` and `spinFor` are gone, as Commercus no longer has them.

## 0.5.1

### Patch Changes

- 5ba9bd5: `spinFor()` no longer fails on a product without `spins`, as a Commercus without 360° views gives it: such a product has none.

## 0.5.0

### Minor Changes

- e779bcc: A product's 360° views: `Product.spins` (frames per variant, or for the product as a whole) and `spinFor(product, variant)`, the chosen variant's view or else the product's.

## 0.4.0

### Minor Changes

- 90501d4: A variant's own image: `Variant.imageId` names one of the product's images (set in the Commercus admin, or by Printstudio's renders), and `imagesFor(product, variant)` gives the gallery with that image first. The types follow Commercus' current storefront API, so `Shop` also has `cash` and `pickup`, and `Order` its `fulfilment` and `paymentMethod`.

## 0.3.1

Follows Commercus' renamed API schemas. The storefront spec names every operation and renamed its
schemas (`CartView` is now `CartResponse`, `StorefrontProduct` `StorefrontProductResponse`, and so on);
the wire format is the same, and so are this package's exported types (`Cart`, `Product`, `Shop`,
`VariantPrice`, …), which now point at the new schemas: nothing to change in a shop. The publish bin
takes its request and response types from Commercus' `api/publish.yaml` instead of hand-written ones.

## 0.3.0

Breaking: the storefront API is on the shop's own domain, and Commercus publishes the site there.
0.2.0 was never published: this release is the whole step from 0.1.

### The storefront API on the shop's own domain

- `createStorefront({ origin?, storage?, fetch? })` calls `${origin ?? ""}/api/v1/storefront/...`
  and sends no `X-Shop-Key`; `apiBase` and `shopKey` are gone. In the browser, `createStorefront()`
  is all it takes; at build time, `createStorefront({ origin: process.env.SITE_URL, storage: null })`.
- The cart is kept in localStorage under `commercus-cart`: visitors start with an empty cart once.
- `invoiceUrl(id, token)`: a plain link to the invoice.
- `StorefrontError` carries the problem document's `code` next to `detail`, and has `rateLimited`;
  `add()` starts a new cart when the old one was checked out meanwhile.
- The web components need no `commercus:api` or `commercus:key` meta tags.
- New: `@commercus/storefront/astro`, an Astro integration whose dev server passes `/api` on to the
  shop at `COMMERCUS_SHOP_URL`, else `SITE_URL`.

### Publishing the site

- New: the `commercus-storefront` bin (Node 20 or later). `commercus-storefront publish dist`
  publishes a built site to Commercus from a GitHub Actions job with `id-token: write`: no key or
  secret, the job's OIDC token names the repository and so the shop.
- It checks the build against Commercus' rules first (a root `index.html`, at most 10,000 files,
  25 MB a file and 250 MB in all, clean NFC paths, the extension allowlist), sends the manifest,
  uploads only the files Commercus lacks to presigned URLs, six at a time with retries, and waits
  until the release is live. The outcome goes to the job summary. A build that is live already is
  not published again.
- `--dry-run` checks a build anywhere, without publishing. `report-failure` tells Commercus a build
  failed, for an `if: failure()` step.
- `COMMERCUS_PUBLISH_URL` (default `https://api.commercus.nl/api/v1/publish`) and
  `COMMERCUS_PUBLISH_AUDIENCE` (default its origin) point it elsewhere; `SITE_URL` is the shop's
  address; a `build_id` workflow input ties the release to the rebuild Commercus asked for.

## 0.1.2

- Published with provenance. No changes to the code.

## 0.1.1

- Published from GitHub Actions with npm trusted publishing, with provenance. No changes to the code.

## 0.1.0

- The first release: the storefront client (catalogue, prices, cart, hosted checkout, orders and
  invoices), Preact and React hooks, and web components.
