/**
 * The history of where an asset was and who had it: a placement for each time
 * that changed. None is ever changed or removed.
 *
 * See {@link Placement} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Asset from "./Asset.js";

/** The kind of entity a placement is: what errors name. */
export const ENTITY = "AssetPlacement";

/** The id of a placement. */
export const PlacementId = Id.make("AssetPlacementId");

/** The id of a placement. */
export type PlacementId = typeof PlacementId.Type;

/**
 * Where an asset was, who had it and for which department, from a day until
 * its next placement or its disposal.
 *
 * @example
 * ```ts
 * import * as Placement from "@thomasfosterau/effect-biz/assets/Placement";
 *
 * console.log(Placement.ENTITY); // "AssetPlacement"
 * ```
 */
export class Placement extends Schema.Class<Placement, { readonly brand: unique symbol }>(
  "@effect-biz/assets/Placement/Placement",
)({
  /** Its id. */
  id: PlacementId,
  /** The company whose asset it is. */
  companyId: Tenancy.CompanyId,
  /** The asset. */
  assetId: Asset.AssetId,
  /** The asset's version that it came with. Of two on one day, the one of the higher counts. */
  assetVersion: Audit.Version,
  /** The first day of it. */
  startsOn: CalendarDate.CalendarDate,
  ...Asset.placed,
  /** Who recorded it, and when. */
  audit: Audit.AuditFields,
}) {}
