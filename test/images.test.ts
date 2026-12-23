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
  const ids = (p: Product, v?: Variant) => imagesFor(p, v).map((i) => i.id);

  it("is the variant's own image, then those of no variant, without the other variants'", () => {
    expect(ids(product, product.variants[0])).toEqual(["wit", "grijs"]);
    expect(ids(product, product.variants[1])).toEqual(["zwart", "grijs"]);
  });

  it("is the images of no variant for a variant without an image of its own", () => {
    expect(ids(product, product.variants[2])).toEqual(["grijs"]);
    expect(ids(product, variant("x", "gone"))).toEqual(["grijs"]);
  });

  it("keeps an image that several variants share, such as one colour in two sizes", () => {
    const sizes = { ...product, variants: [variant("s", "wit"), variant("m", "wit"), variant("zwart", "zwart")] };
    expect(ids(sizes, sizes.variants[1])).toEqual(["wit", "grijs"]);
  });

  it("is all images without a variant, or when nothing else is left", () => {
    expect(ids(product)).toEqual(["wit", "zwart", "grijs"]);
    const every = { ...product, images: [image("wit"), image("zwart")] };
    expect(ids(every, every.variants[2])).toEqual(["wit", "zwart"]);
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

  it("comes with its still, when the API gives one", () => {
    const still = image("still");
    const withStill = { ...product, views: [{ ...model(null, null), still }] } as unknown as Product;
    expect(viewFor(withStill, withStill.variants[0])?.still?.url).toBe(still.url);
    expect(imagesFor({ ...withStill, images: [] }, withStill.variants[0])).toEqual([]);
    expect(viewFor(shown)?.still).toBeUndefined();
  });

  it("is none for a product from an API without views, or without any", () => {
    const { views: _, ...older } = product as Product & { views: unknown };
    expect(viewFor(older as unknown as Product, product.variants[0])).toBeUndefined();
    expect(viewFor(product, product.variants[0])).toBeUndefined();
  });
});
