/**
 * The events an asset's commands record, each at version 1. A payload carries
 * ids, days, amounts and the category, for what depreciates assets, and never
 * an address, a description or who has the asset.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Department from "../hr/Department.js";
import * as Schema from "effect/Schema";
import * as Asset from "./Asset.js";
import * as Placement from "./Placement.js";

/** What every event of an asset carries. */
export const Payload = Schema.Struct({
  /** The asset. */
  assetId: Asset.AssetId,
});

/** What every event of an asset carries. */
export type Payload = typeof Payload.Type;

/** The payload of an asset's events. */
export const payloadOf = ({ id }: Pick<Asset.Asset, "id">): Payload => ({ assetId: id });

/** The fields that `assets.asset.updated` may name. */
export const ChangedField = Schema.Literals([
  "category",
  "description",
  "make",
  "model",
  "serialNumber",
  "parentId",
  "acquiredOn",
  "cost",
  "warrantyEndsOn",
  "insuredUntil",
]);

/** A field that `assets.asset.updated` may name. */
export type ChangedField = typeof ChangedField.Type;

/**
 * An asset was added to the register.
 *
 * @example
 * ```ts
 * import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
 *
 * console.log(AssetEvent.Created.type, AssetEvent.Created.version); // "assets.asset.created" 1
 * ```
 */
export const Created = DomainEvent.make("assets.asset.created", Payload);

/** An asset's own fields changed; `changed` names them. */
export const Updated = DomainEvent.make(
  "assets.asset.updated",
  Schema.Struct({ ...Payload.fields, changed: Schema.Array(ChangedField) }),
);

/** An asset went into service or maintenance, or stands idle. */
export const StatusChanged = DomainEvent.make("assets.asset.status-changed", Payload);

/** What an asset was worth to the books when something happened to it. */
const valued = {
  /** What kind of thing it is. */
  category: Asset.Category,
  /** What it cost, if that is known. */
  cost: Asset.Asset.fields.cost,
};

/** An asset went somewhere else, or to somebody else, or to another department. */
export const Transferred = DomainEvent.make(
  "assets.asset.transferred",
  Schema.Struct({
    ...Payload.fields,
    ...valued,
    /** Where it is now, and who has it. */
    placementId: Placement.PlacementId,
    /** The day it went. */
    on: CalendarDate.CalendarDate,
    /** The department it was for. */
    fromDepartmentId: Schema.OptionFromNullOr(Department.DepartmentId),
    /** The department it is for now, which may be the same. */
    toDepartmentId: Schema.OptionFromNullOr(Department.DepartmentId),
  }),
);

/** An asset left the company. What was part of it has an event of its own. */
export const Disposed = DomainEvent.make(
  "assets.asset.disposed",
  Schema.Struct({
    ...Payload.fields,
    ...valued,
    /** The last day the company had it. */
    on: CalendarDate.CalendarDate,
    /** How. */
    method: Asset.DisposalMethod,
    /** What it brought. */
    proceeds: Asset.Disposal.fields.proceeds,
    /** The asset that it was a part of and left with: the proceeds are that one's. */
    withId: Asset.Disposal.fields.withId,
  }),
);

/** An asset was archived. */
export const Archived = DomainEvent.make("assets.asset.archived", Payload);

/** An asset was restored. */
export const Restored = DomainEvent.make("assets.asset.restored", Payload);

/** Every event of an asset, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  StatusChanged,
  Transferred,
  Disposed,
  Archived,
  Restored,
]);
