/**
 * Brings in from a file the sales orders that another system had and did not
 * finish.
 *
 * See {@link orders} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as ProductImporter from "../catalogue/ProductImporter.js";
import type * as Products from "../catalogue/Products.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as PartyImporter from "../party/PartyImporter.js";
import * as Quantity from "../Quantity.js";
import * as Line from "./Line.js";
import * as SalesOrder from "./SalesOrder.js";
import * as SalesOrders from "./SalesOrders.js";

/** What {@link orders} is known by. */
export const NAME = "sales.orders";

const { fields } = SalesOrder.CarryOverInput;

const Row = Schema.Struct({
  number: Line.Text,
  customer: Schema.NonEmptyString,
  orderedOn: CalendarDate.CalendarDate,
  currency: Currency.CurrencyCode,
  isTaxInclusive: Importer.YesOrNo,
  billTo: Schema.optionalKey(Schema.NonEmptyString),
  shipTo: Schema.optionalKey(Schema.NonEmptyString),
  warehouse: Schema.optionalKey(Schema.NonEmptyString),
  customerReference: fields.customerReference,
  paymentTerms: fields.paymentTerms,
  channel: fields.channel,
  shippingMethod: fields.shippingMethod,
  shouldShipComplete: Schema.optionalKey(Importer.YesOrNo),
  invoicing: fields.invoicing,
});

const LineCells = Schema.Struct({
  variant: Schema.optionalKey(Schema.NonEmptyString),
  description: Schema.optionalKey(Line.Text),
  quantity: Line.PositiveDecimal,
  unit: Schema.optionalKey(Quantity.UnitCode),
  unitPrice: Decimal.Decimal,
  taxCategory: Schema.optionalKey(Line.Text),
  note: Schema.optionalKey(Line.Text),
  requestedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  isDropship: Schema.optionalKey(Importer.YesOrNo),
  fulfilled: Schema.optionalKey(Decimal.Decimal),
  invoiced: Schema.optionalKey(Decimal.Decimal),
});

/**
 * The open sales orders of the current company, a row for each line of them.
 * The rows of one order have its `number`, which it is found by here too, as
 * its `formerNumber`: it gets the next number of the company's own.
 *
 * What is said of the whole order is the same in each of its rows, or in one
 * of them and empty in the others:
 *
 * - `customer` is the one that `PartyImporter.parties` brought in, and so are
 *   `billTo`, who pays, and `shipTo`, who receives it, where they are others.
 * - `orderedOn` is the day that it was ordered, `currency` that of its prices,
 *   and `isTaxInclusive` whether they include tax.
 * - `warehouse` is the one that it ships from, which inventory's
 *   `WarehouseImporter` brought in.
 * - `customerReference`, `paymentTerms`, `channel`, `shippingMethod`,
 *   `shouldShipComplete` and `invoicing` are as the order has them. An order
 *   that is invoiced by milestones can't be brought in.
 *
 * And of each line:
 *
 * - `variant` is the one that `ProductImporter.variants` brought in, or
 *   `description` says what it is where there is none.
 * - `quantity` is how much was ordered, less what was cancelled, in a `unit`,
 *   which a described line needs and is the product's own elsewhere, and
 *   `unitPrice` is the price of one with every discount taken off.
 * - `fulfilled` is how much of it the customer has, and `invoiced` how much
 *   was invoiced: nothing unless it says so. Only the rest is shipped and
 *   invoiced here.
 * - `requestedOn`, `taxCategory`, `note` and `isDropship` are as the line has
 *   them.
 *
 * No message, invoice or stock movement comes of what had happened: see
 * `SalesOrders.carryOver`. An order is brought in whole or not at all, and is
 * not changed by a later file. It takes `sales-order:carry-over`, and
 * `product:list` where a row has no unit.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SalesOrderImporter from "@thomasfosterau/effect-biz/sales/SalesOrderImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties` and `ProductImporter.variants`.
 * console.log(Effect.isEffect(SalesOrderImporter.orders)); // true
 * ```
 */
export const orders: Effect.Effect<
  Importer.Importer,
  never,
  SalesOrders.SalesOrders | Products.Products
> = Importer.makeDocument({
  name: NAME,
  entity: SalesOrder.ENTITY,
  id: SalesOrder.SalesOrderId,
  scope: "company",
  row: Row,
  key: ["number"],
  references: Schema.Struct({
    customer: Importer.requiredReference(PartyImporter.NAME, Party.PartyId),
    billTo: Importer.reference(PartyImporter.NAME, Party.PartyId),
    shipTo: Importer.reference(PartyImporter.NAME, Party.PartyId),
    // By name, as this module knows nothing of inventory.
    warehouse: Importer.optionalReference("inventory.warehouses", Line.Text),
  }),
  line: LineCells,
  lineReferences: Schema.Struct({
    variant: Importer.reference(ProductImporter.VARIANTS, Product.VariantId),
  }),
  columns: {
    formerNumber: "number",
    customerId: "customer",
    billToId: "billTo",
    shipToId: "shipTo",
    warehouseId: "warehouse",
    variantId: "variant",
  },
  create: Effect.fnUntraced(function* (row, { customer, billTo, shipTo, warehouse }, rows) {
    const lines = yield* Effect.forEach(
      rows,
      ({ row: line, ids }, index) =>
        Effect.map(ProductImporter.itemOf(index, line, ids.variant), (item) => ({
          ...Struct.omit(line, ["variant", "description", "quantity", "unit"]),
          ...item,
          unitPrice: Money.make(line.unitPrice, row.currency),
        })),
      { concurrency: 1 },
    );
    const { id } = yield* SalesOrders.SalesOrders.use((service) =>
      service.carryOver({
        ...Struct.omit(row, ["number", "customer", "billTo", "shipTo", "warehouse"]),
        customerId: customer,
        ...Record.getSomes({ billToId: billTo, shipToId: shipTo, warehouseId: warehouse }),
        formerNumber: row.number,
        lines,
      }),
    );

    return id;
  }),
});
