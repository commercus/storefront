import type { Product, ProductImage, ProductView, Variant } from "./types.js";

/**
 * A product's images for a gallery: the chosen [variant]'s own image first (its `imageId`, set in the
 * Commercus admin), then those of no variant in particular, in the product's order. The other
 * variants' images are left out: they show what was not chosen. All of the product's images without a
 * variant, or when that would leave none.
 */
export function imagesFor(product: Product, variant?: Variant | null): ProductImage[] {
  if (!variant) return product.images;
  const own = product.images.find((image) => image.id === variant.imageId);
  const ofVariants = new Set(product.variants.map((v) => v.imageId));
  const shared = product.images.filter((image) => !ofVariants.has(image.id));
  const images = own ? [own, ...shared] : shared;
  return images.length > 0 ? images : product.images;
}

/**
 * The 3D view to show for the chosen [variant]: its own (the model in its colour, say), else the
 * product's, else none. A `MODEL` has one file, a GLB, to show in its `colour` or, without one, the
 * model's own; an `ORBIT` has a WebP file per row, from low to high, each `columns` square pictures
 * side by side. A product from a Commercus without 3D views (or a page built before them) has none.
 */
export function viewFor(product: Product, variant?: Variant | null): ProductView | undefined {
  // The type says `views` is always there; an older API, or a page built before it, leaves it out.
  const views = (product.views as ProductView[] | undefined) ?? [];
  const own = variant ? views.find((view) => view.variantId === variant.id) : undefined;
  return own ?? views.find((view) => !view.variantId);
}
