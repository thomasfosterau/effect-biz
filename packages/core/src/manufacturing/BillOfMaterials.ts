/**
 * The bill of materials: what a company makes some of a variant from. Each
 * is one revision of the recipe.
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is activated |
 * | `active` | it is retired |
 * | `obsolete` | for good |
 *
 * Everything on a draft can change. What an active one is made of never does:
 * the next revision says something else.
 *
 * See {@link inEffect} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a bill of materials is: what errors, events and policies name. */
export const ENTITY = "BillOfMaterials";

/** The id of a bill of materials: one revision of a recipe. */
export const BillOfMaterialsId = Id.make("BillOfMaterialsId");

/** The id of a bill of materials. */
export type BillOfMaterialsId = typeof BillOfMaterialsId.Type;

/** The id of one of a bill's components. A revision keeps those of the one it was made from. */
export const ComponentId = Id.make("BillComponentId");

/** The id of one of a bill's components. */
export type ComponentId = typeof ComponentId.Type;

/** The most components a bill may have, and the most by-products. */
export const maxLines = 500;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** Where a bill of materials is in its life. */
export const Status = Schema.Literals(["draft", "active", "obsolete"]);

/** Where a bill of materials is in its life. */
export type Status = typeof Status.Type;

/** Which of a variant's bills in a company it is, from 1. */
export const Revision = Schema.Int.check(Schema.isGreaterThan(0));

/** Which of a variant's bills in a company it is. */
export type Revision = typeof Revision.Type;

/** A quantity greater than zero. */
export const PositiveQuantity = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
    identifier: "MadeQuantity",
    title: "Made quantity",
    description: "A quantity greater than zero",
    expected: "a quantity greater than zero",
  }),
);

/** Something used in place of a component, and how much of it. */
export const Alternate = Schema.Struct({
  /** The variant. */
  variantId: Product.VariantId,
  /** How much of it does what the component does. */
  quantity: PositiveQuantity,
});

/** Something used in place of a component. */
export type Alternate = typeof Alternate.Type;

/** What a component says besides its id. */
const component = {
  /** What is used. */
  variantId: Product.VariantId,
  /** How much of it ends up in the bill's whole quantity. */
  quantity: PositiveQuantity,
  /** How much more than that is used up, as a percentage of it: 5 of 100 m takes 105 m. */
  scrap: Product.Fraction,
  /** Whether it is used only when somebody asks for it. */
  isOptional: Schema.Boolean,
  /** What may be used in its place, the first to turn to first. */
  alternates: Schema.Array(Alternate),
  /** The code of the operation of the routing that uses it. */
  operation: Schema.OptionFromNullOr(Text),
};

/** Something that a bill's product is made from. */
export const Component = Schema.Struct({
  /** Its id, unique in its bill. */
  id: ComponentId,
  ...component,
});

/** Something that a bill's product is made from. */
export type Component = typeof Component.Type;

/** Something else that comes of making a bill's product: offcuts, or a product in its own right. */
export const ByProduct = Schema.Struct({
  /** What comes of it. */
  variantId: Product.VariantId,
  /** How much of it comes with the bill's whole quantity. */
  quantity: PositiveQuantity,
  /** Its share of what the making costs: 0 for what is only left over, more for a co-product. */
  costShare: Product.Fraction,
});

/** Something else that comes of making a bill's product. */
export type ByProduct = typeof ByProduct.Type;

/** What a company makes some of a variant from. */
export class BillOfMaterials extends Schema.Class<
  BillOfMaterials,
  { readonly brand: unique symbol }
>("@effect-biz/manufacturing/BillOfMaterials/BillOfMaterials")({
  /** Its id. */
  id: BillOfMaterialsId,
  /** The company that makes it. */
  companyId: Tenancy.CompanyId,
  /** What is made. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** Which of the variant's bills in the company it is. */
  revision: Revision,
  /** Where it is in its life. */
  status: Status,
  /** How much of the variant its components make. */
  quantity: PositiveQuantity,
  /** Whether the variant is only ever made on the way to something else, and never put into stock. */
  isPhantom: Schema.Boolean,
  /** What it is made from. */
  components: Schema.Array(Component),
  /** What else comes of it. */
  byProducts: Schema.Array(ByProduct),
  /** A remark, such as what this revision changes. */
  note: Schema.OptionFromNullOr(Text),
  /** The first day it is in effect, once it is active. */
  validFrom: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last day it is in effect, if it has one. */
  validUntil: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

const isDistinct = (ids: ReadonlyArray<string>): boolean => Array.dedupe(ids).length === ids.length;

/** A component, as a command gives it. */
export const ComponentInput = Schema.Struct({
  /** The id of one the bill has already; a new one is given an id. */
  id: Schema.optionalKey(ComponentId),
  /** What is used. */
  variantId: component.variantId,
  /** How much of it ends up in the bill's whole quantity. */
  quantity: component.quantity,
  /** How much more than that is used up, as a percentage of it: none unless given. */
  scrap: Schema.optionalKey(component.scrap),
  /** Whether it is used only when somebody asks for it: no unless given. */
  isOptional: Schema.optionalKey(component.isOptional),
  /** What may be used in its place, the first to turn to first. */
  alternates: Schema.optionalKey(component.alternates),
  /** The code of the operation of the routing that uses it. */
  operation: Schema.optionalKey(Text),
}).check(
  Schema.makeFilter(
    ({ variantId, alternates = [] }) =>
      isDistinct([variantId, ...Array.map(alternates, (each) => each.variantId)]),
    {
      identifier: "BillComponentInput",
      title: "Component",
      description: "A variant, and others that may be used in its place",
      expected: "alternates that are each another variant",
    },
  ),
);

/** A component, as a command gives it. */
export type ComponentInput = typeof ComponentInput.Type;

/** What a bill is made from, as a command gives it. */
export const Components = Schema.Array(ComponentInput).check(
  Schema.isMaxLength(maxLines),
  Schema.makeFilter(
    (components: ReadonlyArray<ComponentInput>) =>
      isDistinct(Array.flatMap(components, ({ id }) => (id === undefined ? [] : [id]))),
    {
      identifier: "BillComponents",
      title: "Components",
      description: "Components, each with an id of its own",
      expected: "components that each have an id of their own",
    },
  ),
);

/** What a bill is made from, as a command gives it. */
export type Components = typeof Components.Type;

/** What else comes of a bill, as a command gives it. */
export const ByProducts = Schema.Array(ByProduct).check(Schema.isMaxLength(maxLines));

/** What else comes of a bill, as a command gives it. */
export type ByProducts = typeof ByProducts.Type;

/** What a new bill of materials is given. It is a draft, of the next revision. */
export const CreateInput = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** How much of it the components make. */
  quantity: PositiveQuantity,
  /** What it is made from. */
  components: Schema.optionalKey(Components),
  /** What else comes of it. */
  byProducts: Schema.optionalKey(ByProducts),
  /** Whether it is only ever made on the way to something else: no unless given. */
  isPhantom: Schema.optionalKey(Schema.Boolean),
  /** A remark. */
  note: Schema.optionalKey(Text),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new bill of materials is given. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft: a field left out stays as it is, and a list replaces the one there is. */
export const UpdateInput = Schema.Struct({
  /** How much of the variant the components make. */
  quantity: Schema.optionalKey(PositiveQuantity),
  /** What it is made from. */
  components: Schema.optionalKey(Components),
  /** What else comes of it. */
  byProducts: Schema.optionalKey(ByProducts),
  /** Whether it is only ever made on the way to something else. */
  isPhantom: Schema.optionalKey(Schema.Boolean),
  /** A remark; `None` removes it. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** The days a bill is to be in effect. */
export const ActivateInput = Schema.Struct({
  /** The first day: today, in the company's time zone, unless given. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day: for good unless given. */
  until: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** The days a bill is to be in effect. */
export type ActivateInput = typeof ActivateInput.Type;

/** Which bills to find: those that meet every condition given. */
export interface BillOfMaterialsQuery extends Query.Query<BillOfMaterials> {
  /** They have one of these variants as a component, or as an alternate for one. */
  readonly componentVariantIds?: ReadonlyArray<Product.VariantId>;
}

const isOn = (
  { status, validFrom, validUntil }: BillOfMaterials,
  on: CalendarDate.CalendarDate,
): boolean =>
  status === "active" &&
  Option.exists(validFrom, (from) => from <= on) &&
  Option.getOrElse(
    Option.map(validUntil, (until) => on <= until),
    () => true,
  );

/** The bill that takes over from the other is the greater. */
const Precedence = Order.combine(
  Order.mapInput(Option.makeOrder(Order.String), ({ validFrom }: BillOfMaterials) => validFrom),
  Order.mapInput(Order.Number, ({ revision }: BillOfMaterials) => revision),
);

/**
 * Which of one variant's bills in a company is in effect on a day: of the
 * active ones whose days it is among, the one that started last, and of those
 * that started together the latest revision. So a bill takes over from the
 * one before on its first day, and hands back after its last.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
 *
 * // Of the bills of one variant, as `BillsOfMaterials.find` gives them:
 * export const revisionOn = (bills: ReadonlyArray<BillOfMaterials.BillOfMaterials>, day: string) =>
 *   Option.map(
 *     BillOfMaterials.inEffect(bills, CalendarDate.CalendarDate.make(day)),
 *     ({ revision }) => revision,
 *   );
 *
 * console.log(Option.isNone(revisionOn([], "2026-07-01"))); // true
 * ```
 */
export const inEffect = (
  bills: ReadonlyArray<BillOfMaterials>,
  on: CalendarDate.CalendarDate,
): Option.Option<BillOfMaterials> => {
  const current = Array.filter(bills, (bill) => isOn(bill, on));
  return Array.isReadonlyArrayNonEmpty(current)
    ? Option.some(Array.max(current, Precedence))
    : Option.none();
};
