/** The tables of assets, declared once. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as Placement from "@thomasfosterau/effect-biz/assets/Placement";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import * as Functions from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/**
 * A company's register as a whole, which holds nothing: its version is what
 * the commands that change what is part of what take turns by.
 */
export class RegisterRow extends Schema.Class<RegisterRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/assets/internal/tables/RegisterRow",
)({
  id: Tenancy.CompanyId,
  audit: Audit.AuditFields,
}) {}

/** The columns of where an asset is and who has it. */
const placed = (declare: Tables.Declare) => ({
  place: declare.json(Asset.Place).nullable(),
  custodianId: declare.id(Employee.EmployeeId).nullable(),
  departmentId: declare.id(Department.DepartmentId).nullable(),
});

/** The columns of an asset that the first version has. */
const assetColumns = (declare: Tables.Declare) => ({
  companyId: declare.id(Tenancy.CompanyId),
  number: declare.text(NumberSequence.DocumentNumber).named("asset_number"),
  category: declare.text(Asset.Category),
  description: declare.text(Schema.String),
  make: declare.text(Schema.String).nullable(),
  model: declare.text(Schema.String).nullable(),
  serialNumber: declare.text(Schema.String).nullable(),
  parentId: declare.id(Asset.AssetId).nullable(),
  acquiredOn: declare.text(CalendarDate.CalendarDate).nullable(),
  cost: declare.json(Money.Money).nullable(),
  warrantyEndsOn: declare.text(CalendarDate.CalendarDate).nullable(),
  insuredUntil: declare.text(CalendarDate.CalendarDate).nullable(),
  status: declare.text(Asset.Status),
  ...placed(declare),
  placedOn: declare.text(CalendarDate.CalendarDate),
  disposal: declare.json(Asset.Disposal).nullable(),
});

const declareAssets = (declare: Tables.Declare) => {
  const assets = declare.entity("assets", Asset.AssetId, assetColumns(declare));
  const pointing = (
    suffix: string,
    column: typeof assets.parentId | typeof assets.custodianId | typeof assets.departmentId,
  ) => declare.index(assets, suffix, [assets.tenantId, column], { where: isNotNull(column) });
  return {
    assets,
    indexes: [
      ...declare.findIndexes(assets, { category: "text" }),
      declare.index(assets, "number_key", [assets.tenantId, assets.companyId, assets.number], {
        unique: true,
      }),
      declare.index(
        assets,
        "serial_number_idx",
        [assets.tenantId, Functions.lower(assets.serialNumber)],
        { where: isNotNull(assets.serialNumber) },
      ),
      pointing("parent_id_idx", assets.parentId),
      pointing("custodian_id_idx", assets.custodianId),
      pointing("department_id_idx", assets.departmentId),
    ],
  };
};

const declarePlacements = (declare: Tables.Declare) => {
  const placements = declare.entity("asset_placements", Placement.PlacementId, {
    companyId: declare.id(Tenancy.CompanyId),
    assetId: declare.id(Asset.AssetId),
    assetVersion: declare.integer(Audit.Version),
    startsOn: declare.text(CalendarDate.CalendarDate),
    ...placed(declare),
  });
  return {
    placements,
    placementIndexes: [
      ...declare.findIndexes(placements, {}),
      declare.index(
        placements,
        "asset_version_key",
        [placements.tenantId, placements.assetId, placements.assetVersion],
        { unique: true },
      ),
    ],
  };
};

const first = Tables.make((declare) => ({
  ...declareAssets(declare),
  ...declarePlacements(declare),
  registers: declare.entity("asset_registers", Tenancy.CompanyId, {}),
}));

const second = Tables.make((declare) => {
  const assets = declare.entity("assets", Asset.AssetId, {
    ...assetColumns(declare),
    merged: declare.json(Asset.Merger).nullable(),
    receiptLineId: declare.id(StockRecord.LineId).nullable(),
    postingId: declare.id(StockMove.PostingId).nullable(),
    splitFromId: declare.id(Asset.AssetId).nullable(),
  });
  return {
    assets,
    added: [
      declare.index(assets, "receipt_line_id_key", [assets.tenantId, assets.receiptLineId], {
        unique: true,
        where: isNotNull(assets.receiptLineId),
      }),
    ],
  };
});

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(first, second, (before, { assets, added }) => ({
  ...before,
  assets,
  indexes: [...before.indexes, ...added],
}));

/** All that a version declares. */
const everything = ({
  assets,
  indexes,
  placements,
  placementIndexes,
  registers,
}: {
  readonly assets: Tables.Declared;
  readonly indexes: ReadonlyArray<Tables.Declared>;
  readonly placements: Tables.Declared;
  readonly placementIndexes: ReadonlyArray<Tables.Declared>;
  readonly registers: Tables.Declared;
}): ReadonlyArray<Tables.Declared> => [
  assets,
  placements,
  registers,
  ...indexes,
  ...placementIndexes,
];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "assets",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_assets", declared: Effect.map(first, everything) },
    { id: "0002_add_acquisitions", declared: Effect.map(tables, everything) },
  ],
});
