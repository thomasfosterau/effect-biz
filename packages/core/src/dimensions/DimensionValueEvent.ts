/**
 * The events the commands of a dimension's values record, each at version 1. A payload
 * carries ids and the code, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DimensionSet from "../DimensionSet.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Dimension from "./Dimension.js";
import * as DimensionValue from "./DimensionValue.js";

/** What every event of a value carries. */
export const Payload = Schema.Struct({
  /** The value. */
  valueId: DimensionSet.ValueId,
  /** The dimension that it is a value of. */
  dimensionId: Dimension.DimensionId,
  /** What people write it as. */
  code: DimensionValue.Code,
});

/** What every event of a value carries. */
export type Payload = typeof Payload.Type;

/** The payload of a value's events. */
export const payloadOf = ({
  id,
  dimensionId,
  code,
}: Pick<DimensionValue.DimensionValue, "id" | "dimensionId" | "code">): Payload => ({
  valueId: id,
  dimensionId,
  code,
});

/**
 * A value was created.
 *
 * @example
 * ```ts
 * import * as DimensionValueEvent from "@thomasfosterau/effect-biz/dimensions/DimensionValueEvent";
 *
 * console.log(DimensionValueEvent.Created.type, DimensionValueEvent.Created.version); // "dimensions.value.created" 1
 * ```
 */
export const Created = DomainEvent.make("dimensions.value.created", Payload);

/** A value was updated. */
export const Updated = DomainEvent.make("dimensions.value.updated", Payload);

/** A value was archived. */
export const Archived = DomainEvent.make("dimensions.value.archived", Payload);

/** A value was restored. */
export const Restored = DomainEvent.make("dimensions.value.restored", Payload);

/** The events of values, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
