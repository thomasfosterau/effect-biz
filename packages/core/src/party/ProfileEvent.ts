/**
 * The events a profile's commands record, each at version 1. Each names the
 * party and the company; `profileId` is the aggregate's id.
 *
 * See {@link CreditHoldPlaced} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Party from "./Party.js";
import * as Profile from "./Profile.js";

const payload = Schema.Struct({
  profileId: Profile.ProfileId,
  companyId: Tenancy.CompanyId,
  partyId: Party.PartyId,
});

/** A customer profile was created, or its terms changed. */
export const CustomerProfileSet = DomainEvent.make("party.customer-profile-set", payload);

/** A supplier profile was created, or its terms changed. */
export const SupplierProfileSet = DomainEvent.make("party.supplier-profile-set", payload);

/**
 * A customer was placed on credit hold with a company.
 *
 * @example
 * ```ts
 * import * as ProfileEvent from "@thomasfosterau/effect-biz/party/ProfileEvent";
 *
 * console.log(ProfileEvent.CreditHoldPlaced.type); // "party.credit-hold-placed"
 * ```
 */
export const CreditHoldPlaced = DomainEvent.make("party.credit-hold-placed", payload);

/** A customer's credit hold with a company was released. */
export const CreditHoldReleased = DomainEvent.make("party.credit-hold-released", payload);

const touches = ({ partyId }: typeof payload.Type) => [
  { entityKind: Party.ENTITY, entityId: partyId },
];

/** Every event of this module, for `AuditTrail.subscriber`: each also in the trail of the party. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(CustomerProfileSet, { touches }),
  AuditTrail.tracked(SupplierProfileSet, { touches }),
  AuditTrail.tracked(CreditHoldPlaced, { touches }),
  AuditTrail.tracked(CreditHoldReleased, { touches }),
]);
