/** Writes orders: what the services that make them, or change their lines, share. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Audit from "../../Audit.js";
import * as Kit from "../../catalogue/Kit.js";
import * as Kits from "../../catalogue/Kits.js";
import * as Company from "../../Company.js";
import * as Decimal from "../../Decimal.js";
import * as EventRecorder from "../../EventRecorder.js";
import * as NumberSequence from "../../NumberSequence.js";
import type * as Profile from "../../party/Profile.js";
import * as Quantity from "../../Quantity.js";
import * as Tenancy from "../../Tenancy.js";
import * as UnitOfWork from "../../UnitOfWork.js";
import * as Line from "../Line.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesOrderEvent from "../SalesOrderEvent.js";
import * as SalesOrderRepository from "../SalesOrderRepository.js";
import * as Documents from "./documents.js";
import type * as Fields from "./fields.js";
import { untouched } from "./orders.js";
import { type Decided, documents, happened } from "../../internal/service.js";
import { fieldsOf } from "../../internal/copying.js";

/** What changes an order that is stored, for services and subscribers alike. */
export const changing = Effect.map(
  Effect.all(
    {
      repository: SalesOrderRepository.SalesOrderRepository,
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ repository, recorder, companies, unitOfWork }) => {
    const store = documents(SalesOrder.ENTITY, repository, recorder);
    return {
      repository,
      store,
      companies,
      unitOfWork,
      /** Stores what is decided of an order that `load` reads, and records what happened. */
      change: <E, R>(
        load: ReturnType<typeof store.load>,
        decide: (
          current: SalesOrder.SalesOrder,
          company: Company.Company,
        ) => Effect.Effect<Decided<SalesOrder.SalesOrder>, E, R>,
      ) =>
        UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const current = yield* load;
            const company = yield* companies.get(current.companyId);
            return yield* Effect.flatMap(decide(current, company), (decided) =>
              store.save(current, decided),
            ).pipe(Tenancy.withCompany(current.companyId));
          }),
        ),
    };
  },
);

/** An order's lines as those of any document. */
export const asDocument = <D extends { readonly lines: ReadonlyArray<SalesOrder.OrderLine> }>(
  order: D,
) => ({
  ...fieldsOf(order),
  lines: Array.map(order.lines, (line) => new Line.Line(fieldsOf(line))),
});

/** What only an order has, for one that is new. */
export type Origin = Pick<SalesOrder.SalesOrder, "id"> &
  Partial<Pick<SalesOrder.SalesOrder, "quotationId" | "returnId">>;

const notStarted = {
  reserved: Decimal.zero,
  picked: Decimal.zero,
  shipped: Decimal.zero,
  delivered: Decimal.zero,
};

/** What makes new orders and new lines of them. */
export const makeWriting = Effect.map(
  Effect.all(
    {
      kits: Kits.Kits,
      numbers: NumberSequence.NumberSequences,
      drafts: Documents.make(SalesOrder.ENTITY),
      orders: changing,
    },
    { concurrency: 1 },
  ),
  ({ kits, numbers, drafts, orders: { store } }) => {
    /** What is to be done for a line: a kit's components, or the thing itself. */
    const partsOf = Effect.fnUntraced(function* ({ variantId, quantity, selections }: Line.Line) {
      if (Option.isNone(variantId)) {
        return [{ ...notStarted, variantId, productId: Option.none(), quantity }];
      }
      const lines = yield* kits.explode({ variantId: variantId.value, quantity, selections });

      const needs = Kit.needsOf(lines);
      return Array.map(
        Array.dedupeWith(lines, (left, right) => left.variantId === right.variantId),
        (line) => ({
          ...notStarted,
          variantId: Option.some(line.variantId),
          productId: Option.some(line.productId),
          quantity: new Quantity.Quantity({
            amount: Option.getOrElse(
              HashMap.get(needs, line.variantId),
              () => line.quantity.amount,
            ),
            unit: line.quantity.unit,
          }),
        }),
      );
    });

    /** Priced lines as those of an order that nothing was done of yet. */
    const orderLines = (lines: ReadonlyArray<Line.Line>) =>
      Effect.forEach(
        lines,
        (line) =>
          Effect.map(
            partsOf(line),
            (parts) => new SalesOrder.OrderLine({ ...fieldsOf(line), ...untouched, parts }),
          ),
        { concurrency: 1 },
      );

    /** The points at which an order may be invoiced, each with an id. */
    const milestonesOf = (given: SalesOrder.CreateInput["milestones"] = []) =>
      Effect.forEach(
        given,
        ({ dueOn, ...milestone }) =>
          Effect.map(drafts.generate(SalesOrder.MilestoneId), (id) => ({
            ...milestone,
            id,
            dueOn: Option.fromUndefinedOr(dueOn),
            completed: Option.none(),
          })),
        { concurrency: 1 },
      );

    return {
      drafts,
      orderLines,
      milestonesOf,
      /** Stores a new draft; the caller opens the transaction. */
      open: Effect.fnUntraced(function* (
        drafted: Fields.Document,
        input: SalesOrder.FromQuotationInput,
        profile: Option.Option<Profile.CustomerProfile>,
        { id, quotationId = Option.none(), returnId = Option.none() }: Origin,
      ) {
        const next = new SalesOrder.SalesOrder({
          ...drafted,
          id,
          number: yield* numbers.next(drafted.companyId, SalesOrder.documentType),
          customerReference: Option.fromUndefinedOr(input.customerReference),
          requestedOn: Option.fromUndefinedOr(input.requestedOn),
          warehouseId: Option.fromUndefinedOr(input.warehouseId),
          shippingMethod: Option.fromUndefinedOr(input.shippingMethod),
          shouldShipComplete:
            input.shouldShipComplete ??
            Option.getOrElse(
              Option.flatMap(profile, ({ shouldShipComplete }) => shouldShipComplete),
              () => false,
            ),
          quotationId,
          returnId,
          lines: yield* orderLines(drafted.lines),
          status: "draft",
          confirmed: Option.none(),
          isReleased: false,
          cancelled: Option.none(),
          closed: Option.none(),
          holds: [],
          amendments: [],
          invoicing:
            input.invoicing ??
            Option.getOrElse(
              Option.flatMap(profile, ({ invoicing }) => invoicing),
              () => "on-shipment" as const,
            ),
          milestones: yield* milestonesOf(input.milestones),
          invoiceRequests: [],
          credits: [],
          paymentStatus: Option.none(),
          audit: yield* Audit.created,
        });
        return yield* store.insert({
          next,
          events: [
            happened(SalesOrderEvent.Created, {
              ...SalesOrderEvent.payloadOf(next),
              quotationId,
            }),
          ],
        });
      }),
    };
  },
);
