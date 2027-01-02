/**
 * What of an order may be invoiced, what finance was asked to invoice, and
 * what it did. This module raises no invoices: it asks for them with
 * `sales.order.invoice-requested`, and finance answers.
 *
 * A provider's subscriber asks by itself as an order's `invoicing` policy says.
 * This service is for asking by hand, and for the answers.
 *
 * See {@link Invoicing} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Line from "./Line.js";
import * as SalesOrder from "./SalesOrder.js";
import type * as SalesOrders from "./SalesOrders.js";

const verbs = ["read", "request", "complete-milestone", "record"] as const;

/** What a caller may do with the invoicing of an order. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `SalesOrder::"<id>"`, for the
 * host's `AuthorizationModel`. `record` is for what finance says.
 */
export const actions: Authorization.Catalogue<"sales-invoicing", Verb> = Authorization.catalogue({
  resource: "sales-invoicing",
  entityType: SalesOrder.ENTITY,
  verbs,
});

/** What was credited, as finance says. */
export const CreditInput = Schema.Struct({
  /** Finance's own reference, a credit note's number say. Each is recorded once. */
  reference: Line.Text,
  /** What was credited of each line. */
  charges: Schema.Array(SalesOrder.Charge).check(Schema.isMinLength(1)),
});

/** What was credited, as finance says. */
export type CreditInput = typeof CreditInput.Type;

type Changed = Effect.Effect<SalesOrder.SalesOrder, SalesOrders.ChangeError, Parties.CallContext>;

/** The invoicing service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** What of each line may be invoiced now, and was not asked for. */
  readonly invoiceable: (
    orderId: SalesOrder.SalesOrderId,
  ) => Effect.Effect<
    ReadonlyArray<SalesOrder.Charge>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /**
   * Asks finance to invoice what may be, or some of it
   * (`sales.not-invoiceable`, `sales.nothing-to-invoice`). Nothing is
   * invoiced on hold (`sales.on-hold`).
   */
  readonly request: (
    orderId: SalesOrder.SalesOrderId,
    lines?: ReadonlyArray<SalesOrder.LineQuantity>,
    version?: number,
  ) => Changed;
  /** Says that a milestone was reached, which lets its share be invoiced. */
  readonly completeMilestone: (
    orderId: SalesOrder.SalesOrderId,
    milestoneId: SalesOrder.MilestoneId,
    version?: number,
  ) => Changed;
  /** Records the invoice that was raised for a request. */
  readonly recordInvoiced: (
    orderId: SalesOrder.SalesOrderId,
    requestId: SalesOrder.InvoiceRequestId,
    reference: string,
    version?: number,
  ) => Changed;
  /** Withdraws a request that no invoice was raised for: what it asked for may be again. */
  readonly withdraw: (
    orderId: SalesOrder.SalesOrderId,
    requestId: SalesOrder.InvoiceRequestId,
    version?: number,
  ) => Changed;
  /**
   * Records a credit for some of what was invoiced (`sales.credit-too-large`).
   * It may be invoiced again unless it is cancelled too. What is returned is
   * credited by `./SalesReturns`.
   */
  readonly recordCredited: (
    orderId: SalesOrder.SalesOrderId,
    input: CreditInput,
    version?: number,
  ) => Changed;
}

/**
 * The {@link Invoicing} service.
 *
 * @example
 * ```ts
 * import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
 *
 * console.log(Invoicing.actions.action("request")); // "sales-invoicing:request"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Invoicing extends Context.Service<Invoicing, Service>()(
  "@effect-biz/sales/Invoicing/Invoicing",
) {}

/** What a provider writes of {@link Invoicing}. */
export type Implementation = Provider.Methods<Service>;

const Quantities = Schema.Array(SalesOrder.LineQuantity).check(Schema.isMinLength(1));

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      invoiceable: Effect.fn("Invoicing.invoiceable")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.invoiceable(id);
      }),
      request: Effect.fn("Invoicing.request")(function* (id, raw, version) {
        const lines = yield* Effect.transposeOption(
          Option.map(Option.fromUndefinedOr(raw), (given) => validated(Quantities, given)),
        );
        yield* authorize("request", id);
        return yield* provider.request(id, Option.getOrUndefined(lines), version);
      }),
      completeMilestone: Effect.fn("Invoicing.completeMilestone")(
        function* (id, milestoneId, version) {
          yield* authorize("complete-milestone", id);
          return yield* provider.completeMilestone(id, milestoneId, version);
        },
      ),
      recordInvoiced: Effect.fn("Invoicing.recordInvoiced")(
        function* (id, requestId, raw, version) {
          const reference = yield* validated(Line.Text, raw);
          yield* authorize("record", id);
          return yield* provider.recordInvoiced(id, requestId, reference, version);
        },
      ),
      withdraw: Effect.fn("Invoicing.withdraw")(function* (id, requestId, version) {
        yield* authorize("request", id);
        return yield* provider.withdraw(id, requestId, version);
      }),
      recordCredited: Effect.fn("Invoicing.recordCredited")(function* (id, raw, version) {
        const input = yield* validated(CreditInput, raw);
        yield* authorize("record", id);
        return yield* provider.recordCredited(id, input, version);
      }),
    };
  });
