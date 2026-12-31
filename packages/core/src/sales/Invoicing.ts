/**
 * What of an order may be invoiced, what finance was asked to invoice, and
 * what it did. This module raises no invoices: it asks for them with
 * `sales.order.invoice-requested`, and finance answers.
 *
 * `./SalesSubscriber` asks by itself as an order's `invoicing` policy says.
 * This service is for asking by hand, and for the answers.
 *
 * See {@link Invoicing} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import * as Id from "../Id.js";
import type * as Parties from "../party/Parties.js";
import * as Billing from "./internal/billing.js";
import * as Documents from "./internal/documents.js";
import * as Invoices from "./internal/invoicing.js";
import * as Orders from "./internal/orders.js";
import * as Writing from "./internal/orderWriting.js";
import { authorizing, type Decided, expecting, happened, validated } from "../internal/service.js";
import { violation } from "./internal/service.js";
import * as Line from "./Line.js";
import * as SalesOrder from "./SalesOrder.js";
import * as SalesOrderEvent from "./SalesOrderEvent.js";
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

const dependencies = Effect.all(
  {
    orders: Writing.changing,
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
    generator: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

const Quantities = Schema.Array(SalesOrder.LineQuantity).check(Schema.isMinLength(1));

const invoicing: ReadonlyArray<SalesOrder.Status> = [...Orders.active, "closed"];

const serviceOf = ({
  orders: { repository, store, companies, change },
  authorizer,
  generator,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  /** Changes an order that was confirmed. */
  const decide = <E, R>(
    verb: Verb,
    command: string,
    id: SalesOrder.SalesOrderId,
    load: ReturnType<typeof store.load>,
    decisionOf: (
      current: SalesOrder.SalesOrder,
      company: Company.Company,
    ) => Effect.Effect<Decided<SalesOrder.SalesOrder>, E, R>,
  ) =>
    Effect.andThen(
      authorize(verb, id),
      change(load, (current, company) =>
        Effect.andThen(
          expecting(SalesOrder.ENTITY, current, invoicing, command),
          decisionOf(current, company),
        ),
      ),
    );

  return {
    invoiceable: Effect.fn("Invoicing.invoiceable")(function* (id) {
      yield* authorize("read", id);
      const order = yield* repository.get(id);
      const { rounding } = yield* companies.get(order.companyId);

      return Array.contains(invoicing, order.status)
        ? Invoices.invoiceable(order, rounding.mode)
        : [];
    }),
    request: Effect.fn("Invoicing.request")(function* (id, raw, version) {
      const wanted = yield* Effect.transposeOption(
        Option.map(Option.fromUndefinedOr(raw), (lines) => validated(Quantities, lines)),
      );
      return yield* decide(
        "request",
        "request-invoice",
        id,
        store.load(id, version),
        (current, { rounding }) =>
          Effect.gen(function* () {
            if (SalesOrder.isHeld(current)) {
              return yield* violation("on-hold", "Release what holds the order first");
            }
            const charges = yield* Effect.fromResult(
              Billing.chargesFor(current, wanted, rounding.mode),
            );
            if (!Array.isReadonlyArrayNonEmpty(charges)) {
              return yield* violation("nothing-to-invoice", "All that may be is invoiced");
            }
            const requestId = yield* Id.generate(SalesOrder.InvoiceRequestId).pipe(
              Effect.provideService(Id.IdGenerator, generator),
            );

            return Billing.requested(current, charges, requestId, yield* Audit.stamp);
          }),
      );
    }),
    completeMilestone: Effect.fn("Invoicing.completeMilestone")(
      function* (id, milestoneId, version) {
        return yield* decide(
          "complete-milestone",
          "complete-milestone",
          id,
          store.load(id, version),
          Effect.fnUntraced(function* (current) {
            const milestone = yield* Effect.fromOption(
              Array.findFirst(current.milestones, (each) => each.id === milestoneId),
              () => new BizError.NotFound({ entity: "SalesMilestone", id: milestoneId }),
            );
            if (Option.isSome(milestone.completed)) return { next: current, events: [] };
            const completed = Option.some(yield* Audit.stamp);

            return Orders.decided(
              current,
              {
                milestones: Array.map(current.milestones, (each) =>
                  each.id === milestoneId ? { ...each, completed } : each,
                ),
              },
              (next) => [
                happened(SalesOrderEvent.MilestoneReached, {
                  ...SalesOrderEvent.payloadOf(next),
                  milestoneId,
                }),
              ],
            );
          }),
        );
      },
    ),
    recordInvoiced: Effect.fn("Invoicing.recordInvoiced")(function* (id, requestId, raw, version) {
      const reference = yield* validated(Line.Text, raw);
      return yield* decide("record", "record-invoiced", id, store.load(id, version), (current) =>
        Effect.fromResult(Billing.answered(current, requestId, Option.some(reference))),
      );
    }),
    withdraw: Effect.fn("Invoicing.withdraw")(function* (id, requestId, version) {
      return yield* decide("request", "withdraw", id, store.load(id, version), (current) =>
        Effect.fromResult(Billing.answered(current, requestId, Option.none())),
      );
    }),
    recordCredited: Effect.fn("Invoicing.recordCredited")(function* (id, raw, version) {
      const { reference, charges } = yield* validated(CreditInput, raw);
      return yield* decide("record", "record-credited", id, store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* Effect.forEach(charges, ({ lineId }) => Documents.lineOf(current, lineId), {
            concurrency: 1,
            discard: true,
          });
          const at = yield* DateTime.now;
          return yield* Effect.fromResult(Billing.credited(current, { reference, at, charges }));
        }),
      );
    }),
  };
};

/** The {@link Invoicing} service's layer. */
export const layer: Layer.Layer<
  Invoicing,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Invoicing, Effect.map(dependencies, serviceOf));
