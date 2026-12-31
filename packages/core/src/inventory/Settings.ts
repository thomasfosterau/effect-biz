/**
 * How a company keeps its stock: what happens when more leaves than there is,
 * whether expired stock may be shipped, how stock is valued, and which
 * adjustments need approval.
 *
 * Nothing is valued until the company has chosen a method: a move that would
 * change what stock is worth is refused.
 *
 * See {@link Settings} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Category from "../catalogue/Category.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";

/** The entity kind of a company's settings in events, errors and policies. */
export const ENTITY = "InventorySettings";

/** The id of a company's settings. */
export const SettingsId = Id.make("InventorySettingsId");

/** The id of a company's settings. */
export type SettingsId = typeof SettingsId.Type;

/**
 * How stock is valued: `fifo` by what the oldest of it cost, `average` by the
 * moving weighted average, and `standard` by a cost set beforehand.
 */
export const Method = Schema.Literals(["fifo", "average", "standard"]);

/** How stock is valued. */
export type Method = typeof Method.Type;

/** The method of a company, and of the categories that have another. */
export const Valuation = Schema.Struct({
  /** The method of everything else. */
  method: Method,
  /** The method of what is in a category, by the category's id. */
  categories: Schema.Record(Category.CategoryId, Method),
});

/** The method of a company. */
export type Valuation = typeof Valuation.Type;

/** What happens to what a rule is about. */
export const Rule = Schema.Literals(["refuse", "allow"]);

/** What happens to what a rule is about. */
export type Rule = typeof Rule.Type;

const rules = {
  /** What happens when more would leave a location than is there. */
  negativeStock: Rule,
  /** What happens when an expired lot would be promised or shipped. */
  expiredStock: Rule,
};

/**
 * How a company keeps its stock.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
 *
 * console.log(Schema.is(Settings.Method)("fifo")); // true
 * ```
 */
export class Settings extends Schema.Class<Settings, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Settings/Settings",
)({
  /** Its id. */
  id: SettingsId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  ...rules,
  /** How its stock is valued; `None` until it has chosen. */
  valuation: Schema.OptionFromNullOr(Valuation),
  /** What an adjustment may change the worth of stock by without approval; any amount when `None`. */
  approveAbove: Schema.OptionFromNullOr(Money.Money),
  /** Each time how its stock is valued was changed after it was in use, and why. */
  revaluations: Schema.Array(
    Schema.Struct({
      /** When. */
      at: Schema.DateTimeUtcFromString,
      /** The id of who did it. */
      by: Schema.String,
      /** Why. */
      reason: Schema.String,
      /** How it was valued before. */
      from: Valuation,
      /** How it was from then on. */
      to: Valuation,
    }),
  ),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What the rest of the module asks of a company's settings. */
export type Rules = Pick<Settings, "negativeStock" | "expiredStock" | "valuation" | "approveAbove">;

/** The rules of a company that has set none. */
export const unset: Rules = {
  negativeStock: "refuse",
  expiredStock: "refuse",
  valuation: Option.none(),
  approveAbove: Option.none(),
};

/** What to set; what is left out stays as it is. */
export const ConfigureInput = Schema.Struct({
  /** What happens when more would leave a location than is there. */
  negativeStock: Schema.optionalKey(Rule),
  /** What happens when an expired lot would be promised or shipped. */
  expiredStock: Schema.optionalKey(Rule),
  /** How stock is valued. It is set once; after that a revaluation changes it. */
  valuation: Schema.optionalKey(
    Schema.Struct({
      method: Method,
      categories: Schema.optionalKey(Schema.Record(Category.CategoryId, Method)),
    }),
  ),
  /** What an adjustment may change the worth of stock by without approval. */
  approveAbove: Schema.optionalKey(Schema.OptionFromNullOr(Money.Money)),
});

/** What to set. */
export type ConfigureInput = typeof ConfigureInput.Type;

/** The method for what is in a category, once the company has chosen. */
export const methodFor = (
  { valuation }: Pick<Settings, "valuation">,
  categoryId: Option.Option<Category.CategoryId>,
): Option.Option<Method> =>
  Option.map(valuation, ({ method, categories }) =>
    Option.getOrElse(
      Option.flatMap(categoryId, (id) => Record.get(categories, id)),
      () => method,
    ),
  );
