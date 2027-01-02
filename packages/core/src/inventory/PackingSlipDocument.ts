/**
 * What a packing slip, or delivery note, prints for whoever opens the boxes.
 *
 * It has no price, and says nothing of where in the warehouse the goods were.
 *
 * `./PackingSlipDocuments` reads the shipment and writes it. See
 * {@link PackingSlipDocument} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Printed from "../Document.js";
import * as Quantity from "../Quantity.js";
import * as Lot from "./Lot.js";
import * as Shipment from "./Shipment.js";

/** A line of a packing slip. */
export const Line = Schema.Struct({
  /** Its place on the slip, from 1. */
  position: Schema.Int,
  /** The number of the order it is for, where that is known. */
  orderNumber: Schema.OptionFromNullOr(Schema.String),
  /** The variant's stock-keeping unit. */
  sku: Schema.OptionFromNullOr(Product.Sku),
  /** The product's name. */
  name: Schema.String,
  /** How much is in the shipment. */
  quantity: Printed.Count,
  /** How much the order is still owed after it, where any is. */
  outstanding: Schema.OptionFromNullOr(Printed.Count),
  /** The lots and serial numbers of it. */
  lots: Schema.Array(Lot.LotCode),
});

/** A line of a packing slip. */
export type Line = typeof Line.Type;

/** An order that a packing slip is for. */
export const Order = Schema.Struct({
  /** Its number. */
  number: Schema.String,
  /** What the customer calls it. */
  customerReference: Schema.OptionFromNullOr(Schema.String),
});

/** An order that a packing slip is for. */
export type Order = typeof Order.Type;

/** A package of a shipment. */
export const Package = Schema.Struct({
  /** Its place on the slip, from 1. */
  position: Schema.Int,
  /** What is written on it. */
  reference: Schema.OptionFromNullOr(Schema.String),
  /** What it weighs. */
  weight: Schema.OptionFromNullOr(Printed.Count),
  /** What the carrier tracks it by. */
  trackingNumber: Schema.OptionFromNullOr(Schema.String),
  /** What is in it. */
  contents: Schema.Array(
    Schema.Struct({
      /** The position of the line it is of. */
      line: Schema.Int,
      /** How much of that line. */
      quantity: Printed.Count,
    }),
  ),
});

/** A package of a shipment. */
export type Package = typeof Package.Type;

/**
 * The printed packing slip: its type, its data and its labels.
 *
 * @example
 * ```ts
 * import * as PackingSlipDocument from "@thomasfosterau/effect-biz/inventory/PackingSlipDocument";
 *
 * const { type, labels } = PackingSlipDocument.PackingSlipDocument;
 * console.log(type, labels.outstanding); // packing-slip To follow
 * ```
 */
export const PackingSlipDocument = Printed.define("packing-slip", {
  fields: {
    /** The warehouse it leaves from. */
    shipFrom: Printed.Place,
    /** The day it left there. */
    shippedOn: Schema.OptionFromNullOr(Printed.Day),
    /** The day it is to leave, until it has. */
    plannedOn: Schema.OptionFromNullOr(Printed.Day),
    /** The orders it is for, where they are known. */
    orders: Schema.Array(Order),
    /** Who carries it. */
    carriage: Schema.OptionFromNullOr(
      Schema.Struct(
        Struct.pick(Shipment.Carriage.fields, ["carrier", "service", "trackingNumber"]),
      ),
    ),
    /** What is in it. */
    lines: Schema.Array(Line),
    /** What it is packed in; none until it is packed. */
    packages: Schema.Array(Package),
  },
  labels: {
    title: "Packing slip",
    draft: "Draft",
    cancelled: "Cancelled",
    number: "Number",
    shipTo: "Ship to",
    shipFrom: "Ship from",
    shippedOn: "Shipped",
    plannedOn: "Planned",
    order: "Order",
    customerReference: "Your reference",
    carrier: "Carrier",
    service: "Service",
    trackingNumber: "Tracking number",
    sku: "Code",
    name: "Description",
    quantity: "Quantity",
    outstanding: "To follow",
    lots: "Lot or serial number",
    package: "Package",
    weight: "Weight",
    contents: "Contents",
  },
});

/** The data of a printed packing slip. */
export type PackingSlipDocument = typeof PackingSlipDocument.schema.Type;

/** What is in a shipment may change until it is packed. */
const noticeOf = ({ status }: Shipment.Shipment) => {
  if (status === "cancelled") return Option.some("cancelled" as const);
  return status === "draft" || status === "picking" ? Option.some("draft" as const) : Option.none();
};

/** What {@link of} is given beside the shipment. */
export interface Context {
  /** What its delivery note says: of the same version of it. */
  readonly note: Shipment.DeliveryNote;
  /** The warehouse it leaves from. */
  readonly shipFrom: Printed.Place;
  /** The day it left, where it is. */
  readonly shippedOn: Option.Option<CalendarDate.CalendarDate>;
  /** The order that a line's document is, where it is known. */
  readonly orderOf: (documentId: string) => Option.Option<Order>;
}

/** What a shipment prints, as it is. */
export const of = (
  shipment: Shipment.Shipment,
  { note, shipFrom, shippedOn, orderOf }: Context,
  write: Printed.Writer,
): PackingSlipDocument => ({
  ...write.head(PackingSlipDocument, {
    source: {
      entityKind: Shipment.ENTITY,
      entityId: shipment.id,
      version: shipment.audit.version,
    },
    number: Option.some(shipment.number),
    notice: noticeOf(shipment),
    recipient: shipment.shipTo,
  }),
  shipFrom,
  shippedOn: Option.map(shippedOn, write.day),
  plannedOn: Option.isSome(shippedOn) ? Option.none() : Option.map(shipment.plannedOn, write.day),
  orders: Array.getSomes(
    Array.map(Array.dedupe(Array.map(shipment.lines, (line) => line.documentId)), orderOf),
  ),
  carriage: Option.map(shipment.carriage, Struct.pick(["carrier", "service", "trackingNumber"])),
  lines: Array.map(note.lines, (line, index) => ({
    position: index + 1,
    orderNumber: Option.map(orderOf(line.documentId), ({ number }) => number),
    sku: line.sku,
    name: line.name,
    quantity: write.count(line.quantity),
    outstanding: Option.map(
      Option.liftPredicate(line.outstanding, ({ amount }) => BigDecimal.isPositive(amount)),
      write.count,
    ),
    lots: line.lots,
  })),
  packages: Array.map(shipment.packages, (each, index) => ({
    position: index + 1,
    reference: each.reference,
    weight: Option.map(each.weight, write.count),
    trackingNumber: each.trackingNumber,
    contents: Array.flatMap(each.contents, ({ lineId, quantity: amount }) =>
      Array.flatMap(shipment.lines, ({ id, unit }, line) =>
        id === lineId
          ? [{ line: line + 1, quantity: write.count(new Quantity.Quantity({ amount, unit })) }]
          : [],
      ),
    ),
  })),
});
