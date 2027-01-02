/**
 * The events recorded of gift cards and store credit, each at version 1. A
 * payload carries ids and amounts, never a code or any part of one.
 *
 * What a company owes on them goes up by what was issued, and down by what was
 * spent, refunded and expired.
 *
 * See {@link Issued} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as EntityRef from "../EntityRef.js";
import * as Money from "../Money.js";
import * as StoredValue from "./StoredValue.js";

const facts = ["companyId", "kind", "currency"] as const;

/** What every event says: which card or credit. */
export const Payload = Schema.Struct({
  /** The card or credit. */
  storedValueId: StoredValue.StoredValueId,
  ...Struct.pick(StoredValue.StoredValue.fields, facts),
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a card or credit. */
export const payloadOf = (value: StoredValue.StoredValue): Payload => ({
  storedValueId: value.id,
  ...Struct.pick(value, facts),
});

/** What an event of an entry says. */
export const EntryPayload = Schema.Struct({
  ...Payload.fields,
  /** How much: above zero, whichever way it went. */
  amount: Money.Money,
  /** The document it was for: the card or credit itself when for none. */
  about: EntityRef.EntityRef,
});

/** What an event of an entry says. */
export type EntryPayload = typeof EntryPayload.Type;

/**
 * Money was put on a card or credit.
 *
 * @example
 * ```ts
 * import * as StoredValueEvent from "@thomasfosterau/effect-biz/pos/StoredValueEvent";
 *
 * console.log(StoredValueEvent.Issued.type); // "pos.stored-value.issued"
 * ```
 */
export const Issued = DomainEvent.make("pos.stored-value.issued", EntryPayload);

/** It paid for goods. */
export const Spent = DomainEvent.make("pos.stored-value.spent", EntryPayload);

/** Some of it was paid out as money. */
export const Refunded = DomainEvent.make("pos.stored-value.refunded", EntryPayload);

/** What was left was lost after its last day. */
export const Expired = DomainEvent.make("pos.stored-value.expired", EntryPayload);

/** It can't be spent for now. */
export const Blocked = DomainEvent.make("pos.stored-value.blocked", Payload);

/** It can be spent again. */
export const Unblocked = DomainEvent.make("pos.stored-value.unblocked", Payload);

/** Every event of cards and credits, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Issued,
  Spent,
  Refunded,
  Expired,
  Blocked,
  Unblocked,
]);
