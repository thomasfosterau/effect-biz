/** What `Invoicing` does, over the stores. */

import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { type Decided, expecting, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import {
  Billing,
  Documents,
  Invoices,
  Orders,
  violation,
} from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Writing from "./orderWriting.js";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";

const dependencies = Effect.all(
  {
    orders: Writing.changingOrders,
    generator: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

const invoiced: ReadonlyArray<SalesOrder.Status> = [...Orders.active, "closed"];

const providerOf = ({
  orders: { repository, store, companies, change },
  generator,
}: Effect.Success<typeof dependencies>): Invoicing.Implementation => {
  /** Changes an order that was confirmed. */
  const decide = <E, R>(
    command: string,
    load: ReturnType<typeof store.load>,
    decisionOf: (
      current: SalesOrder.SalesOrder,
      company: Company.Company,
    ) => Effect.Effect<Decided<SalesOrder.SalesOrder>, E, R>,
  ) =>
    change(load, (current, company) =>
      Effect.andThen(
        expecting(SalesOrder.ENTITY, current, invoiced, command),
        decisionOf(current, company),
      ),
    );

  return {
    invoiceable: Effect.fnUntraced(function* (id) {
      const order = yield* repository.get(id);
      const { rounding } = yield* companies.get(order.companyId);

      return Array.contains(invoiced, order.status)
        ? Invoices.invoiceable(order, rounding.mode)
        : [];
    }),
    request: Effect.fnUntraced(function* (id, lines, version) {
      const wanted = Option.fromUndefinedOr(lines);
      return yield* decide("request-invoice", store.load(id, version), (current, { rounding }) =>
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
    completeMilestone: Effect.fnUntraced(function* (id, milestoneId, version) {
      return yield* decide(
        "complete-milestone",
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
    }),
    recordInvoiced: Effect.fnUntraced(function* (id, requestId, reference, version) {
      return yield* decide("record-invoiced", store.load(id, version), (current) =>
        Effect.fromResult(Billing.answered(current, requestId, Option.some(reference))),
      );
    }),
    withdraw: Effect.fnUntraced(function* (id, requestId, version) {
      return yield* decide("withdraw", store.load(id, version), (current) =>
        Effect.fromResult(Billing.answered(current, requestId, Option.none())),
      );
    }),
    recordCredited: Effect.fnUntraced(function* (id, given, version) {
      const { reference, charges } = given;
      return yield* decide("record-credited", store.load(id, version), (current) =>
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

/** What a provider writes of `Invoicing`. */
export const invoicing = Effect.map(dependencies, providerOf);
