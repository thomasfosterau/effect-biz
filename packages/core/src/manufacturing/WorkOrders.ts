/**
 * The work order service, which a provider implements: it plans what is to be
 * made, and releases it to be made.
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

const verbs = ["create", "read", "list", "update", "release", "cancel"] as const;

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
 * needs: whoever releases one may have nothing to do with the stock. The
 * host's policies let it do `warehouse:read`, `stock-reservation:request`,
 * `stock-reservation:release` and `incoming-stock:expect`.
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
  /** Cancels an order, and frees what was reserved for it. */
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
