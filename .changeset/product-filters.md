---
"@commercus/storefront": minor
---

Filters for a list of products, and specifications for a product. `facetsFor(products, selection)` gives the filters that help for a list: the price and numbers as a range, properties and options as values with counts. `filterProducts(products, selection)` applies them (a variant's colour, size and price must come together in one variant), and `selectionFrom` and `selectionTo` keep the selection in the page's address. `specsFor(product, variant)` lists a product's properties and the chosen variant's options, and `formatNumber` writes a number with its unit. The types have `properties` on a product, and `properties`, `options` and `variants` on a product in a list; with an older Commercus there is a price filter only.
