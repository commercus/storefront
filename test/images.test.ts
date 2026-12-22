import { describe, expect, it } from "vitest";
import { imagesFor, type Product, type Variant, viewFor } from "../src/index.js";

const image = (id: string) => ({ id, url: `https://cdn.test/${id}.webp`, width: 2000, height: 2000, alt: id });
const variant = (id: string, imageId?: string) =>
  ({ id, sku: id, title: id, optionValues: [id], priceGross: 10, available: true, stock: null, imageId }) as unknown as Variant;
const product = {
  slug: "vaas",
  title: "Vaas",
  images: [image("wit"), image("zwart"), image("grijs")],
  variants: [variant("wit", "wit"), variant("zwart", "zwart"), variant("grijs")],
  views: [],
} as unknown as Product;

describe("a product's images for a variant", () => {
  it("puts the chosen variant's own image first, the others in order", () => {
    expect(imagesFor(product, product.variants[1]).map((i) => i.id)).toEqual(["zwart", "wit", "grijs"]);
  });

  it("keeps the product's order without a variant, or one without an image of its own", () => {
    expect(imagesFor(product).map((i) => i.id)).toEqual(["wit", "zwart", "grijs"]);
    expect(imagesFor(product, product.variants[2]).map((i) => i.id)).toEqual(["wit", "zwart", "grijs"]);
    expect(imagesFor(product, variant("x", "gone")).map((i) => i.id)).toEqual(["wit", "zwart", "grijs"]);
  });
});

describe("a product's 3D view for a variant", () => {
  const model = (variantId: string | null, colour: string | null) => ({
    variantId,
    kind: "MODEL",
    colour,
    columns: null,
    files: [{ id: "glb", url: "https://cdn.test/vaas.glb", contentType: "model/gltf-binary", width: 0, height: 0 }],
  });
  const shown = { ...product, views: [model("zwart", "#000000"), model(null, null)] } as unknown as Product;

  it("is the variant's own, else the product's", () => {
    expect(viewFor(shown, shown.variants[1])?.colour).toBe("#000000");
    expect(viewFor(shown, shown.variants[0])?.variantId).toBeNull();
    expect(viewFor(shown)?.variantId).toBeNull();
  });

  it("is none for a product from an API without views, or without any", () => {
    const { views: _, ...older } = product as Product & { views: unknown };
    expect(viewFor(older as unknown as Product, product.variants[0])).toBeUndefined();
    expect(viewFor(product, product.variants[0])).toBeUndefined();
  });
});
