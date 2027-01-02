/**
 * The asset model: a thing that a company owns and keeps track of, such as a
 * van, a laptop or a compressor, and the parts of one that it tells apart.
 *
 * An asset says where it is and who has it now. Where it was before is in its
 * placements (`./Placement`).
 *
 * See {@link Asset} for an example.
 *
 * @module
 */

import * as Address from "../Address.js";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Department from "../hr/Department.js";
import * as Employee from "../hr/Employee.js";
import * as Id from "../Id.js";
import * as Location from "../inventory/Location.js";
import * as StockMove from "../inventory/StockMove.js";
import * as StockRecord from "../inventory/StockRecord.js";
import * as Withdrawal from "../inventory/Withdrawal.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";

/** The kind of entity an asset is: what errors, events and policies name. */
export const ENTITY = "Asset";

/** The kind of document that a company's `NumberSequence` numbers assets by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("assets.asset");

/** The id of an asset. */
export const AssetId = Id.make("AssetId");

/** The id of an asset. */
export type AssetId = typeof AssetId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500));

/** What kind of thing an asset is, as the company names it: `"vehicles"`. Depreciation goes by it. */
export const Category = Text;

/** What kind of thing an asset is. */
export type Category = typeof Category.Type;

/** Where an asset is: in a warehouse, in one of its locations if that is known, or at an address. */
export const Place = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("warehouse"),
    /** The warehouse. */
    warehouseId: Location.WarehouseId,
    /** The location in it. */
    locationId: Schema.optionalKey(Location.LocationId),
  }),
  Schema.Struct({
    kind: Schema.Literal("address"),
    /** The address, such as a building site's or an employee's home. */
    address: Address.Address,
  }),
]);

/** Where an asset is. */
export type Place = typeof Place.Type;

/** What state an asset is in, while the company has it. */
export const WorkingStatus = Schema.Literals(["in-service", "under-maintenance", "idle"]);

/** What state an asset is in, while the company has it. */
export type WorkingStatus = typeof WorkingStatus.Type;

/** What state an asset is in. One that is `disposed`, or `merged` into another, changes no more. */
export const Status = Schema.Literals([...WorkingStatus.literals, "disposed", "merged"]);

/** What state an asset is in. */
export type Status = typeof Status.Type;

/** What something cost, or brought: zero or more. */
const Amount = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "AssetAmount",
    title: "Amount",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/** How a company parts with an asset: it sells it, scraps it, or writes off what is lost or stolen. */
export const DisposalMethod = Schema.Literals(["sale", "scrap", "write-off"]);

/** How a company parts with an asset. */
export type DisposalMethod = typeof DisposalMethod.Type;

/** How and when an asset left the company. */
export const Disposal = Schema.Struct({
  /** The last day the company had it. */
  on: CalendarDate.CalendarDate,
  /** How. */
  method: DisposalMethod,
  /** Why, in somebody's own words. */
  reason: Schema.OptionFromNullOr(Text),
  /** What it brought, in the company's base currency. */
  proceeds: Schema.OptionFromNullOr(Amount),
  /** The asset that it was a part of and left with: the proceeds are that one's. */
  withId: Schema.OptionFromNullOr(AssetId),
});

/** How and when an asset left the company. */
export type Disposal = typeof Disposal.Type;

/** Which asset another became a part of the cost of, and when. */
export const Merger = Schema.Struct({
  /** The asset that it is now. */
  intoId: AssetId,
  /** The last day it was an asset of its own. */
  on: CalendarDate.CalendarDate,
});

/** Which asset another became a part of the cost of, and when. */
export type Merger = typeof Merger.Type;

/** Where an asset's cost came from, when nobody entered it. */
export const costed = {
  /** The line of a stock receipt that it came on. One line makes one asset. */
  receiptLineId: Schema.OptionFromNullOr(StockRecord.LineId),
  /** What took it out of inventory. */
  postingId: Schema.OptionFromNullOr(StockMove.PostingId),
  /** The asset that it was split from. */
  splitFromId: Schema.OptionFromNullOr(AssetId),
};

/** Where an asset is, who has it, and for which department. */
export const placed = {
  /** Where it is. */
  place: Schema.OptionFromNullOr(Place),
  /** The employee who has it. */
  custodianId: Schema.OptionFromNullOr(Employee.EmployeeId),
  /** The department it is for. */
  departmentId: Schema.OptionFromNullOr(Department.DepartmentId),
};

/**
 * Something a company owns and keeps track of.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
 *
 * const isWorking = Schema.is(Asset.WorkingStatus);
 * console.log(isWorking("under-maintenance"), isWorking("disposed")); // true false
 * ```
 */
export class Asset extends Schema.Class<Asset, { readonly brand: unique symbol }>(
  "@effect-biz/assets/Asset/Asset",
)({
  /** Its id. */
  id: AssetId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** The number on its label. */
  number: NumberSequence.DocumentNumber,
  /** What kind of thing it is. */
  category: Category,
  /** What it is. */
  description: Text,
  /** Who made it. */
  make: Schema.OptionFromNullOr(Text),
  /** Which of their models it is. */
  model: Schema.OptionFromNullOr(Text),
  /** The number its maker gave it. */
  serialNumber: Schema.OptionFromNullOr(Text),
  /** The asset that it is a part of. */
  parentId: Schema.OptionFromNullOr(AssetId),
  /** The day the company got it, if that is known. */
  acquiredOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What it cost without its parts, in the company's base currency, if that is known. */
  cost: Schema.OptionFromNullOr(Amount),
  /** The last day of its warranty. */
  warrantyEndsOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last day it is insured. */
  insuredUntil: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What state it is in. */
  status: Status,
  ...placed,
  /** The day it has been there since, with that employee and for that department. */
  placedOn: CalendarDate.CalendarDate,
  /** How and when it left the company, once it has. */
  disposal: Schema.OptionFromNullOr(Disposal),
  /** What it was merged into, once it was. */
  merged: Schema.OptionFromNullOr(Merger),
  ...costed,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** Which assets to find: those that meet every condition given. */
export interface AssetQuery extends Query.Query<Asset> {
  /** Their maker gave them this number, whatever its case. */
  readonly serialNumber?: string;
  /** They are directly part of any of these. */
  readonly parentIds?: ReadonlyArray<AssetId>;
  /** They are in any of these warehouses. */
  readonly warehouseIds?: ReadonlyArray<Location.WarehouseId>;
  /** They are in any of these locations themselves, not in one within them. */
  readonly locationIds?: ReadonlyArray<Location.LocationId>;
  /** Any of these employees has them. */
  readonly custodianIds?: ReadonlyArray<Employee.EmployeeId>;
  /** They are for any of these departments. */
  readonly departmentIds?: ReadonlyArray<Department.DepartmentId>;
  /** They came on any of these lines of stock receipts. */
  readonly receiptLineIds?: ReadonlyArray<StockRecord.LineId>;
}

const { fields } = Asset;

/** What a new asset is made of. */
export const CreateInput = Schema.Struct({
  /** The number on its label, where it has one already. The company's next unless given. */
  number: Schema.optionalKey(NumberSequence.DocumentNumber),
  /** What kind of thing it is. */
  category: Category,
  /** What it is. */
  description: Text,
  /** Who made it. */
  make: Schema.optionalKey(Text),
  /** Which of their models it is. */
  model: Schema.optionalKey(Text),
  /** The number its maker gave it. */
  serialNumber: Schema.optionalKey(Text),
  /** The asset that it is a part of. */
  parentId: Schema.optionalKey(AssetId),
  /** The day the company got it. */
  acquiredOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What it cost without its parts, in the company's base currency. */
  cost: Schema.optionalKey(Amount),
  /** The last day of its warranty. */
  warrantyEndsOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day it is insured. */
  insuredUntil: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What state it is in: `in-service` unless given. */
  status: Schema.optionalKey(WorkingStatus),
  /** Where it is. */
  place: Schema.optionalKey(Place),
  /** The employee who has it. */
  custodianId: Schema.optionalKey(Employee.EmployeeId),
  /** The department it is for. */
  departmentId: Schema.optionalKey(Department.DepartmentId),
  /** The day it has been there since, which its history starts on: today unless given. */
  placedOn: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** What a new asset is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of an asset; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What kind of thing it is. */
  category: Schema.optionalKey(Category),
  /** What it is. */
  description: Schema.optionalKey(Text),
  /** Who made it, or `None`. */
  make: Schema.optionalKey(fields.make),
  /** Which of their models it is, or `None`. */
  model: Schema.optionalKey(fields.model),
  /** The number its maker gave it, or `None`. */
  serialNumber: Schema.optionalKey(fields.serialNumber),
  /** The asset that it is a part of, or `None` to take it out of one. */
  parentId: Schema.optionalKey(fields.parentId),
  /** The day the company got it, or `None`. */
  acquiredOn: Schema.optionalKey(fields.acquiredOn),
  /** What it cost without its parts, or `None`. Not of one whose cost came from stock or a split. */
  cost: Schema.optionalKey(fields.cost),
  /** The last day of its warranty, or `None`. */
  warrantyEndsOn: Schema.optionalKey(fields.warrantyEndsOn),
  /** The last day it is insured, or `None`. */
  insuredUntil: Schema.optionalKey(fields.insuredUntil),
});

/** What to change of an asset. */
export type UpdateInput = typeof UpdateInput.Type;

/** Where to put an asset, whom to give it to, and for which department; what is left out stays. */
export const TransferInput = Schema.Struct({
  /** Where it goes, or `None` when nobody knows. */
  place: Schema.optionalKey(placed.place),
  /** The employee who gets it, or `None` for nobody. */
  custodianId: Schema.optionalKey(placed.custodianId),
  /** The department it is for, or `None`. */
  departmentId: Schema.optionalKey(placed.departmentId),
  /** The day it went: today unless given, and not before the last time it did. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Where to put an asset, whom to give it to, and for which department. */
export type TransferInput = typeof TransferInput.Type;

/** How an asset leaves the company. */
export const DisposeInput = Schema.Struct({
  /** How. */
  method: DisposalMethod,
  /** The last day the company had it: today unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
  /** Why, in somebody's own words. */
  reason: Schema.optionalKey(Text),
  /** What it brought, in the company's base currency. */
  proceeds: Schema.optionalKey(Amount),
});

/** How an asset leaves the company. */
export type DisposeInput = typeof DisposeInput.Type;

/** What to take out of an asset as an asset of its own. */
export const SplitInput = Schema.Struct({
  /** What it is. */
  description: Text,
  /** How much of the asset's cost is its: needed when that is known, and refused when not. */
  cost: Schema.optionalKey(Amount),
  /** Whether it stays part of the asset, or stands beside it: `part` unless given. */
  as: Schema.optionalKey(Schema.Literals(["part", "separate"])),
  /** The day: today unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The number on its label, where it has one already. */
  number: Schema.optionalKey(NumberSequence.DocumentNumber),
  /** What kind of thing it is: the asset's own unless given. */
  category: Schema.optionalKey(Category),
  /** Who made it. */
  make: Schema.optionalKey(Text),
  /** Which of their models it is. */
  model: Schema.optionalKey(Text),
  /** The number its maker gave it. */
  serialNumber: Schema.optionalKey(Text),
});

/** What to take out of an asset as an asset of its own. */
export type SplitInput = typeof SplitInput.Type;

/** Which assets become one with another. */
export const MergeInput = Schema.Struct({
  /** The assets that are no longer assets of their own. */
  from: Schema.NonEmptyArray(AssetId).check(Schema.isMaxLength(100)),
  /** The day: today unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Which assets become one with another. */
export type MergeInput = typeof MergeInput.Type;

const { cost: _cost, ...entered } = CreateInput.fields;

/** An asset to make of stock: as one that is created, but that what the stock was worth is its cost. */
export const CapitaliseInput = Schema.Struct({
  ...entered,
  /** What becomes the asset. */
  goods: Withdrawal.Goods,
});

/** An asset to make of stock. */
export type CapitaliseInput = typeof CapitaliseInput.Type;
