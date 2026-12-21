import type { Product, ProductImage, ProductSpin, Variant } from "./types.js";

/**
 * A product's images for a gallery, the chosen [variant]'s own image first (its `imageId`, set in the
 * Commercus admin), then the others in the product's order. Without a variant, or one without an
 * image of its own, the product's images as they are.
 */
export function imagesFor(product: Product, variant?: Variant | null): ProductImage[] {
  const own = variant?.imageId ? product.images.find((image) => image.id === variant.imageId) : undefined;
  return own ? [own, ...product.images.filter((image) => image !== own)] : product.images;
}

/**
 * The 360° view to show for the chosen [variant]: its own (made per colour, say), else the product's,
 * else none. Its `frames` are in the order the view turns through them. A product from a Commercus
 * without 360° views (or a page built before them) has no `spins`: it has none.
 */
export function spinFor(product: Product, variant?: Variant | null): ProductSpin | undefined {
  // The type says `spins` is always there; an older API, or a page built before it, leaves it out.
  const spins = (product.spins as ProductSpin[] | undefined) ?? [];
  const own = variant ? spins.find((spin) => spin.variantId === variant.id) : undefined;
  return own ?? spins.find((spin) => !spin.variantId);
}
