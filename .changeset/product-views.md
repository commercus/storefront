---
"@commercus/storefront": minor
---

A product's 3D views: `Product.views` (per variant, or for the product as a whole) and `viewFor(product, variant)`, the chosen variant's view or else the product's. A `MODEL` is a GLB to show in its `colour`; an `ORBIT` is WebP rows of `columns` square pictures, from low to high. They replace the 360° spins: `Product.spins`, `ProductSpin` and `spinFor` are gone, as Commercus no longer has them.
