/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Department from "../../hr/Department.js";
import * as Employee from "../../hr/Employee.js";
import * as Location from "../../inventory/Location.js";
import * as StockRecord from "../../inventory/StockRecord.js";
import * as Asset from "../Asset.js";
import * as Acquisitions from "../Acquisitions.js";
import * as AssetFiles from "../AssetFiles.js";
import * as Assets from "../Assets.js";

const { fields } = Asset.Asset;

/** What a list of assets may be filtered and sorted by. */
export const ListAssets = Api.listRequest({
  filter: {
    companyId: fields.companyId,
    number: fields.number,
    category: fields.category,
    status: fields.status,
  },
  range: {},
  sort: ["number", "category"],
});

/** A list of assets, with every condition a caller can write down. */
export const SearchAssets = Schema.Struct({
  ...ListAssets.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      serialNumber: Schema.optionalKey(Schema.String),
      parentIds: Schema.optionalKey(Schema.Array(Asset.AssetId)),
      warehouseIds: Schema.optionalKey(Schema.Array(Location.WarehouseId)),
      locationIds: Schema.optionalKey(Schema.Array(Location.LocationId)),
      custodianIds: Schema.optionalKey(Schema.Array(Employee.EmployeeId)),
      departmentIds: Schema.optionalKey(Schema.Array(Department.DepartmentId)),
      receiptLineIds: Schema.optionalKey(Schema.Array(StockRecord.LineId)),
    }),
  ),
});

/** A list of assets, as asked for. */
export type SearchAssets = typeof SearchAssets.Type;

/** Runs a call of the asset service as the caller. */
export const withAssets = <A, E extends BizError.BizError, R>(
  call: (assets: Assets.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Assets.Assets.use(call));

/** Runs a call of the service of assets' files as the caller. */
export const withFiles = <A, E extends BizError.BizError, R>(
  call: (files: AssetFiles.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(AssetFiles.AssetFiles.use(call));

/** Runs a call of the service that makes assets of stock as the caller. */
export const withAcquisitions = <A, E extends BizError.BizError, R>(
  call: (acquisitions: Acquisitions.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Acquisitions.Acquisitions.use(call));

/** Runs a list of assets. */
export const findAssets = ({ query, page, holding }: SearchAssets) =>
  withAssets((assets) => assets.find({ ...query, ...holding }, page));
