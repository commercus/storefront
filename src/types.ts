import type { components } from "./generated/storefront.js";

type Schemas = components["schemas"];

/** The shop whose domain the API is asked on. */
export type Shop = Schemas["StorefrontShopResponse"];
/** A product in a list: lowest price, first image, categories. */
export type ProductSummary = Schemas["StorefrontProductSummaryResponse"];
/** A product with its options, variants and images. */
export type Product = Schemas["StorefrontProductResponse"];
export type Variant = Schemas["StorefrontVariantResponse"];
export type ProductOption = Schemas["OptionResponse"];
export type ProductImage = Schemas["ImageResponse"];
/** A 360° view: frames to turn through, for one variant (`variantId`) or the product as a whole (null). */
export type ProductSpin = Schemas["SpinResponse"];
export type ProductView = Schemas["ViewResponse"];
export type ProductViewFile = Schemas["ViewFileResponse"];
export type Category = Schemas["StorefrontCategoryResponse"];
/** Today's price and stock of a variant. */
export type VariantPrice = Schemas["VariantPriceResponse"];
/** The visitor's cart, priced from today's catalogue. */
export type Cart = Schemas["CartResponse"];
export type CartLine = Schemas["CartLineResponse"];
/** An order as its buyer sees it on the thank-you page. */
export type Order = Schemas["BuyerOrderResponse"];
export type OrderLine = Schemas["OrderLineResponse"];
