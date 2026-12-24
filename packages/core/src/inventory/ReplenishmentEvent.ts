/**
 * The events recorded of replenishment rules, each at version 1.
 *
 * See {@link Needed} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as ReplenishmentRule from "./ReplenishmentRule.js";
import * as StockRecord from "./StockRecord.js";

const Named = Schema.Struct({
  ruleId: ReplenishmentRule.RuleId,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
  variantId: Product.VariantId,
  route: ReplenishmentRule.Route,
});

/** What every event says of a rule. */
export const payloadOf = (each: ReplenishmentRule.ReplenishmentRule): typeof Named.Type => ({
  ruleId: each.id,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
  variantId: each.variantId,
  route: each.route,
});

/**
 * A warehouse has, and expects, too little of something. It is said once for
 * each signal.
 *
 * @example
 * ```ts
 * import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
 *
 * console.log(ReplenishmentEvent.Needed.type); // "inventory.replenishment.needed"
 * ```
 */
export const Needed = DomainEvent.make(
  "inventory.replenishment.needed",
  Schema.Struct({
    ...Named.fields,
    signalId: ReplenishmentRule.SignalId,
    quantity: StockRecord.PositiveQuantity,
  }),
);

/** There is enough again, or on its way. */
export const Satisfied = DomainEvent.make(
  "inventory.replenishment.satisfied",
  Schema.Struct({ ...Named.fields, signalId: ReplenishmentRule.SignalId }),
);

/** There is a new rule. */
export const Created = DomainEvent.make("inventory.replenishment-rule.created", Named);

/** A rule changed. */
export const Updated = DomainEvent.make("inventory.replenishment-rule.updated", Named);

/** A rule was archived: it finds nothing any more. */
export const Archived = DomainEvent.make("inventory.replenishment-rule.archived", Named);

/** An archived rule was restored. */
export const Restored = DomainEvent.make("inventory.replenishment-rule.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Needed,
  Satisfied,
  Created,
  Updated,
  Archived,
  Restored,
]);
