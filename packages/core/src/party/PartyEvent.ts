/**
 * The events a party's commands record, each at version 1.
 *
 * A payload names what changed by id, type or field, never the personal data
 * itself: a subscriber that needs a name or an address loads the party. A
 * host's extensions are carried when their schema holds no personal data.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Extension from "../Extension.js";
import * as Schema from "effect/Schema";
import * as Party from "./Party.js";

/**
 * A party was created.
 *
 * @example
 * ```ts
 * import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
 *
 * console.log(PartyEvent.Created.type, PartyEvent.Created.version); // "party.created" 1
 * ```
 */
export const Created = DomainEvent.make(
  "party.created",
  Schema.Struct({
    partyId: Party.PartyId,
    kind: Schema.Literals(["Organisation", "Person"]),
    roles: Party.Party.fields.roles,
    extensions: Extension.Extensions,
  }),
);

/** The fields `party.updated` may name. */
const UpdatedField = Schema.Literals([
  "details",
  "displayName",
  "identifiers",
  "tags",
  "extensions",
]);

/** A party's own fields changed; `changed` names them. */
export const Updated = DomainEvent.make(
  "party.updated",
  Schema.Struct({
    partyId: Party.PartyId,
    changed: Schema.Array(UpdatedField),
    extensions: Extension.Extensions,
  }),
);

/** A party took on a role. */
export const RoleAdded = DomainEvent.make(
  "party.role-added",
  Schema.Struct({ partyId: Party.PartyId, role: Party.Role }),
);

/** A party gave up a role. */
export const RoleRemoved = DomainEvent.make(
  "party.role-removed",
  Schema.Struct({ partyId: Party.PartyId, role: Party.Role }),
);

const AddressPayload = Schema.Struct({
  partyId: Party.PartyId,
  addressId: Party.PartyAddressId,
  type: Party.AddressType,
});

/** An address was added to a party. */
export const AddressAdded = DomainEvent.make("party.address-added", AddressPayload);

/** One of a party's addresses was replaced. */
export const AddressUpdated = DomainEvent.make("party.address-updated", AddressPayload);

/** One of a party's addresses was removed. */
export const AddressRemoved = DomainEvent.make("party.address-removed", AddressPayload);

const ContactMechanismPayload = Schema.Struct({
  partyId: Party.PartyId,
  contactMechanismId: Party.ContactMechanismId,
  kind: Party.ContactKind,
});

/** A way of reaching a party was added. */
export const ContactMechanismAdded = DomainEvent.make(
  "party.contact-mechanism-added",
  ContactMechanismPayload,
);

/** One of the ways of reaching a party was replaced. */
export const ContactMechanismUpdated = DomainEvent.make(
  "party.contact-mechanism-updated",
  ContactMechanismPayload,
);

/** One of the ways of reaching a party was removed. */
export const ContactMechanismRemoved = DomainEvent.make(
  "party.contact-mechanism-removed",
  ContactMechanismPayload,
);

const RelationshipPayload = Schema.Struct({
  partyId: Party.PartyId,
  relatedId: Party.PartyId,
  kind: Party.RelationshipKind,
});

/** A party was related to another, or that relationship's role or title changed. */
export const Related = DomainEvent.make("party.related", RelationshipPayload);

/** A party's relationship to another was removed. */
export const Unrelated = DomainEvent.make("party.unrelated", RelationshipPayload);

const AccountPayload = Schema.Struct({ partyId: Party.PartyId, account: Party.Account });

/** An account was linked to a person: it now acts as them. */
export const AccountLinked = DomainEvent.make("party.account-linked", AccountPayload);

/** An account was unlinked from a person. */
export const AccountUnlinked = DomainEvent.make("party.account-unlinked", AccountPayload);

/** A party was archived. */
export const Archived = DomainEvent.make(
  "party.archived",
  Schema.Struct({ partyId: Party.PartyId }),
);

/** An archived party was restored. */
export const Restored = DomainEvent.make(
  "party.restored",
  Schema.Struct({ partyId: Party.PartyId }),
);

/**
 * Other parties were merged into a party: whatever refers to one of
 * `mergedIds` should refer to `partyId` from now on.
 */
export const Merged = DomainEvent.make(
  "party.merged",
  Schema.Struct({
    partyId: Party.PartyId,
    mergedIds: Schema.Array(Party.PartyId),
    extensions: Extension.Extensions,
  }),
);

/**
 * Every event of this module, for `AuditTrail.subscriber`: a merge also in the
 * trails of the parties merged away, a relationship in the other party's.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  RoleAdded,
  RoleRemoved,
  AddressAdded,
  AddressUpdated,
  AddressRemoved,
  ContactMechanismAdded,
  ContactMechanismUpdated,
  ContactMechanismRemoved,
  AuditTrail.tracked(Related, {
    touches: ({ relatedId }) => [{ entityKind: Party.ENTITY, entityId: relatedId }],
  }),
  AuditTrail.tracked(Unrelated, {
    touches: ({ relatedId }) => [{ entityKind: Party.ENTITY, entityId: relatedId }],
  }),
  AccountLinked,
  AccountUnlinked,
  Archived,
  Restored,
  AuditTrail.tracked(Merged, {
    touches: ({ mergedIds }) =>
      Array.map(mergedIds, (entityId) => ({ entityKind: Party.ENTITY, entityId })),
  }),
]);
