/**
 * The service that gives what quotations and sales orders print, for a
 * template to lay out.
 *
 * It keeps nothing, so {@link layer} serves every provider of `./Quotations`
 * and `./SalesOrders`. Whoever may read one (`quotation:read` or
 * `sales-order:read`) may print it.
 *
 * See {@link SalesDocuments} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Address from "../Address.js";
import type * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import * as Printed from "../Document.js";
import { validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Quotation from "./Quotation.js";
import * as QuotationDocument from "./QuotationDocument.js";
import * as Quotations from "./Quotations.js";
import type * as SalesOrder from "./SalesOrder.js";
import * as SalesOrderDocument from "./SalesOrderDocument.js";
import * as SalesOrders from "./SalesOrders.js";

type PrintError =
  | BizError.Forbidden
  | BizError.NotFound
  | BizError.Unavailable
  | BizError.ValidationError;

/** The service's shape. */
export interface Service {
  /** What the quotation prints, in the company's locale unless another is given. */
  readonly quotation: (
    id: Quotation.QuotationId,
    options?: Printed.WriteOptions,
  ) => Effect.Effect<QuotationDocument.QuotationDocument, PrintError, Parties.CallContext>;
  /** What the order prints, in the company's locale unless another is given. */
  readonly order: (
    id: SalesOrder.SalesOrderId,
    options?: Printed.WriteOptions,
  ) => Effect.Effect<SalesOrderDocument.SalesOrderDocument, PrintError, Parties.CallContext>;
}

/**
 * The {@link SalesDocuments} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
 * import * as SalesDocuments from "@thomasfosterau/effect-biz/sales/SalesDocuments";
 *
 * export const summarise = (id: Quotation.QuotationId) =>
 *   SalesDocuments.SalesDocuments.use((documents) => documents.quotation(id)).pipe(
 *     Effect.map(({ totals, validUntil }) => `${totals.total.text} until ${validUntil.text}`),
 *   );
 *
 * console.log(typeof summarise); // "function"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SalesDocuments extends Context.Service<SalesDocuments, Service>()(
  "@effect-biz/sales/SalesDocuments/SalesDocuments",
) {}

/** What the documents are made from. */
export type Dependencies =
  | Address.AddressFormats
  | Company.CompanyRepository
  | Printed.Branding
  | Printed.Labels
  | Quotations.Quotations
  | SalesOrders.SalesOrders;

/** The service, over whatever provides the quotations and the orders. */
export const layer: Layer.Layer<SalesDocuments, never, Dependencies> = Layer.effect(
  SalesDocuments,
  Effect.gen(function* () {
    const services =
      yield* Effect.context<
        Exclude<Dependencies, Quotations.Quotations | SalesOrders.SalesOrders>
      >();
    const quotations = yield* Quotations.Quotations;
    const orders = yield* SalesOrders.SalesOrders;

    const writerOf = (
      { companyId }: Pick<Quotation.Quotation, "companyId">,
      options: Printed.WriteOptions,
    ) => Effect.provideContext(Printed.writer(companyId, options), services);

    return SalesDocuments.of({
      quotation: Effect.fn("SalesDocuments.quotation")(function* (id, raw = {}) {
        const options = yield* validated(Printed.WriteOptions, raw);
        const quotation = yield* quotations.get(id);

        return QuotationDocument.of(quotation, yield* writerOf(quotation, options));
      }),
      order: Effect.fn("SalesDocuments.order")(function* (id, raw = {}) {
        const options = yield* validated(Printed.WriteOptions, raw);
        const order = yield* orders.get(id);

        return SalesOrderDocument.of(order, yield* writerOf(order, options));
      }),
    });
  }),
);
