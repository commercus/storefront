---
"@commercus/storefront": minor
---

A variant's own image: `Variant.imageId` names one of the product's images (set in the Commercus admin, or by Printstudio's renders), and `imagesFor(product, variant)` gives the gallery with that image first. The types follow Commercus' current storefront API, so `Shop` also has `cash` and `pickup`, and `Order` its `fulfilment` and `paymentMethod`.
