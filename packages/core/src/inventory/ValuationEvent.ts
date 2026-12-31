/**
 * The events recorded of what stock is worth, each at version 1, for the
 * accounts. A payload carries ids and amounts.
 *
 * See {@link Posted} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as ValuationEntry from "./ValuationEntry.js";

/** The kind of aggregate that entries posted together are. */
export const AGGREGATE = "ValuationPosting";

/** What the accounts need of an entry. */
const Entry = Schema.Struct({
  entryId: ValuationEntry.EntryId,
  kind: ValuationEntry.Kind,
  variantId: Product.VariantId,
  moveId: Schema.OptionFromNullOr(StockMove.MoveId),
  moveKind: Schema.OptionFromNullOr(StockMove.Kind),
  quantity: Decimal.Decimal,
  total: Money.Money,
  variance: Money.Money,
  accountCategory: Schema.OptionFromNullOr(Schema.String),
});

/** What the accounts need of an entry. */
export const entryOf = (each: ValuationEntry.ValuationEntry): typeof Entry.Type => ({
  entryId: each.id,
  kind: each.kind,
  variantId: each.variantId,
  moveId: each.moveId,
  moveKind: each.moveKind,
  quantity: each.quantity,
  total: each.total,
  variance: each.variance,
  accountCategory: each.accountCategory,
});

/**
 * What stock is worth changed: the entries of one posting, each in one event.
 *
 * @example
 * ```ts
 * import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
 *
 * console.log(ValuationEvent.Posted.type); // "inventory.valuation.posted"
 * ```
 */
export const Posted = DomainEvent.make(
  "inventory.valuation.posted",
  Schema.Struct({
    companyId: Tenancy.CompanyId,
    source: Schema.OptionFromNullOr(StockRecord.Source),
    entries: Schema.Array(Entry),
  }),
);

/** A company's stock is valued another way from now on. */
export const MethodChanged = DomainEvent.make(
  "inventory.valuation.method-changed",
  Schema.Struct({
    companyId: Tenancy.CompanyId,
    from: Schema.OptionFromNullOr(Settings.Valuation),
    to: Settings.Valuation,
  }),
);

/**
 * Every event of this module, for `AuditTrail.subscriber`: what is posted also
 * in the trail of its document.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Posted, {
    touches: ({ source }) =>
      Array.map(Option.toArray(source), ({ kind, id }) => ({ entityKind: kind, entityId: id })),
  }),
  MethodChanged,
]);
