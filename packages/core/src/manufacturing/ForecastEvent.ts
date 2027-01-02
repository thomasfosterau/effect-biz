/**
 * The events recorded of forecasts, each at version 1.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Forecast from "./Forecast.js";

const { fields } = Forecast.Forecast;

/** What every event says: which forecast, and how much of what it is of. */
export const Payload = Schema.Struct({
  /** The forecast. */
  forecastId: Forecast.ForecastId,
  /** The company whose it is. */
  companyId: fields.companyId,
  /** The warehouse it is sold from. */
  warehouseId: fields.warehouseId,
  /** What is sold. */
  variantId: fields.variantId,
  /** The first day of the period. */
  from: fields.from,
  /** The last day of the period. */
  until: fields.until,
  /** How much is sold. */
  quantity: fields.quantity,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a forecast. */
export const payloadOf = ({
  id,
  companyId,
  warehouseId,
  variantId,
  from,
  until,
  quantity,
}: Forecast.Forecast): Payload => ({
  forecastId: id,
  companyId,
  warehouseId,
  variantId,
  from,
  until,
  quantity,
});

/**
 * A forecast was created.
 *
 * @example
 * ```ts
 * import * as ForecastEvent from "@thomasfosterau/effect-biz/manufacturing/ForecastEvent";
 *
 * console.log(ForecastEvent.Created.type); // "manufacturing.forecast.created"
 * ```
 */
export const Created = DomainEvent.make("manufacturing.forecast.created", Payload);

/** A forecast was changed. */
export const Updated = DomainEvent.make("manufacturing.forecast.updated", Payload);

/** A forecast was archived. */
export const Archived = DomainEvent.make("manufacturing.forecast.archived", Payload);

/** A forecast was restored. */
export const Restored = DomainEvent.make("manufacturing.forecast.restored", Payload);

/** Every event of forecasts, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
