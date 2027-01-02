/**
 * The events recorded of registers, each at version 1. A payload carries ids and
 * the code, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Register from "./Register.js";

const { fields } = Register.Register;

/** What every event says: which register. */
export const Payload = Schema.Struct({
  /** The register. */
  registerId: Register.RegisterId,
  /** The company whose it is. */
  companyId: fields.companyId,
  /** The store it is in. */
  storeId: fields.storeId,
  /** Its short name. */
  code: fields.code,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a register. */
export const payloadOf = ({ id, companyId, storeId, code }: Register.Register): Payload => ({
  registerId: id,
  companyId,
  storeId,
  code,
});

/**
 * A register was created.
 *
 * @example
 * ```ts
 * import * as RegisterEvent from "@thomasfosterau/effect-biz/pos/RegisterEvent";
 *
 * console.log(RegisterEvent.Created.type); // "pos.register.created"
 * ```
 */
export const Created = DomainEvent.make("pos.register.created", Payload);

/** A register was changed. */
export const Updated = DomainEvent.make("pos.register.updated", Payload);

/** A register was archived. */
export const Archived = DomainEvent.make("pos.register.archived", Payload);

/** A register was restored. */
export const Restored = DomainEvent.make("pos.register.restored", Payload);

/** Every event of registers, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
