/**
 * The reports of inventory: what moved into and out of each warehouse, and so
 * what was there at the end of any day.
 *
 * {@link projectMovements} writes the facts of {@link Movements} as stock
 * moves, and {@link rebuildMovements} writes those of every move there is:
 * run it once for each company when a host with stock starts to use the
 * report. Nothing else has to be told that a move was made.
 *
 * See {@link StockReports} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Company from "../Company.js";
import * as Decimal from "../Decimal.js";
import { authorizing, dateAt, everyPage } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Report from "../Report.js";
import type * as Subscriber from "../Subscriber.js";
import type * as Tenancy from "../Tenancy.js";
import * as Stock from "./Stock.js";
import * as StockEvent from "./StockEvent.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as Warehouse from "./Warehouse.js";

/** The entity type of these reports in policies. */
export const ENTITY = "StockReport";

const verbs = ["read"] as const;

/** The actions of the service, on `StockReport::"<the report's name>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-report", (typeof verbs)[number]> =
  Authorization.catalogue({ resource: "stock-report", entityType: ENTITY, verbs });

/** A month: `"2027-01"`. */
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/)).annotate({
  identifier: "StockReportMonth",
  title: "Month",
  description: "A month, as its year and number",
  examples: ["2027-01"],
});

/** A month: `"2027-01"`. */
export type Month = typeof Month.Type;

/**
 * What moved into and out of each warehouse, in the product's base unit.
 * Days and months are where the company is. What is moved from one warehouse
 * to another goes out of one and comes into the other, and what is moved
 * within one is not there.
 *
 * What was on hand at the end of a day is the `change` of all the days up to
 * it.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 * import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
 *
 * // On hand at the end of January, by product and warehouse.
 * const isRequest = Schema.is(Schema.toEncoded(Report.requestOf(StockReports.Movements)));
 * console.log(
 *   isRequest({
 *     companyId: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 *     dimensions: ["variantId", "warehouseId"],
 *     measures: ["change"],
 *     range: { day: { lte: "2027-01-31" } },
 *   }),
 * ); // true
 * ```
 */
export const Movements = /* @__PURE__ */ Report.make("inventory.stock-movements", {
  dimensions: {
    /** The day it moved. */
    day: CalendarDate.CalendarDate,
    /** The month of that day. */
    month: Month,
    /** The warehouse it came into or went out of. */
    warehouseId: Warehouse.WarehouseId,
    /** What moved. */
    variantId: Product.VariantId,
    /** Why it moved. */
    kind: StockMove.Kind,
  },
  measures: {
    /** How much came in. */
    in: /* @__PURE__ */ Report.sum(["variantId"]),
    /** How much went out. */
    out: /* @__PURE__ */ Report.sum(["variantId"]),
    /** What came in less what went out. */
    change: /* @__PURE__ */ Report.sum(["variantId"]),
    /** How many times something came in or went out. */
    moves: Report.count,
  },
});

/** What moved into and out of each warehouse. */
export type Movements = typeof Movements;

/** The warehouse of a place, when it is in one. */
const warehouseOf = (place: StockRecord.Place) =>
  Array.map(Array.filter([place], StockRecord.isLocation), ({ warehouseId }) => warehouseId);

/** What a move adds to {@link Movements}: nothing when it stays in one warehouse. */
export const factsOf = (
  { from, to, kind, variantId, quantity: { amount } }: StockMove.StockMove,
  day: CalendarDate.CalendarDate,
): ReadonlyArray<Report.Fact<Movements>> => {
  const at = { day, month: day.slice(0, 7), kind, variantId };
  const left = warehouseOf(from);
  const entered = warehouseOf(to);

  return Array.isReadonlyArrayNonEmpty(Array.intersection(left, entered))
    ? []
    : [
        ...Array.map(left, (warehouseId) => ({
          ...at,
          warehouseId,
          in: Decimal.zero,
          out: amount,
          change: BigDecimal.negate(amount),
        })),
        ...Array.map(entered, (warehouseId) => ({
          ...at,
          warehouseId,
          in: amount,
          out: Decimal.zero,
          change: amount,
        })),
      ];
};

/** What keeps the facts of these reports. It authorises nobody: never serve it. */
export class StockReportStore extends Context.Service<
  StockReportStore,
  { readonly movements: Report.Store<Movements> }
>()("@effect-biz/inventory/StockReports/StockReportStore") {}

/** The reports' shape. */
export interface Service {
  /** What moved into and out of a company's warehouses: see {@link Movements}. */
  readonly movements: <
    const K extends Report.DimensionOf<Movements>,
    const L extends Report.MeasureOf<Movements>,
  >(
    request: Report.Request<Movements, K, L>,
  ) => Effect.Effect<Page.Page<Report.Row<Movements, K, L>>, Stock.FindError, Parties.CallContext>;
}

/**
 * The reports of inventory.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
 *
 * export const receivedByMonth = (companyId: Tenancy.CompanyId) =>
 *   StockReports.StockReports.use(({ movements }) =>
 *     Effect.map(
 *       movements({
 *         companyId,
 *         dimensions: ["month", "variantId"],
 *         measures: ["in"],
 *         in: { kind: ["receipt"] },
 *       }),
 *       ({ items }) => items,
 *     ),
 *   );
 *
 * console.log(StockReports.actions.action("read")); // "stock-report:read"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class StockReports extends Context.Service<StockReports, Service>()(
  "@effect-biz/inventory/StockReports/StockReports",
) {}

/** The reports, over what keeps their facts. */
export const layer: Layer.Layer<
  StockReports,
  never,
  StockReportStore | Auth.Authorizer.Authorizer
> = Layer.effect(
  StockReports,
  Effect.gen(function* () {
    const store = yield* StockReportStore;
    const authorize = authorizing(yield* Auth.Authorizer.Authorizer, actions);

    return {
      movements: Effect.fn("StockReports.movements")(function* (request) {
        yield* authorize("read", Movements.name);

        return yield* store.movements.rows(yield* Report.check(Movements, request));
      }),
    };
  }),
);

/** The name of the subscriber of {@link Movements}, and of the system principal it reads stock as. */
export const NAME = "inventory.project-movements";

/** What the projection of {@link Movements} asks the host for. */
type Needed = Company.CompanyRepository | Stock.Stock | StockReportStore;

/** One page of a company's moves that match, each with its facts. */
const sourcesOf = Effect.fnUntraced(function* (
  companyId: Tenancy.CompanyId,
  eq: { readonly postingId?: StockMove.PostingId },
  page: Page.Request,
) {
  const company = yield* Company.get(companyId);
  const { items, nextCursor } = yield* Stock.Stock.use((stock) =>
    stock.moves({ eq: { companyId, ...eq }, sort: [{ field: "postedAt" }] }, page),
  );
  const sources = yield* Effect.forEach(
    items,
    (move) =>
      Effect.map(dateAt(company, move.postedAt), (day) => ({
        id: move.id,
        facts: factsOf(move, day),
      })),
    { concurrency: 1 },
  );

  return { items: sources, nextCursor };
}, Auth.System.provide(NAME));

const movements: Report.Projection<
  Movements,
  readonly [typeof StockEvent.Posted],
  Stock.FindError | BizError.NotFound | BizError.BusinessRuleViolation,
  Needed
> = {
  name: NAME,
  events: [StockEvent.Posted],
  store: Effect.map(StockReportStore, (store) => store.movements),
  // The moves are read, and not taken from the event, so that a rebuild writes the same.
  changed: ({ payload: { companyId, postingId } }) =>
    Effect.map(
      everyPage((page) => sourcesOf(companyId, { postingId }, page)),
      (sources) => ({ companyId, sources }),
    ),
  replay: (companyId, page) => sourcesOf(companyId, {}, page),
};

/**
 * The subscriber that writes the facts of {@link Movements}. It reads stock
 * as the system principal {@link NAME}, which the host's policies let do
 * `stock:read`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
 *
 * export const dispatcher = Effect.flatMap(StockReports.projectMovements, (subscriber) =>
 *   Dispatcher.make([subscriber]),
 * );
 *
 * console.log(StockReports.NAME); // "inventory.project-movements"
 * ```
 */
export const projectMovements: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Needed>
> = Report.subscriber(movements);

/**
 * Writes the facts of every move of a company again, as the system principal
 * {@link NAME}, and gives how many moves there are. Stock may move meanwhile.
 * Run it for a company that had stock before the host had the report, and
 * once more when its time zone changes.
 */
export const rebuildMovements = (companyId: Tenancy.CompanyId) =>
  Report.rebuild(movements, companyId);
