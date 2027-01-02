/**
 * The work order: some of a variant to make in a warehouse, by a day. Once it
 * is released it keeps what it takes and what work is done, as the bill of
 * materials and the routing said then: a later revision changes nothing of it.
 *
 * | Status | Until |
 * | --- | --- |
 * | `planned` | it is released or cancelled |
 * | `released` | it is cancelled |
 * | `cancelled` | for good |
 *
 * See {@link WorkOrder} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Location from "../inventory/Location.js";
import * as StockRecord from "../inventory/StockRecord.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Explosion from "./Explosion.js";
import * as Routing from "./Routing.js";
import * as WorkCentre from "./WorkCentre.js";

/** The kind of entity a work order is: what errors, events and policies name. */
export const ENTITY = "WorkOrder";

/** What a company's number sequence for work orders is called. */
export const documentType: NumberSequence.DocumentType = NumberSequence.DocumentType.make(
  "manufacturing.work-order",
);

/** The id of a work order. */
export const WorkOrderId = Id.make("WorkOrderId");

/** The id of a work order. */
export type WorkOrderId = typeof WorkOrderId.Type;

/** The id of something that a work order takes, or that comes of it beside what it is for. */
export const LineId = Id.make("WorkOrderLineId");

/** The id of a line of a work order. */
export type LineId = typeof LineId.Type;

/** Where a work order is in its life. */
export const Status = Schema.Literals(["planned", "released", "cancelled"]);

/** Where a work order is in its life. */
export type Status = typeof Status.Type;

/** What a work order is made for: a run of planning, or a line of a sales order. */
export const Origin = Schema.Struct({
  /** The kind of it. */
  kind: Schema.Literals(["planning", "sales-order"]),
  /** Its id. */
  id: StockRecord.Text,
  /** The line of it. */
  lineId: Schema.optionalKey(StockRecord.Text),
});

/** What a work order is made for. */
export type Origin = typeof Origin.Type;

/** Something that a work order takes. */
export const Component = Schema.Struct({
  /** Its id, which its reservation names as the line. */
  id: LineId,
  /** The component of a bill that it is for: a phantom's own, where it goes into one. */
  componentId: BillOfMaterials.ComponentId,
  /** What is used. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** How much of it all of the order takes, scrap included, in its product's own unit. */
  quantity: Quantity.Quantity,
  /** Whether inventory keeps it, so that it is reserved. */
  isStocked: Schema.Boolean,
  /** The code of the operation that uses it. */
  operation: Schema.OptionFromNullOr(BillOfMaterials.Text),
});

/** Something that a work order takes. */
export type Component = typeof Component.Type;

/** Something else that comes of a work order. */
export const ByProduct = Schema.Struct({
  /** Its id. */
  id: LineId,
  /** What comes of it. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** How much of it comes of all of the order, in its product's own unit. */
  quantity: Quantity.Quantity,
  /** Whether inventory keeps it. */
  isStocked: Schema.Boolean,
});

/** Something else that comes of a work order. */
export type ByProduct = typeof ByProduct.Type;

/** One step of a work order, and when it is to be done. */
export const Operation = Schema.Struct({
  /** What the components it uses name it by. */
  code: BillOfMaterials.Text,
  /** Where it is done. */
  workCentreId: WorkCentre.WorkCentreId,
  /** The day its setup is to begin. */
  startsOn: CalendarDate.CalendarDate,
  /** The day its run is to end. */
  endsOn: CalendarDate.CalendarDate,
  /** How long its setup and run are to take, at the work centre's efficiency. */
  minutes: Decimal.Decimal,
  /** How it is done. */
  instructions: Schema.OptionFromNullOr(BillOfMaterials.Text),
});

/** One step of a work order. */
export type Operation = typeof Operation.Type;

/** What a work order was released with, which stays as it was then. */
export const Plan = Schema.Struct({
  /** The bill of materials it is made by. */
  billOfMaterialsId: BillOfMaterials.BillOfMaterialsId,
  /** The routing it is made by; `None` when nothing said what work it takes. */
  routingId: Schema.OptionFromNullOr(Routing.RoutingId),
  /** The day whose bill and routing those are, which the work may start on. */
  on: CalendarDate.CalendarDate,
  /** The day the work ends if it starts then. */
  endsOn: CalendarDate.CalendarDate,
  /** Whether inventory keeps what is made. */
  isStocked: Schema.Boolean,
  /** What it takes. */
  components: Schema.Array(Component),
  /** What else comes of it. */
  byProducts: Schema.Array(ByProduct),
  /** What is done, in order. */
  operations: Schema.Array(Operation),
});

/** What a work order was released with. */
export type Plan = typeof Plan.Type;

/**
 * Some of a variant to make.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
 *
 * // How many things to fetch before the work starts.
 * export const toFetch = ({ plan }: WorkOrder.WorkOrder) =>
 *   Option.match(plan, { onNone: () => 0, onSome: ({ components }) => components.length });
 *
 * console.log(WorkOrder.documentType); // "manufacturing.work-order"
 * ```
 */
export class WorkOrder extends Schema.Class<WorkOrder, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/WorkOrder/WorkOrder",
)({
  /** Its id. */
  id: WorkOrderId,
  /** The company that makes it. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** What is made. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** How much of it, in its product's own unit. */
  quantity: BillOfMaterials.PositiveQuantity,
  /** Where its components are taken from, and it is put. */
  warehouseId: Location.WarehouseId,
  /** Where it is in its life. */
  status: Status,
  /** What it is made for, if not for stock. */
  origin: Schema.OptionFromNullOr(Origin),
  /** The day the work is to start. */
  startsOn: CalendarDate.CalendarDate,
  /** The day it is to be done. */
  dueOn: CalendarDate.CalendarDate,
  /** The bill of materials to make it by; the one in effect when it is released, if none. */
  billOfMaterialsId: Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterialsId),
  /** The routing to make it by; the one in effect when it is released, if none. */
  routingId: Schema.OptionFromNullOr(Routing.RoutingId),
  /** What to use where the bill leaves it open. */
  choices: Explosion.Choices,
  /** What it takes and what is done, once it is released. */
  plan: Schema.OptionFromNullOr(Plan),
  /** A remark. */
  note: Schema.OptionFromNullOr(BillOfMaterials.Text),
  /** When it was released, and by whom. */
  released: Schema.OptionFromNullOr(StockRecord.Mark),
  /** When it was cancelled, by whom, and why. */
  cancelled: Schema.OptionFromNullOr(StockRecord.Mark),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who created and last changed it, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a new work order is given. */
export const CreateInput = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** How much of it, in any unit its product converts. */
  quantity: BillOfMaterials.PositiveQuantity,
  /** Where its components are taken from, and it is put. */
  warehouseId: Location.WarehouseId,
  /** The day the work is to start: worked out from the day it is due, or today, unless given. */
  startsOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The day it is to be done: worked out from the day it starts unless given. */
  dueOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The bill of materials to make it by: the one in effect when it is released unless given. */
  billOfMaterialsId: Schema.optionalKey(BillOfMaterials.BillOfMaterialsId),
  /** The routing to make it by: the one in effect when it is released unless given. */
  routingId: Schema.optionalKey(Routing.RoutingId),
  /** What to use where the bill leaves it open. */
  choices: Schema.optionalKey(Explosion.Choices),
  /** What it is made for, if not for stock. */
  origin: Schema.optionalKey(Origin),
  /** A remark. */
  note: Schema.optionalKey(BillOfMaterials.Text),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new work order is given. */
export type CreateInput = typeof CreateInput.Type;

/**
 * What to change of a planned order; what is left out stays. Of its two days,
 * the other is worked out from the one given.
 */
export const UpdateInput = Schema.Struct({
  /** How much of it, in any unit its product converts. */
  quantity: Schema.optionalKey(BillOfMaterials.PositiveQuantity),
  /** Where its components are taken from, and it is put. */
  warehouseId: Schema.optionalKey(Location.WarehouseId),
  /** The day the work is to start. */
  startsOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The day it is to be done. */
  dueOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The bill of materials to make it by; `None` for the one in effect. */
  billOfMaterialsId: Schema.optionalKey(Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterialsId)),
  /** The routing to make it by; `None` for the one in effect. */
  routingId: Schema.optionalKey(Schema.OptionFromNullOr(Routing.RoutingId)),
  /** What to use where the bill leaves it open, in place of what there is. */
  choices: Schema.optionalKey(Explosion.Choices),
  /** A remark; `None` removes it. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(BillOfMaterials.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What to change of a planned order. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which work orders to find: those that meet every condition given. */
export interface WorkOrderQuery extends Query.Query<WorkOrder> {
  /** They are made for one of these. */
  readonly originIds?: ReadonlyArray<string>;
}
