/** What the commands on a work order decide, and what it asks of inventory. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import type * as Product from "../../catalogue/Product.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import type * as IncomingStock from "../../inventory/IncomingStock.js";
import type * as Reservation from "../../inventory/Reservation.js";
import * as StockRecord from "../../inventory/StockRecord.js";
import type * as BillOfMaterials from "../BillOfMaterials.js";
import type * as Explosion from "../Explosion.js";
import type * as LeadTime from "../LeadTime.js";
import type * as Routing from "../Routing.js";
import * as WorkOrder from "../WorkOrder.js";
import * as WorkOrderEvent from "../WorkOrderEvent.js";
import * as Rules from "./rules.js";
import { violation } from "./violation.js";

/** Refuses an order that is due before it starts. */
export const checkDays = ({
  startsOn,
  dueOn,
}: Pick<WorkOrder.WorkOrder, "startsOn" | "dueOn">): Result.Result<
  void,
  BizError.BusinessRuleViolation
> =>
  dueOn < startsOn
    ? Result.fail(violation("days", "It is due before it starts", { startsOn, dueOn }))
    : Result.void;

/** Refuses a revision that a planner named too soon or too late: a draft, or one that is archived. */
export const checkRevision = (
  revision: BillOfMaterials.BillOfMaterials | Routing.Routing,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  revision.status === "draft" || Audit.isArchived(revision)
    ? Result.fail(
        violation("revision", "Nothing is made by a draft, or by what is archived", {
          id: revision.id,
        }),
      )
    : Result.void;

/** Refuses to order what is never in stock itself. */
export const checkOrdered = ({
  isPhantom,
  variantId,
}: BillOfMaterials.BillOfMaterials): Result.Result<void, BizError.BusinessRuleViolation> =>
  isPhantom
    ? Result.fail(
        violation("phantom", "It is only made on the way to something else", { variantId }),
      )
    : Result.void;

/** What an order is released with, from what was worked out of its bill and its routing. */
export interface Worked {
  readonly bill: BillOfMaterials.BillOfMaterials;
  readonly explosion: Explosion.Explosion;
  readonly routing: Option.Option<Routing.Routing>;
  readonly leadTime: Option.Option<LeadTime.LeadTime>;
  readonly products: Rules.Products;
}

/** Whether inventory keeps a variant. */
const isKeptIn =
  (products: Rules.Products) =>
  (variantId: Product.VariantId): Result.Result<boolean, BizError.NotFound> =>
    Result.map(Rules.productIn(products, variantId), ({ kind }) => kind === "stocked");

/** The plan of an order, its lines still without ids of their own. */
export const planned = ({
  bill,
  explosion: { on, lines, byProducts },
  routing,
  leadTime,
  products,
}: Worked) =>
  Result.gen(function* () {
    const isKept = isKeptIn(products);
    const isStocked = yield* isKept(bill.variantId);
    const components = yield* Result.all(
      Array.map(
        // What goes into a phantom is listed after it.
        Array.filter(lines, ({ isPhantom }) => !isPhantom),
        ({ path, variantId, productId, quantity }) =>
          Result.map(isKept(variantId), (isCounted) => ({
            componentId: Array.lastNonEmpty(path),
            variantId,
            productId,
            quantity,
            operation: Option.flatMap(
              Array.findFirst(bill.components, ({ id }) => id === Array.headNonEmpty(path)),
              ({ operation }) => operation,
            ),
            isStocked: isCounted,
          })),
      ),
    );
    const leftOver = yield* Result.all(
      Array.map(
        // It is rounded down, so less than one of it is nothing.
        Array.filter(byProducts, ({ quantity }) => BigDecimal.isPositive(quantity.amount)),
        ({ variantId, productId, quantity }) =>
          Result.map(isKept(variantId), (isCounted) => ({
            variantId,
            productId,
            quantity,
            isStocked: isCounted,
          })),
      ),
    );
    if (Math.max(components.length, leftOver.length + 1) > StockRecord.maxLines) {
      return yield* Result.fail(
        violation("too-many-lines", "It takes more than can be reserved at once"),
      );
    }
    const steps = Option.match(routing, {
      onNone: () => [],
      onSome: ({ operations }) => operations,
    });

    return {
      billOfMaterialsId: bill.id,
      routingId: Option.map(routing, ({ id }) => id),
      on,
      endsOn: Option.match(leadTime, { onNone: () => on, onSome: ({ endsOn }) => endsOn }),
      isStocked,
      components,
      byProducts: leftOver,
      operations: Option.match(leadTime, {
        onNone: () => [],
        onSome: ({ operations }) =>
          Array.map(operations, ({ operation, ...rest }): WorkOrder.Operation => ({
            ...rest,
            code: operation,
            instructions: Option.flatMap(
              Array.findFirst(steps, ({ code }) => code === operation),
              ({ instructions }) => instructions,
            ),
          })),
      }),
    };
  });

/** What a released order needs of inventory: its components, each by the day that its operation starts. */
export const demandOf = (
  { id, companyId, warehouseId }: WorkOrder.WorkOrder,
  { on, components, operations }: WorkOrder.Plan,
): Reservation.RequestInput => ({
  companyId,
  demand: "work-order",
  documentId: id,
  lines: Array.map(
    Array.filter(components, (component) => component.isStocked),
    ({ id: lineId, variantId, quantity, operation }) => ({
      lineId,
      variantId,
      quantity,
      warehouseId,
      requestedOn: Option.match(
        Array.findFirst(operations, ({ code }) => Option.contains(operation, code)),
        { onNone: () => on, onSome: ({ startsOn }) => startsOn },
      ),
    }),
  ),
});

/** What a released order brings: what it is for, by the order's own id, and what else comes of it. */
export const supplyOf = (
  { id, companyId, warehouseId, variantId, quantity, dueOn }: WorkOrder.WorkOrder,
  { endsOn, isStocked: isKept, byProducts }: WorkOrder.Plan,
): IncomingStock.ExpectInput => ({
  companyId,
  supply: "work-order",
  documentId: id,
  lines: Array.map(
    Array.filter(
      [{ id, variantId, quantity, isStocked: isKept }, ...byProducts],
      (made) => made.isStocked,
    ),
    (made) => ({
      lineId: made.id,
      variantId: made.variantId,
      quantity: made.quantity,
      warehouseId,
      expectedOn: dueOn > endsOn ? dueOn : endsOn,
    }),
  ),
});

type Changes = Partial<Omit<WorkOrder.WorkOrder, "id" | "companyId" | "number" | "audit">>;

const changed = (
  order: WorkOrder.WorkOrder,
  changes: Changes,
  event:
    | typeof WorkOrderEvent.Updated
    | typeof WorkOrderEvent.Released
    | typeof WorkOrderEvent.Cancelled,
): Decided<WorkOrder.WorkOrder> => {
  const next = new WorkOrder.WorkOrder({ ...fieldsOf(order), ...changes });
  return { next, events: [happened(event, WorkOrderEvent.payloadOf(next))] };
};

/** A new order is planned. */
export const created = (next: WorkOrder.WorkOrder): Decided<WorkOrder.WorkOrder> => ({
  next,
  events: [happened(WorkOrderEvent.Created, WorkOrderEvent.payloadOf(next))],
});

/** A planned order is changed. */
export const updated = (order: WorkOrder.WorkOrder, changes: Changes) =>
  changed(order, changes, WorkOrderEvent.Updated);

/** A planned order is released. */
export const released = (
  order: WorkOrder.WorkOrder,
  plan: WorkOrder.Plan,
  mark: StockRecord.Mark,
) =>
  changed(
    order,
    { status: "released", plan: Option.some(plan), released: Option.some(mark) },
    WorkOrderEvent.Released,
  );

/** An order is cancelled. */
export const cancelled = (order: WorkOrder.WorkOrder, mark: StockRecord.Mark) =>
  changed(order, { status: "cancelled", cancelled: Option.some(mark) }, WorkOrderEvent.Cancelled);
