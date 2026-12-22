import { describe, expect, it } from "vitest";
import {
  facetsFor,
  filterProducts,
  type Product,
  type ProductSummary,
  type Selection,
  selectionFrom,
  selectionTo,
  specsFor,
} from "../src/index.js";

type Property = ProductSummary["properties"][number];
const text = (name: string, position: number, ...values: string[]) => ({ name, position, kind: "TEXT", values }) as Property;
const number = (name: string, position: number, n: number, unit?: string) =>
  ({ name, position, kind: "NUMBER", unit, values: [], number: n }) as Property;

/** A product in a list; [variants] as `[price, ...option values]`. */
function product(slug: string, options: string[], variants: [number, ...string[]][], ...properties: Property[]): ProductSummary {
  const prices = variants.map(([price]) => price);
  return {
    id: slug,
    slug,
    title: slug,
    priceFrom: Math.min(...prices),
    priceTo: Math.max(...prices),
    categories: [],
    available: true,
    properties,
    options: options.map((name, i) => ({ name, values: [...new Set(variants.map((v) => v[i + 1] as string))] })),
    variants: variants.map(([priceGross, ...optionValues]) => ({ priceGross, optionValues })),
  } as unknown as ProductSummary;
}

const shop = [
  product("shirt", ["Kleur", "Maat"], [[15, "Rood", "S"], [25, "Blauw", "L"]]),
  product("beeld", ["kleur"], [[30, "Goud"], [20, "rood"]], text("Schaal", 1, "1:12")),
  product("huis", [], [[40]], text("Schaal", 1, "1:12", "1:6"), text("Kleur", 2, "goud")),
  product("vaas", [], [[10]], number("Inhoud", 0, 1.5, "liter")),
  product("pot", ["Inhoud"], [[12, "2 liter"], [14, "2,5 Liter"], [16, "groot"]]),
];
const slugs = (selection: Selection, products = shop) => filterProducts(products, selection).map((p) => p.slug);
const facet = (key: string, selection?: Selection, products = shop) => facetsFor(products, selection).find((f) => f.key === key);

describe("filterProducts", () => {
  it("takes one of a filter's values, and every filter", () => {
    expect(slugs({})).toHaveLength(5);
    expect(slugs({ kleur: ["rood"] })).toEqual(["shirt", "beeld"]);
    expect(slugs({ kleur: ["blauw", "goud"] })).toEqual(["shirt", "beeld", "huis"]);
    expect(slugs({ kleur: ["goud"], schaal: ["1:6"] })).toEqual(["huis"]);
    expect(slugs({ kleur: [], prijs: {} })).toHaveLength(5);
  });

  it("wants a variant's values and price together in one variant", () => {
    expect(slugs({ kleur: ["rood"], maat: ["l"] })).toEqual([]);
    expect(slugs({ kleur: ["blauw"], maat: ["l"] })).toEqual(["shirt"]);
    expect(slugs({ kleur: ["blauw"], prijs: { max: 20 } })).toEqual([]);
    expect(slugs({ kleur: ["rood"], prijs: { max: 20 } })).toEqual(["shirt", "beeld"]);
  });

  it("finds a number of a property, and of an option with its name", () => {
    expect(slugs({ inhoud: { min: 1.5, max: 2 } })).toEqual(["vaas", "pot"]);
    expect(slugs({ inhoud: { min: 2.5 } })).toEqual(["pot"]);
  });

  it("filters on price with an API that has nothing else", () => {
    const { properties: _p, options: _o, variants: _v, ...old } = shop[0]!;
    const older = [old as ProductSummary, { ...old, slug: "b", priceFrom: 50, priceTo: 60 } as ProductSummary];
    expect(facetsFor(older).map((f) => f.key)).toEqual(["prijs"]);
    expect(slugs({ prijs: { min: 20, max: 22 } }, older)).toEqual(["shirt"]);
    expect(specsFor({ title: "x" } as Product)).toEqual([]);
  });
});

describe("facetsFor", () => {
  it("has the price, the properties in the shop's order, and only filters that help", () => {
    // Maat has no value of two products.
    expect(facetsFor(shop).map((f) => [f.key, f.kind])).toEqual([
      ["prijs", "PRICE"],
      ["inhoud", "NUMBER"],
      ["schaal", "TEXT"],
      ["kleur", "TEXT"],
    ]);
    expect(facet("inhoud")).toMatchObject({ min: 1.5, max: 2.5, unit: "liter" });
    expect(facetsFor([])).toEqual([]);
    expect(facetsFor([shop[3]!, shop[3]!])).toEqual([]);
  });

  it("counts products per value with the other filters, and shows the usual spelling", () => {
    const counts = (selection?: Selection) => {
      const f = facet("kleur", selection);
      return f?.kind === "TEXT" ? Object.fromEntries(f.values.map((v) => [v.label, v.count])) : undefined;
    };
    expect(counts()).toEqual({ Blauw: 1, Goud: 2, Rood: 2 });
    expect(counts({ kleur: ["blauw"] })).toEqual({ Blauw: 1, Goud: 2, Rood: 2 });
    expect(counts({ prijs: { max: 20 } })).toEqual({ Blauw: 0, Goud: 0, Rood: 2 });
    const scale = facet("schaal", { schaal: ["1:6"] });
    expect(scale?.kind === "TEXT" && scale.values.map((v) => [v.value, v.selected])).toEqual([["1:6", true], ["1:12", false]]);
  });

  it("gives a property called Prijs a key of its own", () => {
    const products = [product("a", [], [[1]], text("Prijs", 0, "x")), product("b", [], [[2]], text("Prijs", 0, "x", "y"))];
    expect(facetsFor(products).map((f) => f.key)).toEqual(["prijs", "prijs-2"]);
    expect(slugs({ "prijs-2": ["y"] }, products)).toEqual(["b"]);
  });

  it("reads a thousand as the Dutch write it", () => {
    const sizes = [product("a", [], [[1]], number("Inhoud", 0, 250, "ml")), product("b", ["Inhoud"], [[1, "1.000 ml"], [1, "2 kg"]])];
    expect(facet("inhoud", {}, sizes)).toMatchObject({ min: 250, max: 1000 });
  });
});

describe("the selection in the address", () => {
  it("goes there and back, beside what else is there", () => {
    const selection = { kleur: ["goud", "rood"], prijs: { min: 12.5 }, inhoud: { max: 2 } };
    const params = selectionTo(selection, shop, new URLSearchParams("utm=x&kleur=blauw&schaal=1:6"));
    expect(params.get("utm")).toBe("x");
    expect(params.has("schaal")).toBe(false);
    expect(selectionFrom(new URLSearchParams(params.toString()), shop)).toEqual(selection);
    expect(selectionTo({}, shop, params).toString()).toBe("utm=x");
  });

  it("leaves out what is no filter of the list, and a limit past its end", () => {
    const from = (query: string) => selectionFrom(new URLSearchParams(query), shop);
    expect(from("kleur=paars&maat=L&vorm=rond")).toEqual({});
    expect(from("prijs=1..100")).toEqual({});
    expect(from("prijs=veel&inhoud=..")).toEqual({});
    expect(from("kleur=ROOD&prijs=..20")).toEqual({ kleur: ["rood"], prijs: { max: 20 } });
  });
});

it("specsFor lists the properties, then the chosen variant's options", () => {
  const p = shop[0] as unknown as Product;
  const vase = { ...p, properties: [number("Inhoud", 0, 1.5, "liter"), text("Materiaal", 1, "PLA", "hout")] } as Product;
  expect(specsFor(vase, vase.variants[1])).toEqual([
    { name: "Inhoud", value: "1,5 liter" },
    { name: "Materiaal", value: "PLA, hout" },
    { name: "Kleur", value: "Blauw" },
    { name: "Maat", value: "L" },
  ]);
  expect(specsFor(vase).at(-1)).toEqual({ name: "Maat", value: "S, L" });
});
