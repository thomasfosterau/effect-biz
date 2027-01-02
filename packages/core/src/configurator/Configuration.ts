/**
 * A configuration: what was chosen about a product, the variant of it that
 * is sold and stocked as that, and how the variant is made.
 *
 * See {@link Input} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Quote from "../catalogue/Quote.js";
import * as Id from "../Id.js";
import * as BillOfMaterials from "../manufacturing/BillOfMaterials.js";
import * as Routing from "../manufacturing/Routing.js";
import * as Tenancy from "../Tenancy.js";
import * as Choice from "./Choice.js";
import * as ConfigurableProduct from "./ConfigurableProduct.js";

/** The kind of entity a configuration is: what errors, events and policies name. */
export const ENTITY = "Configuration";

/** The id of a configuration. */
export const ConfigurationId = Id.make("ConfigurationId");

/** The id of a configuration. */
export type ConfigurationId = typeof ConfigurationId.Type;

/** A SHA-256, in lower-case hex. */
export const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

/** A SHA-256, in lower-case hex. */
export type Hash = typeof Hash.Type;

/** What a company's configurable product was configured as. Choosing the same again gives the same one. */
export class Configuration extends Schema.Class<Configuration, { readonly brand: unique symbol }>(
  "@effect-biz/configurator/Configuration/Configuration",
)({
  /** Its id. */
  id: ConfigurationId,
  /** The company that sells and makes it. */
  companyId: Tenancy.CompanyId,
  /** How the product was configured. */
  configurableProductId: ConfigurableProduct.ConfigurableProductId,
  /** The product. */
  productId: Product.ProductId,
  /** The variant of it that is this configuration, for lines of quotations and orders. */
  variantId: Product.VariantId,
  /** What was chosen in every group. */
  choices: Choice.Choices,
  /** What choices are told apart by: the SHA-256 of what was chosen. */
  hash: Hash,
  /** What was chosen, in words: `"Width 1800 mm, Top Oak"`. */
  description: Schema.Trimmed.check(Schema.isNonEmpty()),
  /** The bill of materials it is made by; `None` until there is one, or when it is made from nothing. */
  billOfMaterialsId: Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterialsId),
  /** The routing it is made by; `None` until there is one, or when it takes no work. */
  routingId: Schema.OptionFromNullOr(Routing.RoutingId),
  /** The SHA-256 of the materials and the work that those two are of; `None` until they are there. */
  recipeHash: Schema.OptionFromNullOr(Hash),
  /** Who created and last changed it, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What to price a configuration for, at the current company's prices. */
export const PricingInput = Schema.Struct({
  ...Struct.omit(Quote.Request.fields, ["lines", "on"]),
  /** The day to price on: today, in the company's time zone, unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
  /** How many, in any unit the product converts: one of its base unit unless given. */
  quantity: Schema.optionalKey(Quote.LineRequest.fields.quantity),
});

/** What to price a configuration for. */
export type PricingInput = typeof PricingInput.Type;

/**
 * What is chosen about a product.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect";
 * import * as Configuration from "@thomasfosterau/effect-biz/configurator/Configuration";
 *
 * const decoded = Schema.decodeUnknownOption(Configuration.Input)({
 *   productId: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 *   choices: [{ group: "width", value: "1800" }],
 *   pricing: { currency: "AUD" },
 * });
 * console.log(Option.isSome(decoded)); // true
 * ```
 */
export const Input = Schema.Struct({
  /** The product. */
  productId: Product.ProductId,
  /** What is chosen; a group that is left out has its default. */
  choices: Choice.Choices,
  /** What to price it for: it is not priced unless given. */
  pricing: Schema.optionalKey(PricingInput),
});

/** What is chosen about a product. */
export type Input = typeof Input.Type;

/** A configuration, with what it costs and how it is made. */
export const Configured = Schema.Struct({
  /** The configuration. */
  configuration: Configuration,
  /** What one of the product's base unit is made from. */
  billOfMaterials: Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterials),
  /** The work of making one. */
  routing: Schema.OptionFromNullOr(Routing.Routing),
  /** What it costs and why, when that was asked for. */
  quote: Schema.OptionFromNullOr(Quote.Quote),
});

/** A configuration, with what it costs and how it is made. */
export type Configured = typeof Configured.Type;
