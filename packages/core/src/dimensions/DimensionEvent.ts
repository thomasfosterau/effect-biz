/**
 * The events a dimension's commands record, each at version 1. A payload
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

/** What every event of a dimension carries. */
export const Payload = Schema.Struct({
  /** The dimension. */
  dimensionId: Dimension.DimensionId,
  /** What a `DimensionSet` names it by. */
  code: DimensionSet.Code,
});

/** What every event of a dimension carries. */
export type Payload = typeof Payload.Type;

/** The payload of a dimension's events. */
export const payloadOf = ({ id, code }: Pick<Dimension.Dimension, "id" | "code">): Payload => ({
  dimensionId: id,
  code,
});

/**
 * A dimension was created.
 *
 * @example
 * ```ts
 * import * as DimensionEvent from "@thomasfosterau/effect-biz/dimensions/DimensionEvent";
 *
 * console.log(DimensionEvent.Created.type, DimensionEvent.Created.version); // "dimensions.dimension.created" 1
 * ```
 */
export const Created = DomainEvent.make("dimensions.dimension.created", Payload);

/** A dimension was updated. */
export const Updated = DomainEvent.make("dimensions.dimension.updated", Payload);

/** A dimension was archived. */
export const Archived = DomainEvent.make("dimensions.dimension.archived", Payload);

/** A dimension was restored. */
export const Restored = DomainEvent.make("dimensions.dimension.restored", Payload);

/** The events of dimensions, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
