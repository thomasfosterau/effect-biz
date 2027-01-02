/** Integration: the reports of sales, on each database. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Report from "@thomasfosterau/effect-biz/Report";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import * as SqlSalesReports from "../../src/sales/SalesReports.ts";
import * as SalesSubscriber from "../../src/sales/SalesSubscriber.ts";
import type { Database, On } from "../databases.ts";
import {
  asLee,
  at,
  AUD,
  decimal,
  handleAll,
  Host,
  hoursOf,
  inCompany,
  lineFor,
  money,
  newCustomer,
  newList,
  newOrder,
  newProduct,
  newShop,
  refusalOf,
  servicesOver,
} from "./fixtures.ts";
import { storesIn } from "./sql.ts";

const reportsOver = <E>(database: Layer.Layer<Database, E>) =>
  SalesReports.layer.pipe(
    Layer.provideMerge(SqlSalesReports.layer),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [SqlSalesReports.module]),
        [SalesReports.actions],
        Array.map(["read", "list"] as const, (verb) =>
          Auth.Policy.permit({
            id: `system-orders-${verb}`,
            principal: Auth.Policy.eq(Auth.System.ref(SalesReports.NAME)),
            action: Auth.Policy.eq(Auth.Entity.ref("Action", SalesOrders.actions.action(verb))),
          }),
        ),
      ),
    ),
  );

const deliver = Effect.flatMap(SalesReports.projectBookings, handleAll);
const rebuild = Effect.flatMap(Tenancy.currentCompany, SalesReports.rebuildBookings);

/** The rows of an answer, each as its values: `"1970-01 AUD 30"`. */
const shown = Effect.fnUntraced(function* <
  const K extends Report.DimensionOf<SalesReports.Bookings>,
  const L extends Report.MeasureOf<SalesReports.Bookings>,
>(request: Omit<Report.Request<SalesReports.Bookings, K, L>, "companyId">) {
  const { bookings } = yield* SalesReports.SalesReports;
  const { items } = yield* bookings({ companyId: yield* Tenancy.currentCompany, ...request });

  return Array.map(items, (row) => {
    const values: Readonly<
      Record<string, string | number | BigDecimal.BigDecimal | Option.Option<string>>
    > = row;
    return Array.join(
      Array.map([...request.dimensions, ...request.measures], (name) => {
        const value = values[name];
        if (BigDecimal.isBigDecimal(value)) return BigDecimal.format(value);
        return Option.isOption(value) ? Option.getOrElse(value, () => "none") : String(value);
      }),
      " ",
    );
  });
});

/** What each customer ordered, and how many lines. */
const byCustomer = shown({
  dimensions: ["customerId", "currency", "prices"],
  measures: ["amount", "lines"],
});

/** What the reports of sales must do, whatever the database. */
export const salesReportsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(reportsOver(database), { buildPerTest: true })(`the reports of sales, ${name}`, (it) => {
    it.effect("add up what was ordered, by what is asked for", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const repId = yield* newCustomer("Rep Pty Ltd");
        yield* newOrder([lineFor(mug, "3"), hoursOf("2")], customerId, { salesRepId: repId });
        // Nobody has agreed to a draft.
        yield* orders.create({ customerId, lines: [lineFor(mug, "100")] });
        yield* TestClock.adjust("31 days");
        yield* newOrder([lineFor(mug, "1")], customerId);
        yield* deliver;

        expect(
          yield* shown({
            dimensions: ["month", "currency", "prices"],
            measures: ["amount", "lines"],
          }),
        ).toEqual(["1970-01 AUD tax-exclusive 220 2", "1970-02 AUD tax-exclusive 10 1"]);
        expect(
          Array.sort(
            yield* shown({
              dimensions: ["variantId", "unit", "kind"],
              measures: ["quantity"],
            }),
            Order.String,
          ),
        ).toEqual([`${mug.variantId} EA goods 4`, "none HUR service 2"]);
        const soldBy = (salesRepId: Option.Option<typeof repId>) =>
          shown({
            dimensions: [],
            measures: ["amount"],
            in: { salesRepId: [salesRepId], currency: [AUD], prices: ["tax-exclusive"] },
          });
        expect(yield* soldBy(Option.some(repId))).toEqual(["220"]);
        expect(yield* soldBy(Option.none())).toEqual(["10"]);
      }).pipe(inCompany),
    );

    it.effect("don't add what includes tax to what does not", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const list = yield* newList(AUD, true);
        const mug = yield* newProduct("Mug", Option.some({ list, each: money("11") }));
        yield* newOrder([lineFor(mug, "1")], customerId, { isTaxInclusive: true });
        yield* deliver;
        expect(yield* byCustomer).toEqual([`${customerId} AUD tax-inclusive 11 1`]);
        expect(yield* refusalOf(shown({ dimensions: ["currency"], measures: ["amount"] }))).toBe(
          "ValidationError",
        );
      }).pipe(inCompany),
    );

    it.effect("have each order as it is now, on the day it was confirmed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* SalesOrders.SalesOrders;
        yield* Ref.set((yield* Host).approval, "approved");
        const { customerId, mug } = yield* newShop();
        const order = yield* newOrder([lineFor(mug, "3"), hoursOf("2")], customerId);
        const dropped = yield* newOrder([lineFor(mug, "5")], customerId);
        // Its price is too low, so it waits for approval, and is changed before it gets it.
        const held = yield* newOrder(
          [lineFor(mug, "1", { unitPrice: money("5"), priceReason: "Chipped" })],
          customerId,
        );
        yield* deliver;
        expect(held.status).toBe("on-hold");
        expect(yield* byCustomer).toEqual([`${customerId} AUD tax-exclusive 275 4`]);

        yield* TestClock.adjust("2 days");
        yield* orders.amend(order.id, {
          lines: [{ lineId: at(order, 0).id, quantity: at(held, 0).quantity }],
        });
        yield* orders.cancel(order.id, {
          lines: [{ lineId: at(order, 1).id, quantity: decimal("2") }],
        });
        yield* orders.cancel(dropped.id);
        yield* orders.archive(dropped.id);
        yield* orders.amend(held.id, { add: [lineFor(mug, "1")] });
        yield* deliver;
        const everything = shown({
          dimensions: ["day", "customerId", "variantId", "unit", "currency", "prices"],
          measures: ["amount", "quantity", "lines"],
        });
        expect(yield* everything).toEqual([
          `1970-01-01 ${customerId} ${mug.variantId} EA AUD tax-exclusive 25 3 3`,
        ]);
        const fed = yield* everything;
        expect(yield* rebuild).toBe(3);
        expect(yield* everything).toEqual(fed);
      }).pipe(inCompany),
    );

    it.effect("have an order from another system on the day it was ordered on there", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { customerId, mug } = yield* newShop();
        yield* TestClock.adjust("40 days");
        yield* SalesOrders.SalesOrders.use((orders) =>
          orders.carryOver({
            customerId,
            formerNumber: "OLD-7",
            orderedOn: CalendarDate.CalendarDate.make("1970-01-20"),
            lines: [
              {
                variantId: mug.variantId,
                quantity: lineFor(mug, "3").quantity,
                unitPrice: money("8"),
                fulfilled: decimal("2"),
              },
            ],
          }),
        );
        yield* deliver;
        const byDay = shown({
          dimensions: ["day", "currency", "prices"],
          measures: ["amount", "quantity"],
          in: { variantId: [Option.some(mug.variantId)], unit: [lineFor(mug, "3").quantity.unit] },
        });
        const fed = yield* byDay;
        expect(fed).toEqual(["1970-01-20 AUD tax-exclusive 24 3"]);
        expect(yield* rebuild).toBe(1);
        expect(yield* byDay).toEqual(fed);
      }).pipe(inCompany),
    );

    it.effect("follow a customer who was merged", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const parties = yield* Parties.Parties;
        const { customerId, mug } = yield* newShop();
        const survivorId = yield* newCustomer("Survivor Pty Ltd");
        yield* newOrder([lineFor(mug, "3")], customerId);
        yield* deliver;
        yield* parties.merge(survivorId, [customerId]);
        yield* handleAll(yield* SalesSubscriber.repointMerged);
        yield* deliver;
        expect(yield* byCustomer).toEqual([`${survivorId} AUD tax-exclusive 30 1`]);
      }).pipe(inCompany),
    );

    it.effect("have the orders there were before the report", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { customerId, mug } = yield* newShop();
        yield* newOrder([lineFor(mug, "3")], customerId);
        expect(yield* byCustomer).toEqual([]);
        expect(yield* rebuild).toBe(1);
        expect(yield* byCustomer).toEqual([`${customerId} AUD tax-exclusive 30 1`]);
        yield* inCompany(
          Effect.gen(function* () {
            expect(yield* byCustomer).toEqual([]);
          }),
        );
        expect(yield* refusalOf(asLee(byCustomer))).toBe("Forbidden");
      }).pipe(inCompany),
    );
  });
