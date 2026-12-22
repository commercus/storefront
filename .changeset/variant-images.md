---
"@commercus/storefront": minor
---

`imagesFor(product, variant)` leaves out the other variants' images: the gallery is the chosen variant's own image, then the images of no variant in particular. Without a variant, or when nothing would be left, it is all of the product's images, as before.
