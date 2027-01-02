/**
 * The service that gives what a shipment's packing slip prints, for a
 * template to lay out.
 *
 * It keeps nothing, so {@link layer} serves every provider of `./Shipments`.
 * Whoever may read a shipment (`shipment:read`) and the warehouse it leaves
 * from (`warehouse:read`) may print it.
 *
 * See {@link PackingSlipDocuments} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Address from "../Address.js";
import type * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import * as Printed from "../Document.js";
import { dateAt, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Tenancy from "../Tenancy.js";
import * as PackingSlipDocument from "./PackingSlipDocument.js";
import type * as Shipment from "./Shipment.js";
import * as Shipments from "./Shipments.js";
import * as Warehouses from "./Warehouses.js";

/** The port that knows the orders that shipments are for, as their customers do. */
export class ShippedOrders extends Context.Service<
  ShippedOrders,
  {
    /** What a shipment's document is called; `None` for one that is not known. */
    readonly find: (
      documentId: string,
    ) => Effect.Effect<
      Option.Option<PackingSlipDocument.Order>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/inventory/PackingSlipDocuments/ShippedOrders") {}

/** Knows no order: a slip does not say which it is for. */
export const layerNoOrders: Layer.Layer<ShippedOrders> = Layer.succeed(ShippedOrders, {
  find: () => Effect.succeedNone,
});

/** The service's shape. */
export interface Service {
  /** What the shipment's packing slip prints, in the company's locale unless another is given. */
  readonly get: (
    id: Shipment.ShipmentId,
    options?: Printed.WriteOptions,
  ) => Effect.Effect<
    PackingSlipDocument.PackingSlipDocument,
    | BizError.BusinessRuleViolation
    | BizError.Forbidden
    | BizError.NotFound
    | BizError.Unavailable
    | BizError.ValidationError,
    Parties.CallContext
  >;
}

/**
 * The {@link PackingSlipDocuments} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
 * import type * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
 *
 * export const contentsOf = (id: Shipment.ShipmentId) =>
 *   PackingSlipDocuments.PackingSlipDocuments.use((documents) => documents.get(id)).pipe(
 *     Effect.map(({ lines }) => lines.map(({ name, quantity }) => `${quantity.text} ${name}`)),
 *   );
 *
 * console.log(typeof contentsOf); // "function"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PackingSlipDocuments extends Context.Service<PackingSlipDocuments, Service>()(
  "@effect-biz/inventory/PackingSlipDocuments/PackingSlipDocuments",
) {}

/** What the documents are made from. */
export type Dependencies =
  | Address.AddressFormats
  | Company.CompanyRepository
  | Printed.Branding
  | Printed.Labels
  | ShippedOrders
  | Shipments.Shipments
  | Warehouses.Warehouses;

/** The service, over whatever provides the shipments. */
export const layer: Layer.Layer<PackingSlipDocuments, never, Dependencies> = Layer.effect(
  PackingSlipDocuments,
  Effect.gen(function* () {
    const services =
      yield* Effect.context<
        Exclude<Dependencies, ShippedOrders | Shipments.Shipments | Warehouses.Warehouses>
      >();
    const shipments = yield* Shipments.Shipments;
    const warehouses = yield* Warehouses.Warehouses;
    const orders = yield* ShippedOrders;

    /** A shipment and its note, read again when somebody changed it in between. */
    const read = (id: Shipment.ShipmentId) =>
      Effect.all(
        { shipment: shipments.get(id), note: shipments.deliveryNote(id), after: shipments.get(id) },
        { concurrency: 1 },
      ).pipe(
        Effect.repeat({
          until: ({ shipment, after }) => shipment.audit.version === after.audit.version,
        }),
      );

    /** The orders it is for that are known, by the ids of their documents. */
    const ordersOf = ({ lines }: Shipment.Shipment) =>
      Effect.forEach(
        Array.dedupe(Array.map(lines, ({ documentId }) => documentId)),
        (documentId) =>
          Effect.map(
            orders.find(documentId),
            Option.map((order) => [documentId, order] as const),
          ),
        { concurrency: 1 },
      ).pipe(Effect.map((found) => HashMap.fromIterable(Array.getSomes(found))));

    return PackingSlipDocuments.of({
      get: Effect.fn("PackingSlipDocuments.get")(function* (id, raw = {}) {
        const options = yield* validated(Printed.WriteOptions, raw);
        const { shipment, note } = yield* read(id);
        const warehouse = yield* warehouses.get(shipment.warehouseId);
        const known = yield* ordersOf(shipment);
        const shippedOn = yield* Option.match(shipment.shipped, {
          onNone: () => Effect.succeedNone,
          onSome: ({ at }) => Effect.asSome(dateAt(warehouse, at)),
        });
        const write = yield* Effect.provideContext(
          Printed.writer(shipment.companyId, options),
          services,
        );
        const reader = Option.flatMap(shipment.shipTo, ({ address }) => address);

        return PackingSlipDocument.of(
          shipment,
          {
            note,
            shippedOn,
            shipFrom: {
              name: warehouse.name,
              addressLines: Option.match(warehouse.address, {
                onNone: () => [],
                onSome: (address) =>
                  write.address(
                    address,
                    Option.map(reader, ({ country }) => country),
                  ),
              }),
            },
            orderOf: (documentId) => HashMap.get(known, documentId),
          },
          write,
        );
      }),
    });
  }),
);
