---
"@commercus/storefront": patch
---

Follow Commercus' renamed API schemas. The storefront spec names its operations and schemas anew
(`CartView` is now `CartResponse`, `StorefrontProduct` is `StorefrontProductResponse`, and so on);
the wire format is the same, and so are this package's exported types (`Cart`, `Product`, …), which
only point at the new schemas. The publish bin now takes its request and response types from
Commercus' `api/publish.yaml` instead of hand-written ones.
