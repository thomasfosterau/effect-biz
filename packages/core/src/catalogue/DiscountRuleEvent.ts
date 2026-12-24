/**
 * The events recorded of discount rules, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as DiscountRule from "./DiscountRule.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  discountRuleId: DiscountRule.DiscountRuleId,
  companyId: Tenancy.CompanyId,
});

/**
 * A discount rule was created.
 *
 * @example
 * ```ts
 * import * as DiscountRuleEvent from "@thomasfosterau/effect-biz/catalogue/DiscountRuleEvent";
 *
 * console.log(DiscountRuleEvent.Created.type); // "catalogue.discount-rule.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.discount-rule.created", Named);

/** A discount rule changed. */
export const Updated = DomainEvent.make("catalogue.discount-rule.updated", Named);

/** A discount rule was archived. */
export const Archived = DomainEvent.make("catalogue.discount-rule.archived", Named);

/** A discount rule was restored. */
export const Restored = DomainEvent.make("catalogue.discount-rule.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
