import type { Product, ProductImage, Variant } from "./types.js";

/**
 * A product's images for a gallery, the chosen [variant]'s own image first (its `imageId`, set in the
 * Commercus admin), then the others in the product's order. Without a variant, or one without an
 * image of its own, the product's images as they are.
 */
export function imagesFor(product: Product, variant?: Variant | null): ProductImage[] {
  const own = variant?.imageId ? product.images.find((image) => image.id === variant.imageId) : undefined;
  return own ? [own, ...product.images.filter((image) => image !== own)] : product.images;
}
