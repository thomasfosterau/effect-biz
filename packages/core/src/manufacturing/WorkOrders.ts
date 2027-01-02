/**
 * The work order service, which a provider implements: it plans what is to be
 * made, releases it to be made, and records what was done.
 *
 * See {@link WorkOrders} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type { CallContext, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import * as StockRecord from "../inventory/StockRecord.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import type { ChangeError } from "./Routings.js";
import * as WorkOrder from "./WorkOrder.js";
import type * as WorkOrderCost from "./WorkOrderCost.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "release",
  "consume",
  "report",
  "produce",
  "complete",
  "cost",
  "close",
  "cancel",
] as const;

/** What a caller may do with work orders. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `WorkOrder::"<id>"` or `WorkOrder::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"work-order", Verb> = Authorization.catalogue({
  resource: "work-order",
  entityType: WorkOrder.ENTITY,
  verbs,
});

/**
 * The name of the system principal that asks inventory for what an order
 * needs: whoever runs one may have nothing to do with the stock. The host's
 * policies let it do `warehouse:read`, `stock:post`, `stock-valuation:read`,
 * `stock-reservation:read`, `stock-reservation:request`,
 * `stock-reservation:release`, `incoming-stock:read` and
 * `incoming-stock:expect`.
 */
export const NAME = "manufacturing.run-orders";

type Changed = Effect.Effect<WorkOrder.WorkOrder, ChangeError, CallContext>;

const Reason = Schema.optionalKey(StockRecord.Text);

/**
 * The service's methods. A command given a `version` refuses any other.
 *
 * `create` and `update` are refused for:
 *
 * - a variant that the business does not make (`manufacturing.not-manufacturable`);
 * - a warehouse that is archived or another company's (`manufacturing.warehouse`);
 * - a day it is due that is before the day it starts (`manufacturing.days`).
 *
 * A bill, a routing or a choice that they name is checked too, as
 * `BillsOfMaterials.explode` and `Routings.leadTime` check it.
 */
export interface Service extends Pick<
  Crud<WorkOrder.WorkOrder, WorkOrder.WorkOrderId, WorkOrder.WorkOrderQuery>,
  "get" | "find"
> {
  /** Plans to make some of a variant in the current company. */
  readonly create: (
    input: WorkOrder.CreateInput,
  ) => Effect.Effect<WorkOrder.WorkOrder, ChangeError, CallContext | Tenancy.CompanyContext>;
  /** Changes a planned order. */
  readonly update: (
    id: WorkOrder.WorkOrderId,
    input: WorkOrder.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Releases a planned order to be made. It keeps what its bill and routing
   * say on the day it starts, or today when that is later; what it takes is
   * reserved in its warehouse, and what it makes is expected there. There may
   * be less than it takes: the rest is reserved as it comes in.
   *
   * It is refused when nothing says how the variant is made
   * (`manufacturing.no-bill`), when the variant is only ever made on the way
   * to something else (`manufacturing.phantom`), or when it takes more
   * components than inventory reserves at once (`manufacturing.too-many-lines`).
   */
  readonly release: (id: WorkOrder.WorkOrderId, version?: number) => Changed;
  /**
   * Takes components for an order out of stock: what is set aside for it, or
   * what is where the line says. More may be taken than the plan says.
   *
   * It is refused when less is set aside than is to be taken and the line does
   * not say where the rest is (`manufacturing.not-set-aside`), when nothing is
   * left to take (`manufacturing.nothing-to-take`), and as `Stock.post` is.
   */
  readonly consume: (
    id: WorkOrder.WorkOrderId,
    input?: WorkOrder.ConsumeInput,
    version?: number,
  ) => Changed;
  /**
   * Adds to how long an operation took. It is refused when the order has no
   * such operation (`manufacturing.unknown-operation`), and when less than
   * nothing would be left (`manufacturing.minutes`).
   */
  readonly report: (
    id: WorkOrder.WorkOrderId,
    input: WorkOrder.ReportInput,
    version?: number,
  ) => Changed;
  /**
   * Records what was made, and puts what is good into stock; it may be more
   * than the order is for. Each costs what it was to cost when the order was
   * released, unless the line says. It is refused when it says of nothing
   * that it was made (`manufacturing.nothing-made`), and as `Stock.post` is.
   *
   * With `takesComponents` it also takes what that uses, and is refused as
   * {@link Service.consume} is.
   */
  readonly produce: (
    id: WorkOrder.WorkOrderId,
    input: WorkOrder.ProduceInput,
    version?: number,
  ) => Changed;
  /** Completes an order that work was done for, and frees what is still reserved for it. */
  readonly complete: (id: WorkOrder.WorkOrderId, version?: number) => Changed;
  /**
   * What an order cost so far, against what it was to cost when it was
   * released: the stock it took at what inventory valued it at, its reported
   * time at what its work centres cost when it was reported, and what else it
   * used at what the catalogue's `ProductCosts` said then. It has an action of
   * its own, `work-order:cost`, as reading an order does not show costs.
   */
  readonly cost: (
    id: WorkOrder.WorkOrderId,
  ) => Effect.Effect<WorkOrderCost.Report, ChangeError, CallContext>;
  /**
   * Closes a completed order: nothing more is done for it. What it cost beyond
   * what it made went into stock at is an expense, and what it cost less is
   * taken off one; the value of the stock stays as it is.
   */
  readonly close: (id: WorkOrder.WorkOrderId, version?: number) => Changed;
  /** Cancels an order that nothing was done for, and frees what was reserved for it. */
  readonly cancel: (id: WorkOrder.WorkOrderId, reason?: string, version?: number) => Changed;
}

/**
 * The {@link WorkOrders} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
 * import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 *
 * // Has ten tables made by the end of July, starting as late as that allows.
 * export const makeTables = Effect.fnUntraced(function* (
 *   table: Product.VariantId,
 *   warehouseId: Location.WarehouseId,
 * ) {
 *   const orders = yield* WorkOrders.WorkOrders;
 *   const { id } = yield* orders.create({
 *     variantId: table,
 *     warehouseId,
 *     quantity: new Quantity.Quantity({
 *       amount: Decimal.make("10"),
 *       unit: Quantity.UnitCode.make("EA"),
 *     }),
 *     dueOn: CalendarDate.CalendarDate.make("2026-07-31"),
 *   });
 *   return yield* orders.release(id);
 * });
 *
 * console.log(WorkOrders.actions.action("release")); // "work-order:release"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class WorkOrders extends Context.Service<WorkOrders, Service>()(
  "@effect-biz/manufacturing/WorkOrders/WorkOrders",
) {}

/** What a provider writes of {@link WorkOrders}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("WorkOrders.create")(function* (raw) {
        const input = yield* validated(WorkOrder.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("WorkOrders.update")(function* (id, raw, version) {
        const input = yield* validated(WorkOrder.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      release: Effect.fn("WorkOrders.release")(function* (id, version) {
        yield* authorize("release", id);
        return yield* provider.release(id, version);
      }),
      consume: Effect.fn("WorkOrders.consume")(function* (id, raw = {}, version) {
        const input = yield* validated(WorkOrder.ConsumeInput, raw);
        yield* authorize("consume", id);
        return yield* provider.consume(id, input, version);
      }),
      report: Effect.fn("WorkOrders.report")(function* (id, raw, version) {
        const input = yield* validated(WorkOrder.ReportInput, raw);
        yield* authorize("report", id);
        return yield* provider.report(id, input, version);
      }),
      produce: Effect.fn("WorkOrders.produce")(function* (id, raw, version) {
        const input = yield* validated(WorkOrder.ProduceInput, raw);
        yield* authorize("produce", id);
        return yield* provider.produce(id, input, version);
      }),
      complete: Effect.fn("WorkOrders.complete")(function* (id, version) {
        yield* authorize("complete", id);
        return yield* provider.complete(id, version);
      }),
      cost: Effect.fn("WorkOrders.cost")(function* (id) {
        yield* authorize("cost", id);
        return yield* provider.cost(id);
      }),
      close: Effect.fn("WorkOrders.close")(function* (id, version) {
        yield* authorize("close", id);
        return yield* provider.close(id, version);
      }),
      cancel: Effect.fn("WorkOrders.cancel")(function* (id, raw, version) {
        const { reason } = yield* validated(
          Schema.Struct({ reason: Reason }),
          raw === undefined ? {} : { reason: raw },
        );
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, reason, version);
      }),
      get: Effect.fn("WorkOrders.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("WorkOrders.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
