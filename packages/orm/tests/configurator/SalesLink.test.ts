/** Integration: what is configured, sold and made, from the quotation to the work that was done. */
import { layer } from "@effect/vitest";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import type * as Choice from "@thomasfosterau/effect-biz/configurator/Choice";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import { desk } from "../../../core/tests/configurator/fixtures.ts";
import * as Provider from "../../src/configurator/Configurator.ts";
import * as SalesLink from "../../src/configurator/SalesLink.ts";
import * as LookUp from "../../src/LookUp.ts";
import { sqlite } from "../databases.ts";
import {
  amountOf,
  configure,
  day,
  decimal,
  first,
  handleAll,
  levelsOf,
  newWarehouse,
  quantity,
  receive,
  show,
  some,
} from "../inventory/fixtures.ts";
import { inCompany, runner, servicesOn } from "../manufacturing/orderFixtures.ts";
import { Host, lineFor, newCustomer, newOrder } from "../sales/fixtures.ts";
import { newParts } from "./fixtures.ts";

const database = sqlite.database;

/** Everything from the quotation to the shop floor, with what options add to prices. */
const host = Provider.layer.pipe(
  Layer.provideMerge(
    servicesOn(database, [...runner, ...LookUp.policies([Provider.lookUp, SalesLink.lookUp])], {
      modules: [Provider.module],
      catalogues: [Quotations.actions, ConfigurableProducts.actions, Configurator.actions],
    }),
  ),
  Layer.provide(Provider.layerConfiguredPrices.pipe(Layer.provide(database))),
);

/** Has the link handle what was recorded, and what comes of that. */
const settle = Effect.gen(function* () {
  const link = yield* SalesLink.makeToOrder;
  yield* Effect.repeat(handleAll(link), { until: Array.isReadonlyArrayEmpty });
}).pipe(Effect.orDie);

const glassDesk: Choice.Choices = [
  { group: "width", value: decimal("1800") },
  { group: "top", options: ["glass"] },
  { group: "legs", options: ["steel"] },
];

/** A customer, one warehouse with what desks are made of, and a desk as two people chose it. */
const opened = Effect.fnUntraced(function* () {
  yield* configure();
  const warehouse = yield* newWarehouse("SYD");
  const customerId = yield* newCustomer("Buyer Pty Ltd");
  const { productId, parts } = yield* newParts();
  yield* ConfigurableProducts.ConfigurableProducts.use((products) =>
    products.create({ productId, ...desk(parts) }),
  );
  const configured = (choices: Choice.Choices) =>
    Configurator.Configurator.use((configurator) => configurator.configure({ productId, choices }));

  return {
    warehouse,
    customerId,
    parts,
    glass: yield* configured(glassDesk),
    oak: yield* configured([]),
  };
});

/** The work orders for a sales order: how many of what, due when, and where they are. */
const madeFor = Effect.fnUntraced(function* (orderId: SalesOrder.SalesOrderId) {
  const { items } = yield* WorkOrders.WorkOrders.use((orders) =>
    orders.find({ originIds: [orderId], sort: [{ field: "number" }] }),
  );

  return items;
});

const amountsOf = (orders: Effect.Success<ReturnType<typeof madeFor>>) =>
  Array.map(orders, ({ quantity: each, status }) => `${show(each)} ${status}`);

layer(host, { buildPerTest: true })("what is configured and sold", (it) => {
  it.effect("is quoted, ordered, and made from what its own bill of materials says", () =>
    Effect.gen(function* () {
      const { warehouse, customerId, parts, glass, oak } = yield* opened();
      const quotations = yield* Quotations.Quotations;
      const orders = yield* SalesOrders.SalesOrders;
      const workOrders = yield* WorkOrders.WorkOrders;
      const { id: quotationId } = yield* quotations.create({
        customerId,
        lines: [
          lineFor(glass.configuration, "3", { requestedOn: day("1970-03-02") }),
          lineFor(oak.configuration, "1"),
        ],
      });
      yield* quotations.send(quotationId);
      yield* quotations.accept(quotationId);
      const draft = yield* orders.createFromQuotation(quotationId);
      // 300, and 200 for each of 1.08 square metres of glass, and 80 for steel legs.
      expect(Array.map(draft.lines, ({ unitPrice }) => amountOf(unitPrice))).toEqual([
        "596",
        "300",
      ]);
      yield* settle;
      expect(yield* madeFor(draft.id)).toEqual([]);

      yield* orders.confirm(draft.id);
      yield* settle;
      const made = yield* madeFor(draft.id);
      expect(amountsOf(made)).toEqual(["3 EA planned", "1 EA planned"]);
      const glassWork = first(made);
      expect(glassWork).toMatchObject({
        variantId: glass.configuration.variantId,
        warehouseId: warehouse.id,
        billOfMaterialsId: glass.configuration.billOfMaterialsId,
        routingId: glass.configuration.routingId,
        dueOn: "1970-03-02",
      });
      expect(some(glassWork.origin)).toEqual({
        kind: "sales-order",
        id: draft.id,
        lineId: first(draft.lines).id,
      });

      yield* receive(warehouse, { variantId: parts.glass }, "10", "4", {
        quantity: quantity("10", "MTK"),
      });
      yield* receive(warehouse, { variantId: parts.leg }, "20");
      yield* workOrders.release(glassWork.id);
      yield* workOrders.produce(glassWork.id, {
        lines: [{ quantity: quantity("3") }],
        takesComponents: true,
      });
      const { progress } = yield* workOrders.complete(glassWork.id);
      const taken = Array.map(some(progress).components, (each) => show(each.quantity));
      const perDesk = Array.map(some(glass.billOfMaterials).components, (each) => each.quantity);
      expect(taken).toEqual(
        Array.map(
          perDesk,
          (each) =>
            `${BigDecimal.format(BigDecimal.multiply(each.amount, decimal("3")))} ${each.unit}`,
        ),
      );
      expect(yield* levelsOf(glass.configuration)).toEqual(["3 (0)"]);
    }).pipe(inCompany),
  );

  it.effect("has as much planned as the order takes, once it may go ahead", () =>
    Effect.gen(function* () {
      const { customerId, glass } = yield* opened();
      const orders = yield* SalesOrders.SalesOrders;
      const workOrders = yield* WorkOrders.WorkOrders;
      const order = yield* newOrder([lineFor(glass.configuration, "2")], customerId);
      const held = yield* orders.placeHold(order.id, "They rang");
      yield* settle;
      expect(yield* madeFor(order.id)).toEqual([]);

      const { approval } = yield* Host;
      yield* Ref.set(approval, "approved");
      yield* orders.releaseHold(order.id, first(held.holds).id);
      yield* settle;
      expect(amountsOf(yield* madeFor(order.id))).toEqual(["2 EA planned"]);

      const { id: lineId } = first(order.lines);
      const to = (amount: string) =>
        orders.amend(order.id, { lines: [{ lineId, quantity: quantity(amount) }] });
      yield* to("5");
      yield* settle;
      expect(amountsOf(yield* madeFor(order.id))).toEqual(["2 EA planned", "3 EA planned"]);

      // Less leaves the work as it is, and more asks for what nobody makes.
      yield* to("4");
      yield* settle;
      const [planned] = yield* madeFor(order.id);
      if (planned !== undefined) yield* workOrders.cancel(planned.id);
      yield* to("6");
      yield* settle;
      expect(amountsOf(yield* madeFor(order.id))).toEqual([
        "2 EA cancelled",
        "3 EA planned",
        "3 EA planned",
      ]);
    }).pipe(inCompany),
  );
});
