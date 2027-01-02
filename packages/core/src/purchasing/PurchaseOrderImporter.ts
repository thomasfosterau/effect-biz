/**
 * Brings in from a file the purchase orders that another system had and did
 * not finish.
 *
 * See {@link orders} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
import * as Percentage from "../Percentage.js";
import * as Quantity from "../Quantity.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrders from "./PurchaseOrders.js";

/** What {@link orders} is known by. */
export const NAME = "purchasing.orders";

const { fields } = PurchaseOrder.CarryOverInput;

const Cells = Schema.Struct({
  number: Document.Text,
  supplier: Schema.NonEmptyString,
  orderedOn: CalendarDate.CalendarDate,
  currency: Currency.CurrencyCode,
  warehouse: Schema.optionalKey(Schema.NonEmptyString),
  customer: Schema.optionalKey(Schema.NonEmptyString),
  ...Struct.pick(fields, ["supplierReference", "paymentTerms", "department", "costCentre"]),
});

const Row = Cells.check(
  Schema.makeFilter(
    ({ warehouse, customer }) =>
      warehouse === undefined || customer === undefined
        ? []
        : [{ path: ["customer"], issue: "It goes to a warehouse or to a customer, and not both" }],
    {
      identifier: "PurchaseOrderCells",
      title: "Purchase order",
      description: "A purchase order that goes to one place",
      expected: "columns that fit together",
    },
  ),
);

const LineCells = Schema.Struct({
  variant: Schema.optionalKey(Schema.NonEmptyString),
  description: Schema.optionalKey(Document.Text),
  quantity: Document.PositiveDecimal,
  unit: Schema.optionalKey(Quantity.UnitCode),
  unitPrice: Document.Amount,
  discount: Schema.optionalKey(Decimal.Decimal),
  freight: Schema.optionalKey(Document.Amount),
  taxCategory: Schema.optionalKey(Document.Text),
  note: Schema.optionalKey(Document.Text),
  expectedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  received: Schema.optionalKey(Document.Amount),
  billed: Schema.optionalKey(Document.Amount),
});

/** Where an order goes: to a warehouse, or to the customer. */
const destinationOf = ({
  warehouse,
  customer,
}: {
  readonly warehouse: Option.Option<string>;
  readonly customer: Option.Option<Party.PartyId>;
}): Option.Option<Document.Destination> =>
  Option.orElse(
    Option.map(warehouse, (warehouseId): Document.Destination => ({
      _tag: "Warehouse",
      warehouseId,
    })),
    () => Option.map(customer, (partyId): Document.Destination => ({ _tag: "Customer", partyId })),
  );

/**
 * The open purchase orders of the current company, a row for each line of
 * them. The rows of one order have its `number`, which it is found by here
 * too, as its `formerNumber`: it gets the next number of the company's own.
 *
 * What is said of the whole order is the same in each of its rows, or in one
 * of them and empty in the others:
 *
 * - `supplier` is the one that `PartyImporter.parties` brought in.
 * - `orderedOn` is the day that it was ordered, and `currency` that of its
 *   prices.
 * - `warehouse` is where it goes, which inventory's `WarehouseImporter`
 *   brought in, or `customer` whom the supplier ships it to. Goods need one.
 * - `supplierReference`, `paymentTerms`, `department` and `costCentre` are as
 *   the order has them.
 *
 * And of each line:
 *
 * - `variant` is the one that `ProductImporter.variants` brought in, or
 *   `description` says what it is where there is none.
 * - `quantity` is how much was ordered, less what was cancelled, in a `unit`,
 *   which a described line needs and is the product's own elsewhere.
 * - `unitPrice` is the price of one, `discount` how many percent the supplier
 *   takes off it, and `freight` what they are still to charge to bring it.
 * - `received` is how much of it was accepted, and `billed` how much was
 *   billed: nothing unless it says so. Only the rest is to come, and to be
 *   billed, here.
 * - `expectedOn`, `taxCategory` and `note` are as the line has them.
 *
 * No message, bill or stock movement comes of what had happened: see
 * `PurchaseOrders.carryOver`. An order is brought in whole or not at all, and
 * is not changed by a later file. It takes `purchase-order:carry-over`, and
 * `product:list` where a row has no unit.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PurchaseOrderImporter from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties` and `ProductImporter.variants`.
 * console.log(Effect.isEffect(PurchaseOrderImporter.orders)); // true
 * ```
 */
export const orders: Effect.Effect<
  Importer.Importer,
  never,
  PurchaseOrders.PurchaseOrders | Products.Products
> = Importer.makeDocument({
  name: NAME,
  entity: PurchaseOrder.ENTITY,
  id: PurchaseOrder.PurchaseOrderId,
  scope: "company",
  row: Row,
  key: ["number"],
  references: Schema.Struct({
    supplier: Importer.requiredReference(PartyImporter.NAME, Party.PartyId),
    // By name, as this module knows nothing of inventory.
    warehouse: Importer.optionalReference("inventory.warehouses", Document.Text),
    customer: Importer.reference(PartyImporter.NAME, Party.PartyId),
  }),
  line: LineCells,
  lineReferences: Schema.Struct({
    variant: Importer.reference(ProductImporter.VARIANTS, Product.VariantId),
  }),
  columns: {
    formerNumber: "number",
    supplierId: "supplier",
    warehouseId: "warehouse",
    partyId: "customer",
    variantId: "variant",
  },
  create: Effect.fnUntraced(function* (row, { supplier, ...places }, rows) {
    const priced = (amount: Decimal.Decimal) => Money.make(amount, row.currency);
    const lines = yield* Effect.forEach(
      rows,
      ({ row: line, ids }, index) =>
        Effect.map(ProductImporter.itemOf(index, line, ids.variant), (item) => ({
          ...Struct.pick(line, ["taxCategory", "note", "expectedOn", "received", "billed"]),
          ...item,
          unitPrice: priced(line.unitPrice),
          ...Record.getSomes({
            discount: Option.map(
              Option.fromUndefinedOr(line.discount),
              (value) => new Percentage.Percentage({ value }),
            ),
          }),
          ...Record.getSomes({
            freight: Option.map(Option.fromUndefinedOr(line.freight), priced),
          }),
        })),
      { concurrency: 1 },
    );
    const { id } = yield* PurchaseOrders.PurchaseOrders.use((service) =>
      service.carryOver({
        ...Struct.omit(row, ["number", "supplier", "warehouse", "customer"]),
        supplierId: supplier,
        ...Record.getSomes({ deliverTo: destinationOf(places) }),
        formerNumber: row.number,
        lines,
      }),
    );

    return id;
  }),
});
