/**
 * The reports of sales: what customers ordered, by when, who, and what.
 *
 * {@link projectBookings} writes the facts of {@link Bookings} as orders are
 * confirmed and changed, and {@link rebuildBookings} writes those of every
 * order there is: run it once for each company when a host with orders starts
 * to use the report.
 *
 * See {@link SalesReports} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Company from "../Company.js";
import * as Currency from "../Currency.js";
import { authorizing, dateAt } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Report from "../Report.js";
import type * as Subscriber from "../Subscriber.js";
import type * as Tenancy from "../Tenancy.js";
import * as Line from "./Line.js";
import type * as SalesOrder from "./SalesOrder.js";
import * as SalesOrderEvent from "./SalesOrderEvent.js";
import * as SalesOrders from "./SalesOrders.js";

/** The entity type of these reports in policies. */
export const ENTITY = "SalesReport";

const verbs = ["read"] as const;

/** The actions of the service, on `SalesReport::"<the report's name>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"sales-report", (typeof verbs)[number]> =
  Authorization.catalogue({ resource: "sales-report", entityType: ENTITY, verbs });

/** Whether an order's prices include tax. */
export const Prices = Schema.Literals(["tax-exclusive", "tax-inclusive"]);

/** Whether an order's prices include tax. */
export type Prices = typeof Prices.Type;

/**
 * What customers ordered: the lines of every order that was confirmed, as
 * they are now, under the day it was confirmed on. Days and months are where
 * the company is. A change to an order changes what it comes to on that day,
 * and what was cancelled is not there. An order on hold is, as the customer
 * agreed to it.
 *
 * Nothing here is converted to another currency, and what includes tax is
 * not added to what does not.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 * import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
 *
 * // What each customer ordered in January, before tax.
 * const isRequest = Schema.is(Schema.toEncoded(Report.requestOf(SalesReports.Bookings)));
 * console.log(
 *   isRequest({
 *     companyId: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 *     dimensions: ["customerId", "currency"],
 *     measures: ["amount"],
 *     in: { month: ["2027-01"], prices: ["tax-exclusive"] },
 *   }),
 * ); // true
 * ```
 */
export const Bookings = /* @__PURE__ */ Report.make("sales.bookings", {
  dimensions: {
    /** The day the order was confirmed. */
    day: CalendarDate.CalendarDate,
    /** The month of that day. */
    month: Report.Month,
    /** Who ordered it. */
    customerId: Party.PartyId,
    /** Who sold it. */
    salesRepId: /* @__PURE__ */ Report.optional(Party.PartyId),
    /** The product; none for a line that is only described. */
    productId: /* @__PURE__ */ Report.optional(Product.ProductId),
    /** The variant of it. */
    variantId: /* @__PURE__ */ Report.optional(Product.VariantId),
    /** How it is fulfilled. */
    kind: Line.Kind,
    /** What the quantity counts. */
    unit: Quantity.UnitCode,
    /** The currency of the order. */
    currency: Currency.CurrencyCode,
    /** Whether the amount includes tax. */
    prices: Prices,
  },
  measures: {
    /** What the lines come to, after every discount. */
    amount: /* @__PURE__ */ Report.sum(["currency", "prices"]),
    /** How much was ordered. */
    quantity: /* @__PURE__ */ Report.sum(["variantId", "unit"]),
    /** How many lines there are. */
    lines: Report.count,
  },
});

/** What customers ordered. */
export type Bookings = typeof Bookings;

/** What an order that was confirmed on a day adds to {@link Bookings}. */
export const factsOf = (
  { customerId, salesRepId, currency, isTaxInclusive, lines }: SalesOrder.SalesOrder,
  day: CalendarDate.CalendarDate,
): ReadonlyArray<Report.Fact<Bookings>> =>
  Array.map(
    Array.filter(lines, ({ quantity }) => !BigDecimal.isZero(quantity.amount)),
    ({ productId, variantId, kind, quantity, total }) => ({
      day,
      month: Report.monthOf(day),
      customerId,
      salesRepId,
      productId,
      variantId,
      kind,
      unit: quantity.unit,
      currency,
      prices: isTaxInclusive ? "tax-inclusive" : "tax-exclusive",
      amount: total.amount,
      quantity: quantity.amount,
    }),
  );

/** What keeps the facts of these reports. It authorises nobody: never serve it. */
export class SalesReportStore extends Context.Service<
  SalesReportStore,
  { readonly bookings: Report.Store<Bookings> }
>()("@effect-biz/sales/SalesReports/SalesReportStore") {}

/** What a report fails with. */
type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** The reports' shape. */
export interface Service {
  /** What customers ordered of a company: see {@link Bookings}. */
  readonly bookings: <
    const K extends Report.DimensionOf<Bookings>,
    const L extends Report.MeasureOf<Bookings>,
  >(
    request: Report.Request<Bookings, K, L>,
  ) => Effect.Effect<Page.Page<Report.Row<Bookings, K, L>>, FindError, Parties.CallContext>;
}

/**
 * The reports of sales.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
 *
 * export const orderedByMonth = (companyId: Tenancy.CompanyId) =>
 *   SalesReports.SalesReports.use(({ bookings }) =>
 *     Effect.map(
 *       bookings({
 *         companyId,
 *         dimensions: ["month", "currency", "prices"],
 *         measures: ["amount"],
 *       }),
 *       ({ items }) => items,
 *     ),
 *   );
 *
 * console.log(SalesReports.actions.action("read")); // "sales-report:read"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SalesReports extends Context.Service<SalesReports, Service>()(
  "@effect-biz/sales/SalesReports/SalesReports",
) {}

/** The reports, over what keeps their facts. */
export const layer: Layer.Layer<
  SalesReports,
  never,
  SalesReportStore | Auth.Authorizer.Authorizer
> = Layer.effect(
  SalesReports,
  Effect.gen(function* () {
    const store = yield* SalesReportStore;
    const authorize = authorizing(yield* Auth.Authorizer.Authorizer, actions);

    return {
      bookings: Effect.fn("SalesReports.bookings")(function* (request) {
        yield* authorize("read", Bookings.name);

        return yield* store.bookings.rows(yield* Report.check(Bookings, request));
      }),
    };
  }),
);

/** The name of the subscriber of {@link Bookings}, and of the system principal it reads orders as. */
export const NAME = "sales.project-bookings";

/** What the projection of {@link Bookings} asks the host for. */
type Needed = Company.CompanyRepository | SalesOrders.SalesOrders | SalesReportStore;

/** An order with its facts: none for a draft. */
const sourceOf = Effect.fnUntraced(function* (
  company: Company.Company,
  order: SalesOrder.SalesOrder,
) {
  const facts = yield* Option.match(order.confirmed, {
    onNone: () => Effect.succeed([]),
    onSome: ({ at }) => Effect.map(dateAt(company, at), (day) => factsOf(order, day)),
  });

  return { id: order.id, facts };
});

const events = [
  SalesOrderEvent.Confirmed,
  // An order that is held as soon as it is confirmed says only this, and, if it changes meanwhile,
  // the next.
  SalesOrderEvent.Held,
  SalesOrderEvent.Updated,
  SalesOrderEvent.Amended,
  SalesOrderEvent.Cancelled,
  SalesOrderEvent.Repointed,
  // One that another system had, under the day it was ordered on there.
  SalesOrderEvent.CarriedOver,
] as const;

const bookings: Report.Projection<
  Bookings,
  typeof events,
  FindError | BizError.NotFound | BizError.BusinessRuleViolation,
  Needed
> = {
  name: NAME,
  events,
  store: Effect.map(SalesReportStore, (store) => store.bookings),
  // The order is read, and not taken from the event, so that a rebuild writes the same.
  changed: Effect.fnUntraced(function* ({ payload: { companyId, orderId } }) {
    const company = yield* Company.get(companyId);
    const order = yield* SalesOrders.SalesOrders.use((orders) => orders.get(orderId));

    return { companyId, sources: [yield* sourceOf(company, order)] };
  }, Auth.System.provide(NAME)),
  replay: Effect.fnUntraced(function* (companyId, page) {
    const company = yield* Company.get(companyId);
    const { items, nextCursor } = yield* SalesOrders.SalesOrders.use((orders) =>
      orders.find({ eq: { companyId }, archived: "include" }, page),
    );
    const sources = yield* Effect.forEach(items, (order) => sourceOf(company, order), {
      concurrency: 1,
    });

    return { items: sources, nextCursor };
  }, Auth.System.provide(NAME)),
};

/**
 * The subscriber that writes the facts of {@link Bookings}. It reads orders
 * as the system principal {@link NAME}, which the host's policies let do
 * `sales-order:read` and `sales-order:list`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
 *
 * export const dispatcher = Effect.flatMap(SalesReports.projectBookings, (subscriber) =>
 *   Dispatcher.make([subscriber]),
 * );
 *
 * console.log(SalesReports.NAME); // "sales.project-bookings"
 * ```
 */
export const projectBookings: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Needed>
> = Report.subscriber(bookings);

/**
 * Writes the facts of every order of a company again, as the system principal
 * {@link NAME}, and gives how many orders there are, drafts among them.
 * Orders may change meanwhile. Run it for a company that had orders before
 * the host had the report, and once more when its time zone changes.
 */
export const rebuildBookings = (companyId: Tenancy.CompanyId) =>
  Report.rebuild(bookings, companyId);
