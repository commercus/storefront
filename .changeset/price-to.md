---
"@commercus/storefront": minor
---

A product in a list has a highest price too: `ProductSummary.priceTo`, above `priceFrom` only when its variants' prices differ, so a card can say "vanaf" only then. An older Commercus leaves it out. Hidden products are in no list; `product(slug)` gives them as any other.
