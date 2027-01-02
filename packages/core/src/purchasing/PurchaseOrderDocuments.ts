/**
 * The service that gives what a purchase order prints, for a template to lay
 * out.
 *
 * It keeps nothing, so {@link layer} serves every provider of
 * `./PurchaseOrders`. Whoever may read an order (`purchase-order:read`) may
 * print it.
 *
 * See {@link PurchaseOrderDocuments} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Address from "../Address.js";
import type * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import * as Printed from "../Document.js";
import { validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Document from "./Document.js";
import type * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrderDocument from "./PurchaseOrderDocument.js";
import * as PurchaseOrders from "./PurchaseOrders.js";

/** A destination that is not a customer, whose address is on the order itself. */
export type OwnDestination = Exclude<Document.Destination, { readonly _tag: "Customer" }>;

/** The port that knows where a company's warehouses and projects are. */
export class DeliveryPlaces extends Context.Service<
  DeliveryPlaces,
  {
    /** What a destination is called and where it is; `None` for one that is not known. */
    readonly find: (
      companyId: Tenancy.CompanyId,
      destination: OwnDestination,
    ) => Effect.Effect<
      Option.Option<{
        readonly name: string;
        readonly address: Option.Option<Address.Address>;
      }>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/purchasing/PurchaseOrderDocuments/DeliveryPlaces") {}

/** Knows no place: an order says where it goes only when that is a customer. */
export const layerNoPlaces: Layer.Layer<DeliveryPlaces> = Layer.succeed(DeliveryPlaces, {
  find: () => Effect.succeedNone,
});

/** The service's shape. */
export interface Service {
  /** What the order prints, in the company's locale unless another is given. */
  readonly get: (
    id: PurchaseOrder.PurchaseOrderId,
    options?: Printed.WriteOptions,
  ) => Effect.Effect<
    PurchaseOrderDocument.PurchaseOrderDocument,
    BizError.Forbidden | BizError.NotFound | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
}

/**
 * The {@link PurchaseOrderDocuments} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 * import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
 *
 * export const summarise = (id: PurchaseOrder.PurchaseOrderId) =>
 *   PurchaseOrderDocuments.PurchaseOrderDocuments.use((documents) => documents.get(id)).pipe(
 *     Effect.map(({ title, totals, labels }) => `${title}. ${labels.total}: ${totals.total.text}`),
 *   );
 *
 * console.log(typeof summarise); // "function"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PurchaseOrderDocuments extends Context.Service<PurchaseOrderDocuments, Service>()(
  "@effect-biz/purchasing/PurchaseOrderDocuments/PurchaseOrderDocuments",
) {}

/** What the documents are made from. */
export type Dependencies =
  | Address.AddressFormats
  | Company.CompanyRepository
  | DeliveryPlaces
  | Printed.Branding
  | Printed.Labels
  | PurchaseOrders.PurchaseOrders;

/** The service, over whatever provides the orders. */
export const layer: Layer.Layer<PurchaseOrderDocuments, never, Dependencies> = Layer.effect(
  PurchaseOrderDocuments,
  Effect.gen(function* () {
    const services =
      yield* Effect.context<
        Exclude<Dependencies, DeliveryPlaces | PurchaseOrders.PurchaseOrders>
      >();
    const orders = yield* PurchaseOrders.PurchaseOrders;
    const places = yield* DeliveryPlaces;

    /** Where an order goes, as its supplier reads it. */
    const placeOf = (
      { companyId, deliverTo, shipTo, supplier }: PurchaseOrder.PurchaseOrder,
      write: Printed.Writer,
    ) => {
      const reader = Option.map(supplier.address, ({ country }) => country);
      const toCustomer = Option.map(shipTo, ({ displayName, addressLines }) => ({
        name: displayName,
        addressLines,
      }));
      const toOwn = (destination: OwnDestination) =>
        Effect.map(
          places.find(companyId, destination),
          Option.map(({ name, address }) => ({
            name,
            addressLines: Option.match(address, {
              onNone: () => [],
              onSome: (each) => write.address(each, reader),
            }),
          })),
        );
      return Option.match(deliverTo, {
        onNone: () => Effect.succeedNone,
        onSome: (destination) =>
          Match.value(destination).pipe(
            Match.tag("Customer", () => Effect.succeed(toCustomer)),
            Match.orElse(toOwn),
          ),
      });
    };

    return PurchaseOrderDocuments.of({
      get: Effect.fn("PurchaseOrderDocuments.get")(function* (id, raw = {}) {
        const options = yield* validated(Printed.WriteOptions, raw);
        const order = yield* orders.get(id);
        const write = yield* Effect.provideContext(
          Printed.writer(order.companyId, options),
          services,
        );

        return PurchaseOrderDocument.of(order, yield* placeOf(order, write), write);
      }),
    });
  }),
);
