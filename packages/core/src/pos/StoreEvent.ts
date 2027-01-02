/**
 * The events recorded of stores, each at version 1. A payload carries ids and
 * the code, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Store from "./Store.js";

const { fields } = Store.Store;

/** What every event says: which store. */
export const Payload = Schema.Struct({
  /** The store. */
  storeId: Store.StoreId,
  /** The company whose it is. */
  companyId: fields.companyId,
  /** Its short name. */
  code: fields.code,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a store. */
export const payloadOf = ({ id, companyId, code }: Store.Store): Payload => ({
  storeId: id,
  companyId,
  code,
});

/**
 * A store was created.
 *
 * @example
 * ```ts
 * import * as StoreEvent from "@thomasfosterau/effect-biz/pos/StoreEvent";
 *
 * console.log(StoreEvent.Created.type); // "pos.store.created"
 * ```
 */
export const Created = DomainEvent.make("pos.store.created", Payload);

/** A store was changed. */
export const Updated = DomainEvent.make("pos.store.updated", Payload);

/** A store was archived. */
export const Archived = DomainEvent.make("pos.store.archived", Payload);

/** A store was restored. */
export const Restored = DomainEvent.make("pos.store.restored", Payload);

/** Every event of stores, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
