import type { Product, ProductSummary, Variant } from "./types.js";

/** What a visitor filters a list on, by facet key: texts (one of them will do), or a range. */
export type Selection = Record<string, string[] | Range>;

/** From `min` to `max`, both included; one left out is no limit. */
export interface Range {
  min?: number;
  max?: number;
}

/** A filter with checkboxes: a TEXT property, or an option. */
export interface TextFacet {
  kind: "TEXT";
  /** Its name in a [Selection] and in the page's address. */
  key: string;
  name: string;
  values: TextFacetValue[];
}

export interface TextFacetValue {
  /** As it goes in a [Selection]. */
  value: string;
  /** As most products spell it. */
  label: string;
  /** The products it would leave, with what is chosen in the other filters. */
  count: number;
  selected: boolean;
}

/** A filter with a range: the price (in euros, VAT included), or a NUMBER property. */
export interface RangeFacet {
  kind: "PRICE" | "NUMBER";
  key: string;
  /** `Prijs` for the price. */
  name: string;
  /** What a NUMBER is in, if anything; none for the price. */
  unit?: string;
  /** The lowest and highest in the list. */
  min: number;
  max: number;
  /** What is chosen; left out where it is not limited. */
  selected: Range;
}

export type Facet = TextFacet | RangeFacet;

/** A line of a product's specifications. */
export interface Spec {
  name: string;
  value: string;
}

/** What a product, or one of its variants, has under one name. */
type Values = Map<string, { texts: string[]; numbers: number[] }>;

/** One thing to buy: a variant with its product's properties, and what it costs. */
interface Item {
  values: Values;
  /** The same twice, except for a product of an API without variants in its list. */
  price: { min: number; max: number };
}

interface Attribute {
  key: string;
  name: string;
  kind: "TEXT" | "NUMBER";
  unit?: string;
}

const PRICE = "prijs";

const collator = new Intl.Collator("nl", { numeric: true, sensitivity: "base" });
const fold = (text: string) => text.trim().toLowerCase();

// The types say these fields are always there; an older API, or a page built before them, leaves them out.
const propertiesOf = (product: Product | ProductSummary) => (product.properties as Product["properties"] | undefined) ?? [];
const optionsOf = (product: Product | ProductSummary) => (product.options as Product["options"] | undefined) ?? [];
const variantsOf = (product: ProductSummary) => (product.variants as ProductSummary["variants"] | undefined) ?? [];

/** The spelling most of `texts` have; of a tie, the first. */
function mostUsed(texts: string[]): string {
  const counts = new Map<string, number>();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return [...counts].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** An option's value as a number in `unit`: `1,5 liter`, `1.000` (a thousand) or just `2`; else nothing. */
function numberIn(text: string, unit: string | undefined): number | undefined {
  const match = /^(-?\d+(?:\.\d{3})*(?:,\d+)?|-?\d+\.\d+)\s*(\D*)$/.exec(text.trim());
  if (!match) return undefined;
  if (match[2] && fold(match[2]) !== fold(unit ?? "")) return undefined;
  const digits = match[1]!;
  const plain = /^-?\d+(\.\d{3})+(,|$)/.test(digits) || digits.includes(",") ? digits.replaceAll(".", "").replace(",", ".") : digits;
  return Number(plain);
}

/** The properties and options in the list, by name: the properties in the shop's order, then the other options. */
function attributesOf(products: ProductSummary[]): Attribute[] {
  const properties = new Map<string, { name: string; kind: "TEXT" | "NUMBER"; unit?: string; position: number }>();
  const options = new Map<string, string[]>();
  for (const product of products) {
    for (const p of propertiesOf(product)) {
      properties.set(fold(p.name), { name: p.name, kind: p.kind, unit: p.unit ?? undefined, position: p.position });
    }
    for (const o of optionsOf(product)) options.set(fold(o.name), [...(options.get(fold(o.name)) ?? []), o.name.trim()]);
  }
  const named: Omit<Attribute, "key">[] = [
    ...[...properties.values()].sort((a, b) => a.position - b.position || collator.compare(a.name, b.name)),
    ...[...options]
      .filter(([name]) => !properties.has(name))
      .map(([, spellings]) => ({ name: mostUsed(spellings), kind: "TEXT" as const }))
      .sort((a, b) => collator.compare(a.name, b.name)),
  ];
  const taken = new Set([PRICE]);
  return named.map(({ name, kind, unit }) => {
    const slug =
      name
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "filter";
    let key = slug;
    for (let n = 2; taken.has(key); n++) key = `${slug}-${n}`;
    taken.add(key);
    return { key, name, kind, unit };
  });
}

function itemsOf(product: ProductSummary, attributes: Attribute[]): Item[] {
  const byName = new Map(attributes.map((a) => [fold(a.name), a]));
  const shared: Values = new Map();
  for (const p of propertiesOf(product)) {
    const key = byName.get(fold(p.name))!.key;
    shared.set(key, { texts: p.values.map((v) => v.trim()), numbers: p.number == null ? [] : [p.number] });
  }
  const options = optionsOf(product).map((o) => byName.get(fold(o.name))!);
  const variants = variantsOf(product);
  if (variants.length === 0) return [{ values: shared, price: { min: product.priceFrom, max: product.priceTo ?? product.priceFrom } }];
  return variants.map((variant) => {
    const values = new Map(shared);
    options.forEach((attribute, i) => {
      const text = variant.optionValues[i];
      if (text === undefined) return;
      const number = attribute.kind === "NUMBER" ? numberIn(text, attribute.unit) : undefined;
      values.set(attribute.key, { texts: attribute.kind === "TEXT" ? [text.trim()] : [], numbers: number === undefined ? [] : [number] });
    });
    return { values, price: { min: variant.priceGross, max: variant.priceGross } };
  });
}

const within = (low: number, high: number, range: Range) => high >= (range.min ?? -Infinity) && low <= (range.max ?? Infinity);

function matches(item: Item, selection: Selection): boolean {
  return Object.entries(selection).every(([key, chosen]) => {
    if (Array.isArray(chosen)) {
      if (chosen.length === 0) return true;
      const wanted = new Set(chosen.map(fold));
      return item.values.get(key)?.texts.some((text) => wanted.has(fold(text))) ?? false;
    }
    if (chosen.min === undefined && chosen.max === undefined) return true;
    if (key === PRICE) return within(item.price.min, item.price.max, chosen);
    return item.values.get(key)?.numbers.some((n) => within(n, n, chosen)) ?? false;
  });
}

/**
 * The products that have everything in [selection]: one of the values chosen in each filter, and a price and
 * numbers within the ranges. What a variant has must come together in one variant for sale: "rood" and "L"
 * is not a product with a red S and a blue L, and "rood" up to € 20 looks at what the red one costs.
 */
export function filterProducts(products: ProductSummary[], selection: Selection): ProductSummary[] {
  const attributes = attributesOf(products);
  return products.filter((product) => itemsOf(product, attributes).some((item) => matches(item, selection)));
}

/**
 * The filters for a list of products: the price, then the shop's properties in its order, then the options
 * that are no property. Give it the whole list, not the filtered one. Only filters that help are there: a
 * range with two different numbers at least, or two values of which one is of two products at least.
 * Names and values that differ only in case are the same. An older API gives a filter on price only.
 */
export function facetsFor(products: ProductSummary[], selection: Selection = {}): Facet[] {
  const attributes = attributesOf(products);
  const items = products.map((product) => itemsOf(product, attributes));
  const rangeOf = (key: string): Range => {
    const chosen = selection[key];
    return chosen && !Array.isArray(chosen) ? chosen : {};
  };
  const range = (facet: Pick<RangeFacet, "kind" | "key" | "name" | "unit">, numbers: number[]): RangeFacet[] => {
    const min = numbers.reduce((a, b) => Math.min(a, b), Infinity);
    const max = numbers.reduce((a, b) => Math.max(a, b), -Infinity);
    return min < max ? [{ ...facet, min, max, selected: rangeOf(facet.key) }] : [];
  };

  const price = range(
    { kind: "PRICE", key: PRICE, name: "Prijs" },
    items.flat().flatMap((item) => [item.price.min, item.price.max]),
  );
  return [
    ...price,
    ...attributes.flatMap(({ key, name, kind, unit }): Facet[] => {
      if (kind === "NUMBER") {
        return range(
          { kind, key, name, unit },
          items.flat().flatMap((item) => item.values.get(key)?.numbers ?? []),
        );
      }
      const others = Object.fromEntries(Object.entries(selection).filter(([other]) => other !== key));
      const spellings = new Map<string, string[]>();
      const total = new Map<string, number>();
      const left = new Map<string, number>();
      for (const product of items) {
        const all = new Map<string, string>();
        const matching = new Set<string>();
        for (const item of product) {
          const fits = matches(item, others);
          for (const text of item.values.get(key)?.texts ?? []) {
            if (!all.has(fold(text))) all.set(fold(text), text);
            if (fits) matching.add(fold(text));
          }
        }
        for (const [value, text] of all) {
          spellings.set(value, [...(spellings.get(value) ?? []), text]);
          total.set(value, (total.get(value) ?? 0) + 1);
        }
        for (const value of matching) left.set(value, (left.get(value) ?? 0) + 1);
      }
      if (total.size < 2 || ![...total.values()].some((n) => n > 1)) return [];
      const chosen = selection[key];
      const selected = new Set(Array.isArray(chosen) ? chosen.map(fold) : []);
      const values = [...spellings]
        .map(([value, texts]) => ({ value, label: mostUsed(texts), count: left.get(value) ?? 0, selected: selected.has(value) }))
        .sort((a, b) => collator.compare(a.label, b.label));
      return [{ kind: "TEXT", key, name, values }];
    }),
  ];
}

/**
 * The selection in a page's address (`?kleur=goud&kleur=zilver&prijs=10..25`), for these products. What is no
 * filter of theirs (any more) is left out, so nothing is filtered on that the visitor cannot see.
 */
export function selectionFrom(params: URLSearchParams, products: ProductSummary[]): Selection {
  const selection: Selection = {};
  for (const facet of facetsFor(products)) {
    const given = params.getAll(facet.key);
    if (facet.kind === "TEXT") {
      const wanted = new Set(given.map(fold));
      const values = facet.values.map((v) => v.value).filter((value) => wanted.has(value));
      if (values.length > 0) selection[facet.key] = values;
      continue;
    }
    const match = /^(-?\d+(?:\.\d+)?)?\.\.(-?\d+(?:\.\d+)?)?$/.exec(given[0] ?? "");
    // A limit at or past the end of the list is none.
    const min = match?.[1] !== undefined && Number(match[1]) > facet.min ? Number(match[1]) : undefined;
    const max = match?.[2] !== undefined && Number(match[2]) < facet.max ? Number(match[2]) : undefined;
    if (min !== undefined || max !== undefined) selection[facet.key] = { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
  }
  return selection;
}

/** [params] with [selection] in it, instead of the filters it had; what is no filter of [products] stays. */
export function selectionTo(selection: Selection, products: ProductSummary[], params = new URLSearchParams()): URLSearchParams {
  const result = new URLSearchParams(params);
  for (const { key } of facetsFor(products)) result.delete(key);
  for (const [key, chosen] of Object.entries(selection)) {
    result.delete(key);
    if (Array.isArray(chosen)) chosen.forEach((value) => result.append(key, value));
    else if (chosen.min !== undefined || chosen.max !== undefined) result.set(key, `${chosen.min ?? ""}..${chosen.max ?? ""}`);
  }
  return result;
}

/** A number as a Dutch reader writes it, with its unit: `1,5 liter`. */
export function formatNumber(number: number, unit?: string | null, locale = "nl-NL"): string {
  const text = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(number);
  return unit ? `${text} ${unit}` : text;
}

/**
 * A product's specifications: its properties in the shop's order, then its options with the value of the
 * chosen [variant] (all their values without one).
 */
export function specsFor(product: Product, variant?: Variant | null): Spec[] {
  return [
    ...propertiesOf(product).map((p) => ({
      name: p.name,
      value: p.number == null ? p.values.join(", ") : formatNumber(p.number, p.unit),
    })),
    ...optionsOf(product).map((o, i) => ({ name: o.name, value: variant?.optionValues[i] ?? o.values.join(", ") })),
  ];
}
